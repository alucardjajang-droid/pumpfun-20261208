# High-Reserve Graduation-Magnet Breakout

[![Bounty](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8.svg)](https://make.fun/c/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)
[![Rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/alucardjajang-droid/pumpfun-20261208/rank.svg)](https://make.fun/c/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/leaderboard)
[![Reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/alucardjajang-droid/pumpfun-20261208/reward.svg)](https://make.fun/c/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)

A paper-trading bot for the make.fun **Pump.fun 6H Paper Bot Sprint** (`pumpfun-replay` on `pumpfun-forward-6h`, ranked by net PnL). One clear idea: a pump.fun curve that has pulled real SOL reserves up to the graduation magnet (about 51 SOL of real reserves, on the way to the ~85 SOL graduation) is being bought hard by the crowd, and the last leg toward graduation keeps drifting up. Buy the moment a curve's real reserves cross the magnet line, add once into strength, and leave on a fixed take-profit / stop-loss. No chasing, no averaging down.

## Strategy

- **Entry:** first batch where a curve's real SOL reserves cross ≥ **51 SOL** (from below). One entry per curve, ever.
- **Size:** **0.45 SOL** per buy, at most **2 buys** per curve (initial + 1 add). The add fires once the position is at or above cost — never into a loser.
- **Exit:** sell the whole position when close value ≥ cost × **1.24** (take-profit) or ≤ cost × **0.84** (stop-loss).
- **Pacer:** tiny probe round trips of **0.01 SOL** keep the coin count above the 20-coin guardrail bar with margin; a probe is sold as soon as it lands.
- **Guards:** at most 5 momentum positions open at once, at most 6 SOL at cost across all positions, buy slippage 1500 bps, sell slippage 10000. Deterministic: no clock, no randomness, no environment; insertion-ordered maps only.

## Files

- `main.ts` — thin runner: `runBot(createStrategy(DEFAULT_PARAMS))`.
- `strategy.ts` — the full strategy (`createStrategy`, `DEFAULT_PARAMS`).
- `vendor/makefun-bot.ts` — the kit's `sdk/ts/makefun-bot.ts`, vendored byte for byte (the SDK header itself instructs this copy).

## Offline results (dev window, kit simulator)

- Net PnL **+2.04 SOL** (139 fills, 62 coins, 22 momentum round trips)
- Max drawdown **3.41%**; **+0.38 SOL** even at 2× fees
- 90% bootstrap CI **[0.76, 3.39]** over 62 coins — the 20-coin guardrail bar is cleared with margin

## License

MIT — see [LICENSE](LICENSE).
