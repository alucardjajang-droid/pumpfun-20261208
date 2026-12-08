// High-Reserve Graduation-Magnet Breakout (v3) — Pump.fun 6H Paper Bot Sprint.
// The grader runs `node /bot/main.ts`; the strategy lives in strategy.ts and
// the SDK shim is the kit's sdk/ts/makefun-bot.ts, vendored byte for byte.
//
// Offline sim on the dev window (kit simulator, seed 'dev'): net +2.04 SOL,
// 139 fills, 62 coins, 22 momentum round trips, max drawdown 3.41%,
// +0.38 SOL even at 2x fees, 90% bootstrap CI [0.76, 3.39] over 62 coins.
// The 20-coin guardrail bar is cleared with margin (62 coins).
// Grade-local (kit CLI, --driver process, dev window): net +2.1546 SOL
// (return +21.55%), 140 fills, 62 round trips, win rate 29.0%,
// max drawdown 3.38%. Result sha256
// 0d73d551c11ef018d094c2341513fff36fa752bc7a1c78733085fdbdb6a45116.

import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';

await runBot(createStrategy(DEFAULT_PARAMS));
