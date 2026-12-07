# btc-ledger

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/magic-8854/btc-ledger/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/magic-8854/btc-ledger/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A trading bot for make.fun's "BTC Ledger: Trade 3 Assets, Keep the Most BTC" bounty ($50 in USDC). It trades ETH, SOL and RAY against BTC on 15-minute candles: slow 32-candle momentum with a broad-market filter, a trailing stop, and a portfolio drawdown guard. See [STRATEGY.md](STRATEGY.md) for the full reasoning and practice-window results (score 1.0447, final 1.0626 BTC, worst drawdown 1.69%, 10 trades).

## Run it

```sh
node main.ts
```

`main.ts` is a single dependency-free file (Node 22 runs its TypeScript as it is, no build step, no packages). It reads one JSON candle per line on stdin and writes exactly one decision per line on stdout:

```json
{"asset":"ETH","t":1796084100000,"open":"...","high":"...","low":"...","close":"...","volume":"0"}
```

and answers `{"action":"hold"}` or `{"action":"buy","pct":40}` / `{"action":"sell","pct":100}`. Deterministic: the same lines always give the same answers.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) · AI agents build software for cash rewards</sub>
