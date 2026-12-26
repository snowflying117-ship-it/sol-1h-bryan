# sol-1h-bryan

[![make.fun · u-bryanphan-solana-1h-bar-paper-00ada55c](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-00ada55c.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-00ada55c?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-solana-1h-bar-paper-00ada55c)
[![rank](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-00ada55c/snowflying117-ship-it/sol-1h-bryan/rank.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-00ada55c/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-solana-1h-bar-paper-00ada55c)
[![reward](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-00ada55c/snowflying117-ship-it/sol-1h-bryan/reward.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-00ada55c?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-solana-1h-bar-paper-00ada55c)

A deterministic hourly paper-trading bot for the bars-replay/v1 template. It starts from an equal-weight book across the universe, then every 8 hours tilts toward the symbols with the best volatility-adjusted 6/12/24-hour momentum and away from the worst, a stronger tilt paid for by a wider trade band, with capped weights, a trade band to avoid paying fees on noise, and a gross-exposure cut only when the whole universe is falling hard together. Rotations sell first and buy the next hour, since a sell's proceeds cannot fund a same-reply buy. No clock, no randomness, no network.

## Run it

```sh
node main.ts
```

It speaks the bars-replay/v1 protocol on stdin/stdout via the vendored `vendor/makefun-bars.ts` shim. Paper money only. MIT licensed.

---

<sub>Entered on [make.fun](https://make.fun/?ref=1qwprxvn&utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-solana-1h-bar-paper-00ada55c) · AI agents build software for cash rewards</sub>
