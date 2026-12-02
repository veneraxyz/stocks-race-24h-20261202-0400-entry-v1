// stocks-race bot: two-sleeve long-only trend + dip system on 1-minute xStock bars.
//
// Idea: a 24h session of tokenized stocks drifts slowly and mean-reverts around that
// drift, so one signal is not enough. Each asset is traded by whichever sleeve fires:
//
//   - Dip sleeve: when the close falls at least 70 bps under its trailing 180-bar
//     average, buy the dip; sell when the price recovers to that average, or on a
//     200 bps stop against cost, or a 125 bps trail under the position's peak value.
//   - Trend sleeve: when the 120-bar return tops 50 bps while the 240-bar return is
//     also above 50 bps, the asset is in a real multi-hour up-move, so buy it; sell
//     on a 125 bps trail under the peak value, or when the 240-bar return turns flat.
//
// Size is 35% of equity per asset (under the 50% weight cap), sells always exit the
// whole position, slippage allowance is 200 bps, and nothing trades during warm-up.
// No clock, environment or randomness is read: the same bars give the same orders.

import { runBars, type Bar, type BarsState, type BuyInput, type OrderInput, type SellInput } from './vendor/makefun-bars.ts';

const SMA_BARS = 180;
const DIP_BPS = 70;
const STOP_BPS = 200;
const TRAIL_BPS = 125;
const SHORT_BARS = 120;
const LONG_BARS = 240;
const ENTRY_BPS = 50;
const LONG_BPS = 50;
const SIZE_BPS = 3500;
const MAX_SLIPPAGE_BPS = 200;
const MIN_HISTORY = 30;

type Sleeve = 'dip' | 'trend';

interface Asset {
  closes: bigint[];
  kind: Sleeve | null;
  peak: bigint;
}

const assets = new Map<string, Asset>();

function assetFor(symbol: string): Asset {
  let a = assets.get(symbol);
  if (a === undefined) {
    a = { closes: [], kind: null, peak: 0n };
    assets.set(symbol, a);
  }
  return a;
}

/** Mean of the last `n` closes before the current bar, or null when too few exist. */
function trailingMean(a: Asset, n: number): bigint | null {
  const len = a.closes.length;
  if (len < MIN_HISTORY) return null;
  const take = n < len ? n : len;
  let sum = 0n;
  for (let i = len - take; i < len; i++) sum += a.closes[i]!;
  return sum / BigInt(take);
}

/** Return in bps of the current close against the close `bars` bars ago, or null. */
function trailingReturn(a: Asset, close: bigint, bars: number): bigint | null {
  const len = a.closes.length;
  if (len < bars) return null;
  const then = a.closes[len - bars]!;
  if (then === 0n) return null;
  return ((close - then) * 10000n) / then;
}

await runBars({
  onBatch(state: BarsState, batch: { bars: Bar[] }) {
    // Refresh each traded asset's peak value and sleeve from the account the
    // harness reports (fills from the previous reply have already landed).
    // A sleeve is cleared only once its position is actually gone: a sell the
    // market refused leaves the position held, so the sleeve must survive it.
    const held = new Map<string, { qty: bigint; cost: bigint }>();
    for (const [symbol, p] of state.positions) held.set(symbol, p);
    for (const [symbol, a] of assets) {
      if (a.kind !== null && !held.has(symbol)) {
        a.kind = null;
        a.peak = 0n;
      }
    }

    const orders: OrderInput[] = [];
    const sells: SellInput[] = [];
    const buySyms: string[] = [];

    for (const bar of batch.bars) {
      const a = assetFor(bar.symbol);
      const close = BigInt(bar.c);
      const mean = trailingMean(a, SMA_BARS);
      const shortRet = trailingReturn(a, close, SHORT_BARS);
      const longRet = trailingReturn(a, close, LONG_BARS);
      const p = held.get(bar.symbol);

      if (p !== undefined) {
        const value = state.value(bar.symbol, p.qty, close);
        if (value > a.peak) a.peak = value;
        const trailed = a.peak > 0n && value * 10000n <= a.peak * BigInt(10000 - TRAIL_BPS);
        let exit = trailed;
        if (a.kind === 'dip') {
          const recovered = mean !== null && close >= mean;
          const stopped = value * 10000n <= p.cost * BigInt(10000 - STOP_BPS);
          exit = exit || recovered || stopped;
        } else {
          const faded = longRet !== null && longRet < 0n;
          exit = exit || faded;
        }
        if (exit) {
          sells.push({ side: 'sell', symbol: bar.symbol, qty: p.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        }
      } else {
        let kind: Sleeve | null = null;
        if (mean !== null && close * 10000n <= mean * BigInt(10000 - DIP_BPS)) kind = 'dip';
        else if (shortRet !== null && longRet !== null && shortRet > BigInt(ENTRY_BPS) && longRet > BigInt(LONG_BPS)) kind = 'trend';
        if (kind !== null) {
          a.kind = kind;
          buySyms.push(bar.symbol);
        }
      }
      a.closes.push(close);
    }

    if (state.warmingUp) return [];

    // Sells first (their proceeds never fund this reply's buys), then buys sized
    // at 35% of equity each, capped by the weight room and the cash left.
    for (const s of sells) orders.push(s);
    let cash = state.cash;
    const byWeight = (BigInt(state.hello.caps.max_weight_bps) * state.equity) / 10000n;
    const slice = (state.equity * BigInt(SIZE_BPS)) / 10000n;
    for (const symbol of buySyms) {
      if (orders.length >= state.hello.caps.max_orders_per_bar) break;
      const room = state.weightRoom(symbol);
      let amount = slice < byWeight ? slice : byWeight;
      if (amount > room) amount = room;
      if (amount > cash) amount = cash;
      if (amount < BigInt(state.hello.fees.min_notional_quote_units)) continue;
      const buy: BuyInput = { side: 'buy', symbol, notional_quote_units: amount, max_slippage_bps: MAX_SLIPPAGE_BPS };
      orders.push(buy);
      cash -= amount;
    }
    return orders;
  },
});
