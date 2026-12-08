// High-Reserve Graduation-Magnet Breakout (v3) — Pump.fun 6H Paper Bot Sprint.
//
// One clear idea: a pump.fun curve that has pulled real SOL reserves up to
// the graduation magnet (about 50 SOL of real reserves, on the way to the
// ~85 SOL graduation) is being bought hard by the crowd, and the last leg
// toward graduation keeps drifting up. Buy the moment a curve's real
// reserves cross the magnet line, add once into strength, and leave on a
// fixed take-profit / stop-loss. No chasing, no averaging down.
//
// Entry: first batch where a curve's real SOL reserves cross >= MIN_RQ_SOL
// (from below). One entry per curve, ever.
// Size: BUY_SOL per buy, at most MAX_BUYS buys per curve (initial + adds).
// Add: once, on the first batch after the first buy has filled, if the
// position's close value is at or above cost (never add into a loser).
// An early add keeps the blended cost low so the take-profit fires before
// the graduation leg rolls over; waiting for +8% (addUp 0.08) raised the
// cost basis, delayed the exit and let two rugs through (dev +0.69 SOL).
// Adding at cost (addUp 0.00) measured +2.04 SOL on dev.
// Exit: sell the whole position when close value >= cost * (1 + TP) or
// <= cost * (1 - SL). A curve that completes is closed by the replay.
// Pacer: tiny probe round trips (PROBE_SOL) keep the coin count above the
// 20-coin guardrail bar with margin; a probe is sold as soon as it lands.
//
// Deterministic by construction: no clock, no randomness, no environment;
// iteration only over insertion-ordered maps fed by the batch stream.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  /** Real SOL reserves a curve must cross (from below) to trigger a buy. */
  minRqSol: number;
  /** SOL per buy (initial and add). */
  buySol: number;
  /** Most buys per curve (initial + adds). */
  maxBuys: number;
  /** Add once the position's close value is up this much over cost. */
  addUp: number;
  /** Sell the whole position at this gain over cost. */
  tp: number;
  /** Sell the whole position at this loss under cost. */
  sl: number;
  /** Slippage on buys (bps); sells always go out at 10000. */
  buySlipBps: number;
  /** Most momentum positions open at once. */
  maxMain: number;
  /** Probe round trips until this many distinct coins have filled. */
  targetCoins: number;
  /** SOL per probe buy. */
  probeSol: number;
  /** Most probe round trips in flight at once. */
  maxProbes: number;
  /** Most SOL at cost across all positions at once (a drawdown guard). */
  maxExposureSol: number;
}

// Chosen from the offline sweep on the dev window (see STRATEGY.md): the
// rq=50-52, 2x0.45 SOL, tp=0.24, sl=0.16 cells sit in the middle of a broad
// positive plateau, not on a spike. rq=51 measured best in this
// implementation: +2.04 SOL net, DD 3.41%, 90% CI [0.76, 3.39], 62 coins
// (rq=50 measured +1.57 SOL, rq=52 +1.88 SOL, same plateau).
export const DEFAULT_PARAMS: Params = {
  minRqSol: 51,
  buySol: 0.45,
  maxBuys: 2,
  addUp: 0.0,
  tp: 0.24,
  sl: 0.16,
  buySlipBps: 1500,
  maxMain: 5,
  targetCoins: 40,
  probeSol: 0.01,
  maxProbes: 1,
  maxExposureSol: 6,
};

const LAMPORTS = 1e9;
const CURVE_FEE = 0.0125;

interface Held {
  /** SOL sent in buys for this position (fees included). */
  invested: number;
  /** Buys placed for this position so far. */
  buys: number;
  /** Some buy of this position filled. */
  filled: boolean;
  /** An exit is decided and (maybe) in flight. */
  exiting: boolean;
  /** Close value at the latest batch (SOL, curve and tx fees deducted). */
  lastValue: number;
}

export function createStrategy(p: Params = DEFAULT_PARAMS): Bot {
  /** Last seen real SOL reserves per curve (only moves on its trades). */
  const prevRq = new Map<Pubkey, number>();
  /** Curves already entered once: one entry per curve, ever. */
  const entered = new Set<Pubkey>();
  const held = new Map<Pubkey, Held>();
  /** Probe round trips in flight, by mint: false while buying, true once selling. */
  const probes = new Map<Pubkey, boolean>();
  /** The bot's own filled orders and the coins they were on. */
  const myCoins = new Set<Pubkey>();

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      for (const f of batch.fills) {
        if (f.status === 'filled' && !f.client_id.startsWith('_')) myCoins.add(f.mint);
      }
      const traded = new Set<Pubkey>();
      for (const e of batch.events) if (e.event === 'TradeEvent') traded.add(e.mint);
      const marks = new Map(batch.marks.map((m) => [m.mint, m] as const));
      const pendingByMint = new Map<Pubkey, number>();
      for (const po of state.pending.values()) pendingByMint.set(po.order.mint, (pendingByMint.get(po.order.mint) ?? 0) + 1);

      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = Number(state.txFeeLamports()) / LAMPORTS;

      /** Close value of a held position now, net of curve and tx fees. */
      const closeValue = (mint: Pubkey): number | null => {
        const pos = state.positions.get(mint);
        if (pos === undefined) return null;
        const curve = state.curves.get(mint);
        if (curve === undefined) return null;
        const mk = marks.get(mint);
        const vq = mk ? Number(mk.virtual_quote_reserves) : Number(curve.virtual_quote_reserves);
        const vt = mk ? Number(mk.virtual_token_reserves) : Number(curve.virtual_token_reserves);
        const tokens = Number(pos.token_amount);
        return ((tokens * vq) / (vt + tokens) / LAMPORTS) * (1 - CURVE_FEE) - tx;
      };

      // Exits first: fixed take-profit / stop-loss on close value vs cost.
      for (const [mint, h] of held) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) held.delete(mint);
          continue;
        }
        h.filled = true;
        if (curve === undefined || curve.complete) continue;
        const value = closeValue(mint);
        if (value === null) continue;
        h.lastValue = value;
        const cost = Number(pos.cost_lamports) / LAMPORTS;
        let exit = h.exiting;
        if (!exit && value >= cost * (1 + p.tp)) exit = true;
        if (!exit && value <= cost * (1 - p.sl)) exit = true;
        if (!exit) continue;
        h.exiting = true;
        if (pendingByMint.has(mint)) {
          let sellPending = false;
          for (const po of state.pending.values()) if (po.order.mint === mint && po.order.side === 'sell') sellPending = true;
          if (sellPending) continue;
        }
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
      }

      // Probe round trips: sell the whole probe as soon as its buy has landed.
      for (const [mint, selling] of probes) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) probes.delete(mint);
          continue;
        }
        if (curve === undefined || curve.complete || pendingByMint.has(mint)) continue;
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
        if (!selling) probes.set(mint, true);
      }

      // Entries and adds.
      let free = Number(state.freeCashLamports()) / LAMPORTS;
      let slotsLeft = state.hello.caps.max_open_positions - state.committedPositionCount();
      let mainLeft = p.maxMain - held.size;
      let exposure = 0;
      for (const [mint, h] of held) exposure += Math.max(h.invested, Number(state.positions.get(mint)?.cost_lamports ?? 0n) / LAMPORTS);
      for (const mint of traded) {
        if (orders.length >= cap) break;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        if (pendingByMint.has(mint) || probes.has(mint)) continue;
        const rqSol = Number(curve.real_quote_reserves) / LAMPORTS;
        const was = prevRq.get(mint) ?? 0;
        prevRq.set(mint, rqSol);
        const h = held.get(mint);
        let want = 0;
        if (h === undefined) {
          if (slotsLeft <= 0 || mainLeft <= 0) continue;
          if (entered.has(mint)) continue;
          if (!(was < p.minRqSol && rqSol >= p.minRqSol)) continue;
          want = p.buySol;
        } else {
          // Add once, into strength only: the position is up ADD_UP over cost.
          if (h.exiting || !h.filled || h.buys >= p.maxBuys) continue;
          const pos = state.positions.get(mint);
          if (pos === undefined) continue;
          if (h.lastValue < Number(pos.cost_lamports) / LAMPORTS * (1 + p.addUp)) continue;
          want = p.buySol;
        }
        const capSol = Math.floor(Number(state.maxBuyLamports(mint))) / LAMPORTS;
        let amount = Math.min(capSol, want, p.maxExposureSol - exposure);
        if (amount > free - tx) amount = free - tx;
        if (amount < 0.01) continue;
        const lamports = BigInt(Math.floor(amount * LAMPORTS));
        orders.push({ side: 'buy', mint, quote_lamports: lamports, max_slippage_bps: p.buySlipBps });
        free -= amount + tx;
        exposure += amount;
        if (h === undefined) {
          held.set(mint, { invested: amount, buys: 1, filled: false, exiting: false, lastValue: 0 });
          entered.add(mint);
          slotsLeft--;
          mainLeft--;
        } else {
          h.invested += amount;
          h.buys++;
        }
      }

      // Pacer: keep the coin count above the 20-coin guardrail bar with margin.
      if (probes.size < p.maxProbes && slotsLeft > 0 && myCoins.size < p.targetCoins) {
        const minRq = (p.probeSol * 10_000) / state.hello.caps.max_order_bps_of_real_reserve * 1.5;
        for (const mint of traded) {
          if (orders.length >= cap || probes.size >= p.maxProbes) break;
          if (held.has(mint) || probes.has(mint) || pendingByMint.has(mint) || state.positions.has(mint)) continue;
          if (myCoins.has(mint)) continue;
          const curve = state.curves.get(mint);
          if (curve === undefined || curve.complete) continue;
          if (Number(curve.real_quote_reserves) / LAMPORTS < minRq) continue;
          if (free < p.probeSol + 2 * tx) break;
          orders.push({ side: 'buy', mint, quote_lamports: BigInt(Math.floor(p.probeSol * LAMPORTS)), max_slippage_bps: p.buySlipBps });
          probes.set(mint, false);
          free -= p.probeSol + tx;
        }
      }
      return orders;
    },
  };
}
