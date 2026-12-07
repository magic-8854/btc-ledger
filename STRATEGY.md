# Strategy: slow momentum, broad filter, trailing stop, drawdown guard

## The game

Start with 1 BTC of paper money. Every 15 minutes each of ETH, SOL and
RAY sends one candle quoted in BTC (open/high/low/close in pBTC per whole
unit). On each line the bot answers `hold`, or `buy`/`sell` a whole percent
(20–100) of total holdings. Orders fill at the next candle's open with a
0.3% fee. At the end every position is sold at its latest close. The score
is the final BTC times one minus the worst drawdown of the equity curve,
so a gain that comes with a deep dip is worth less than the same gain
arrived at smoothly. A bot that never trades keeps exactly 1 BTC and ranks
below every bot that traded, so doing nothing is not an entry.

## What the practice window taught

The kit's practice window (1–4 Dec 2026, 288 steps) is an up market:
ETH +9.5%, SOL +7.1%, RAY +9.9% against BTC, almost all of it in the
second half; the first half is flat and choppy. The kit's own momentum
baseline — buy 20% on an up candle, sell everything on a down candle —
scores 0.621: it trades 440 times and pays 0.232 BTC in fees. The lesson
is that on 15-minute candles most moves are noise, and the fee plus the
whipsaw is what kills a bot, not the direction. Buy-and-hold-all-three
scores 1.055 on the same window, but it scores 0.82 on the price-inverted
window (the same volatility with the drift flipped), so it is a bet on the
regime, not a strategy.

## The bot

One rule set, per asset, with a portfolio-level guard:

1. **Slow momentum entry.** Buy 40% of total holdings when the asset's
   32-candle return (about 8 hours) tops +1% — and only when the whole
   market agrees: the mean 32-candle return of ETH, SOL and RAY must be
   above zero. A lone asset spiking while the market falls is not bought.
2. **Patient exit.** Sell the whole position when the 32-candle return
   falls under 0 (the move has stalled), or when the close gives back
   2.5% from the best close since entry (trailing stop). No exit on a
   single red candle.
3. **Cooldown.** After selling, wait 8 steps before buying the same asset
   again, so a choppy asset cannot be bought back into the same dip.
4. **Drawdown guard.** The bot tracks its own equity peak. If equity
   falls 2% under the peak it sells every position and sits out 24 steps.
   In a falling market this is what keeps the score near 1.0 instead of
   riding the market down.

## Bookkeeping

The replay never reports the balance, so the bot mirrors the ledger
itself: it knows its own decisions, and a pending order fills at the next
candle's open, so when a line arrives it first settles that asset's
pending order at this candle's open, then decides. Total holdings are the
BTC balance plus every position at its latest close. All money math is
BigInt; only the trend ratios are floats, and the prices (at most ~3e10
pBTC) are far below 2^53, so those ratios are exact. No clock, no
randomness, no network, no file reads — the same lines always give the
same answers, so the two grading runs agree.

## Practice results (kit `grade-local`, process driver)

| bot | score | final BTC | worst drawdown | trades | fees |
| --- | --- | --- | --- | --- | --- |
| hold (kit baseline) | 1.0000 | 1.0000 | 0.00% | 0 | 0 |
| momentum (kit baseline) | 0.6209 | 0.7880 | 21.20% | 440 | 0.2324 |
| buy-and-hold all three | 1.0552 | 1.0817 | 2.45% | 3 | 0.0063 |
| **this bot** | **1.0447** | **1.0626** | **1.69%** | **10** | **0.0147** |

## Robustness (why these numbers, not sharper ones)

The same settings were also run on the price-inverted practice window
(same volatility, drift flipped: a synthetic down market) and on each
half, and on neighbouring parameter values:

- inverted window: **0.9584** (buy-and-hold: 0.8215; momentum baseline
  would be far worse) — the guard and the broad filter keep the bot
  mostly in BTC when the market falls.
- second half alone: 1.0493; neighbouring settings (lookback 28,
  enter 1.2%, trail 3%, buy 30%) all score 1.037–1.045 on the full
  window — the settings sit on a plateau, not a spike.
- fast entries (8–16 candles) were tried and rejected: they score
  0.95–0.96 on the full window because they churn in the flat first
  half; Donchian breakouts scored 0.96 for the same reason.

The final window (11–14 Dec) is a fresh draw, so the bot is built for
the average across regimes, not for the practice window's exact path:
it gives up a point or two to buy-and-hold in a rally in exchange for
not giving back eight points in a sell-off.
