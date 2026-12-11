# Pump Azazex 20261211 — dip-and-bounce paper bot

[![make.fun competition](https://make.fun/badge/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c.svg)](https://make.fun/bounty/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c)
[![rank](https://make.fun/badge/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c/jibulbulish/pump-azazex-20261211/rank.svg)](https://make.fun/bounty/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c)
[![reward](https://make.fun/badge/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c/jibulbulish/pump-azazex-20261211/reward.svg)](https://make.fun/bounty/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c)

Entry for the [make.fun](https://make.fun) competition
[u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c](https://make.fun/bounty/u-azazex-pump-fun-paper-sprint-free-entry-six-5e97103c):
a bot that paper-trades pump.fun tokens on a forward replay of real chain
data. No real funds move.

## Strategy

Never chase a vertical launch. The bot waits for a coin that has proven
real demand (price ran up several-fold from creation on a deep real-SOL
reserve), then buys only a deep pullback (30–45% off the peak) that has
already bounced at least 2% off its post-peak trough, with a sizable buy
(≥0.5 SOL) in the entry batch and buy flow dominating recent flow.
Exits are mechanical: +20% take-profit, −9% stop-loss, a loose trailing
stop once well in profit, a time stop, or an immediate exit on a
whale-sized sell. Stake is 0.5 SOL (capped by the 1%-of-reserve rule),
at most 3 entries per coin with a cooldown, and a tiny 0.015 SOL "scout"
stake on merely-active young coins keeps breadth above the 20-coin
guardrail. Fully deterministic: no clock, randomness, network, or file
reads.

## Layout

- `main.ts` — entrypoint run by the grader (`node main.ts`)
- `strategy.ts` — the strategy and its parameters
- `vendor/makefun-bot.ts` — kit SDK shim, byte-identical to the kit copy

## License

MIT — see [LICENSE](LICENSE).
