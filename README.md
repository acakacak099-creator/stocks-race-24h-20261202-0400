# Drift Rider Stocks

[![competition](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/acakacak099-creator/stocks-race-24h-20261202-0400/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/acakacak099-creator/stocks-race-24h-20261202-0400/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)

A tokenized-stock trading bot for the make.fun bounty
[Race a tokenized stock trading bot live for 24 hours](https://make.fun/bounty/stocks-race-24h-20261202-0400).
It trades NVDAX, QQQX, SPYX and TSLAX against USDC on 1-minute bars, speaking
`agent-fun/bars-replay/v1` on stdin/stdout.

## Strategy

Minute bars are too noisy to chase: a full round trip costs ~42 bps in fees,
slippage and pool impact, and every fast momentum rule backtested on the dev
window lost money. So the bot does two slow things:

1. **Average in** — it buys the four symbols in 24 equal slices over the
   first 240 bars, staying near-fully invested while smoothing the entry
   price. The slices alone clear the 20-trade bar.
2. **Hold with a trailing stop** — each position is sold once its value falls
   100 bps under its peak, so a rally that rolls over is banked instead of
   given back. A stopped-out position never re-enters. A portfolio stop sells
   everything if equity falls 5% under its peak.

Everything is integer math on the bars the harness sent — no randomness, no
clock, no environment reads — so two runs on the same data give the same
orders.

## Dev-window grade

Kit's own `grade-local` (`--driver process`): **net PnL +$13.65** on $1,000
starting capital, **98 filled orders**, **max drawdown 0.65%**. The house
buy-and-hold baseline makes +$1.96 on the same window; the plain slice-in
without the trailing stop makes +$4.77.

## Run

Node 22, standard library only:

```sh
node main.ts
```

`vendor/makefun-bars.ts` is a byte-for-byte copy of the kit's protocol shim.
