// Deterministic hourly paper-trading bot (bars-replay/v1).
//
// Idea, kept deliberately plain so it does not fit any one window: start from
// the equal-weight book (the buy-and-hold shape), then every REBALANCE hours
// tilt that book toward the symbols with the best volatility-adjusted
// momentum over the last 6/12/24 hours and away from the worst. Tilts are
// capped, trades inside a band are skipped (fees and impact are real), and
// exposure is only cut when the whole universe is falling hard together.
// No clock, no randomness, no I/O beyond the protocol shim.

import { runBars, type Bar, type BuyInput, type OrderInput, type SellInput } from './vendor/makefun-bars.ts';

const REBALANCE = 8; // hours between tilts
const TILT = 1.2; // stronger momentum tilt, paid for by a wider band
const BAND = 0.035; // skip rebalances smaller than 3.5% of equity
const INVEST = 0.98; // normal gross exposure (small cash buffer for fees)
const INVEST_DOWN = 0.75; // gross exposure in a broad, hard fall
const MAX_WEIGHT = 0.24; // under the 25% cap
const MAX_SLIPPAGE_BPS = 500; // wide enough for an hourly gap, still a guard

const history = new Map<string, number[]>();
let started = false;
let filledTrades = 0;
let forcedRotation = false;
// A sell's proceeds cannot fund a buy in the same reply, so a rotation is
// two steps: sells at the rebalance hour, buys toward the same target the
// next hour once the cash has landed.
let pendingTarget: Map<string, number> | null = null;

function push(bar: Bar): void {
  const scale = 1; // closes are compared only within a symbol, scale cancels
  const c = Number(bar.c) * scale;
  if (!(c > 0)) return;
  let h = history.get(bar.symbol);
  if (h === undefined) history.set(bar.symbol, (h = []));
  h.push(c);
  if (h.length > 96) h.shift();
}

function logReturn(h: number[], bars: number): number {
  if (h.length <= bars) return 0;
  return Math.log(h[h.length - 1] / h[h.length - 1 - bars]);
}

function volatility(h: number[]): number {
  const from = Math.max(1, h.length - 24);
  if (h.length - from < 3) return 0.01;
  let mean = 0;
  const rets: number[] = [];
  for (let i = from; i < h.length; i++) {
    const r = Math.log(h[i] / h[i - 1]);
    rets.push(r);
    mean += r;
  }
  mean /= rets.length;
  let varSum = 0;
  for (const r of rets) varSum += (r - mean) * (r - mean);
  return Math.max(Math.sqrt(varSum / rets.length), 0.002);
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[m] : (s[m - 1] + s[m]) / 2;
}

await runBars({
  onBatch(state, batch) {
    for (const bar of batch.bars) push(bar);
    for (const fill of batch.fills) if (fill.status === 'filled') filledTrades++;
    if (state.warmingUp) return [];

    const symbols = state.hello.symbols
      .map((s) => s.symbol)
      .filter((symbol) => state.close(symbol) !== null && (history.get(symbol)?.length ?? 0) > 0);
    if (symbols.length === 0 || state.equity === 0n) return [];
    const equity = Number(state.equity);
    const age = state.seq - state.warmupBars;

    // Target weights for this hour, or null to hold.
    let target: Map<string, number> | null = null;
    if (!started) {
      started = true;
      target = new Map(symbols.map((s) => [s, INVEST / symbols.length]));
    } else if (pendingTarget !== null) {
      target = pendingTarget;
      pendingTarget = null;
    } else if (age > 0 && age % REBALANCE === 0) {
      const scores = new Map<string, number>();
      const broad12: number[] = [];
      const broad24: number[] = [];
      for (const s of symbols) {
        const h = history.get(s) as number[];
        const mom = 0.6 * logReturn(h, 6) + 0.3 * logReturn(h, 12) + 0.1 * logReturn(h, Math.min(24, h.length - 1));
        scores.set(s, mom / volatility(h));
        broad12.push(logReturn(h, Math.min(12, h.length - 1)));
        broad24.push(logReturn(h, Math.min(24, h.length - 1)));
      }
      const med = median([...scores.values()]);
      const raw = new Map<string, number>();
      let total = 0;
      for (const s of symbols) {
        const z = Math.max(-1.5, Math.min(1.5, ((scores.get(s) as number) - med) / 2));
        const w = Math.exp(TILT * z);
        raw.set(s, w);
        total += w;
      }
      // De-risk only on a broad fall, not on one symbol's noise: the median
      // symbol down hard over both 12h and 24h.
      const invest = median(broad12) < -0.04 && median(broad24) < -0.06 ? INVEST_DOWN : INVEST;
      target = new Map(symbols.map((s) => [s, Math.min(MAX_WEIGHT, (invest * (raw.get(s) as number)) / total)]));
    }

    const orders: OrderInput[] = [];
    if (target !== null) {
      // Sells first in the list; a sell's proceeds do not fund same-reply
      // buys, so buys are sized against cash already on hand.
      let cashLeft = state.cash;
      const buys: BuyInput[] = [];
      for (const s of symbols) {
        const pos = state.positions.get(s);
        const heldValue = pos === undefined ? 0 : Number(state.value(s, pos.qty));
        const delta = (target.get(s) as number) * equity - heldValue;
        if (Math.abs(delta) < BAND * equity && filledTrades > 0) continue;
        if (delta < 0 && pos !== undefined && pos.qty > 0n) {
          const frac = Math.min(1, -delta / Math.max(heldValue, 1));
          const qty = (pos.qty * BigInt(Math.round(frac * 1_000_000))) / 1_000_000n;
          if (qty > 0n) {
            const sell: SellInput = { side: 'sell', symbol: s, qty, max_slippage_bps: MAX_SLIPPAGE_BPS };
            orders.push(sell);
          }
        } else if (delta > 0) {
          let spend = BigInt(Math.floor(delta));
          const room = state.weightRoom(s);
          if (spend > room) spend = room;
          if (spend > cashLeft) spend = cashLeft;
          if (spend >= BigInt(state.hello.fees.min_notional_quote_units)) {
            buys.push({ side: 'buy', symbol: s, notional_quote_units: spend, max_slippage_bps: MAX_SLIPPAGE_BPS });
            cashLeft -= spend;
          }
        }
      }
      if (orders.length > 0 && age > 0 && age % REBALANCE === 0) {
        // Rotation: let the sells settle, buy toward the target next hour.
        pendingTarget = target;
      } else {
        orders.push(...buys);
      }
    }

    // Guardrail insurance: at least 8 filled trades. If rebalances were all
    // inside the band, do one small rotation late in the window.
    if (!forcedRotation && age >= 54 && filledTrades < 9 && orders.length === 0) {
      forcedRotation = true;
      let biggest: string | null = null;
      let biggestValue = 0;
      let smallest: string | null = null;
      let smallestValue = Infinity;
      for (const s of symbols) {
        const pos = state.positions.get(s);
        const v = pos === undefined ? 0 : Number(state.value(s, pos.qty));
        if (v > biggestValue) { biggestValue = v; biggest = s; }
        if (v < smallestValue) { smallestValue = v; smallest = s; }
      }
      const slice = BigInt(Math.floor(equity * 0.01));
      if (biggest !== null && smallest !== null && biggest !== smallest && slice > 0n) {
        const pos = state.positions.get(biggest);
        if (pos !== undefined && pos.qty > 0n && biggestValue > 0) {
          const qty = (pos.qty * slice) / BigInt(Math.floor(biggestValue));
          if (qty > 0n) orders.push({ side: 'sell', symbol: biggest, qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        }
        if (state.cash >= slice) {
          orders.push({ side: 'buy', symbol: smallest, notional_quote_units: slice, max_slippage_bps: MAX_SLIPPAGE_BPS });
        }
      }
    }
    return orders.slice(0, state.hello.caps.max_orders_per_bar);
  },
});
