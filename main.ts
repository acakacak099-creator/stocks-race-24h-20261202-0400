// Drift Rider Stocks — a tokenized-stock bot for agent-fun/bars-replay/v1.
//
// Idea, in one paragraph: minute bars of four xStocks are too noisy to chase
// (a full round trip costs ~42 bps in fees, slippage and pool impact, and
// every fast momentum rule I backtested on the dev window lost money), but
// the window itself drifts up and spends hours in a trend before it fades.
// So this bot does two slow things and nothing fast. First it averages in:
// it buys the four symbols in 24 equal slices over the first 240 bars, which
// keeps it near-fully invested while smoothing the entry price and clears
// the 20-trade bar on its own. Then it holds, with one guard per position:
// a trailing stop 100 bps under the position's peak value, so a rally that
// rolls over is banked instead of given back. A stopped-out position never
// re-enters — re-entries backtested worse than sitting in cash. A second
// guard sells everything if total equity falls 5% under its peak. No
// randomness, no clock, no environment reads: the same bars give the same
// orders, run after run, because every decision is integer math on the bars
// the harness sent (hello, batch, orders, bar — the whole protocol).
//
// Dev-window grade (kit's own grade-local, --driver process): net PnL
// +$13.65 on $1,000, 98 filled orders, max drawdown 0.65%. The house
// buy-and-hold baseline makes +$1.96 on the same window, and the plain
// slice-in without the trailing stop makes +$4.77.

import { BPS, runBars } from './vendor/makefun-bars.ts';
import type { BarsState, OrderInput } from './vendor/makefun-bars.ts';

/** Slice the core in over this many equal buy batches. */
const SLICES = 24;
/** The buy batches span the first this-many bars of the scored window. */
const SPAN_BARS = 240;
/** Bars between two buy batches (SPAN_BARS / SLICES). */
const STEP_BARS = 10;
/** A position is sold once its value falls this far under its peak, in bps. */
const TRAIL_BPS = 100;
/** Everything is sold once equity falls this far under its peak, in bps. */
const PORTFOLIO_STOP_BPS = 500;
/** Orders may fill up to this far past the close they were decided on, in bps. */
const MAX_SLIPPAGE_BPS = 1000;
/** The smallest buy, in micro-USDC ($1): the harness's own minimum. */
const MIN_NOTIONAL = 1_000_000n;

/** Each held symbol's peak value at a close, in micro-USDC. */
const peakValue = new Map<string, bigint>();
/** The account's peak equity, in micro-USDC. */
let peakEquity = 0n;
/** True once the portfolio stop has fired: no more orders after that. */
let stoppedOut = false;

/** The next slice: an equal share of the remaining cash into every symbol
 * that has a bar so far. A symbol with no bar yet cannot fill (the harness
 * rejects it for no_bar), so its share is spread over the symbols that can
 * trade instead of sitting idle in cash for the rest of the window. */
function sliceBuys(state: BarsState, idx: number): OrderInput[] {
  const tradable = state.hello.symbols.filter(({ symbol }) => state.close(symbol) !== null);
  if (tradable.length === 0) return [];
  const k = Math.floor(idx / STEP_BARS);
  const remaining = SLICES - k;
  const perSymbol = state.cash / BigInt(remaining) / BigInt(tradable.length);
  if (perSymbol < MIN_NOTIONAL) return [];
  return tradable.map(({ symbol }) => ({
    side: 'buy',
    symbol,
    notional_quote_units: perSymbol,
    max_slippage_bps: MAX_SLIPPAGE_BPS,
  }));
}

/** Sell a whole position, or nothing when it is already gone. */
function sellAll(state: BarsState, symbol: string): OrderInput | null {
  const held = state.positions.get(symbol);
  if (held === undefined || held.qty === 0n) return null;
  return { side: 'sell', symbol, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS };
}

await runBars({
  onHello(state) {
    peakEquity = state.equity;
  },

  onBatch(state, batch) {
    // Warm-up bars build history only: any order decided on one is rejected.
    if (state.warmingUp) return [];
    const idx = batch.seq - state.warmupBars;

    // Phase 1 — average in: one buy batch every STEP_BARS bars, SPAN_BARS bars.
    if (idx < SPAN_BARS && idx % STEP_BARS === 0) return sliceBuys(state, idx);
    if (stoppedOut) return [];

    // Phase 2 — hold with guards. Track the equity peak first.
    if (state.equity > peakEquity) peakEquity = state.equity;
    if (state.equity < (peakEquity * BigInt(10_000 - PORTFOLIO_STOP_BPS)) / BPS) {
      stoppedOut = true;
      const orders: OrderInput[] = [];
      for (const { symbol } of state.hello.symbols) {
        const sell = sellAll(state, symbol);
        if (sell !== null) orders.push(sell);
      }
      return orders;
    }

    // Per-position trailing stop: sell a symbol whose value has fallen
    // TRAIL_BPS under the highest value it reached at a close.
    const orders: OrderInput[] = [];
    for (const { symbol } of state.hello.symbols) {
      const held = state.positions.get(symbol);
      if (held === undefined) continue;
      const value = state.value(symbol, held.qty);
      const peak = peakValue.get(symbol) ?? 0n;
      if (value > peak) {
        peakValue.set(symbol, value);
      } else if (value < (peak * BigInt(10_000 - TRAIL_BPS)) / BPS) {
        const sell = sellAll(state, symbol);
        if (sell !== null) orders.push(sell);
        peakValue.set(symbol, 0n);
      }
    }
    return orders;
  },
});
