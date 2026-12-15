/**
 * File Overview: src/tools/indicators.ts
 * What: Wraps external or derived market-data functionality behind typed adapter-style helpers.
 * Why: Hides provider-specific fetching and derived indicator details behind a stable interface.
 * How: Fetches or computes raw market inputs, then returns normalized results that services and agents can trust.
 */

import type { Candle, IndicatorSnapshot, Timeframe } from "../types/analysis";

function average(values: number[]): number | null {
  if (values.length === 0) {
    return null;
  }
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function ema(values: number[], period: number): number | null {
  if (values.length < period) {
    return null;
  }

  const multiplier = 2 / (period + 1);
  let result = values.slice(0, period).reduce((sum, value) => sum + value, 0) / period;

  for (const value of values.slice(period)) {
    result = (value - result) * multiplier + result;
  }

  return result;
}

function rsi(values: number[], period = 14): number | null {
  if (values.length <= period) {
    return null;
  }

  let gains = 0;
  let losses = 0;

  for (let i = 1; i <= period; i += 1) {
    const change = values[i] - values[i - 1];
    if (change >= 0) {
      gains += change;
    } else {
      losses -= change;
    }
  }

  let avgGain = gains / period;
  let avgLoss = losses / period;

  for (let i = period + 1; i < values.length; i += 1) {
    const change = values[i] - values[i - 1];
    const gain = change > 0 ? change : 0;
    const loss = change < 0 ? -change : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
  }

  if (avgLoss === 0) {
    return 100;
  }

  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

function macd(values: number[]): { macd: number | null; signal: number | null; histogram: number | null } {
  const fast = ema(values, 12);
  const slow = ema(values, 26);

  if (fast === null || slow === null) {
    return { macd: null, signal: null, histogram: null };
  }

  const macdLine = fast - slow;
  const macdHistory = values.slice(-35).map((_, index, arr) => {
    const window = arr.slice(0, index + 1);
    const fastValue = ema(window, Math.min(12, Math.max(2, window.length - 1)));
    const slowValue = ema(window, Math.min(26, Math.max(3, window.length - 1)));
    if (fastValue === null || slowValue === null) {
      return 0;
    }
    return fastValue - slowValue;
  });
  const signal = ema(macdHistory, Math.min(9, macdHistory.length));
  const histogram = signal === null ? null : macdLine - signal;

  return { macd: macdLine, signal, histogram };
}

function trueRange(current: Candle, previous?: Candle): number {
  if (!previous) {
    return current.high - current.low;
  }

  return Math.max(
    current.high - current.low,
    Math.abs(current.high - previous.close),
    Math.abs(current.low - previous.close)
  );
}

function atr(candles: Candle[], period = 14): number | null {
  if (candles.length < period + 1) {
    return null;
  }

  const ranges = candles.slice(1).map((candle, index) => trueRange(candle, candles[index]));
  const recent = ranges.slice(-period);
  return average(recent);
}

function stochasticRsi(values: number[], period = 14): number | null {
  if (values.length < period * 2) {
    return null;
  }

  const rsiSeries: number[] = [];
  for (let i = period; i < values.length; i += 1) {
    const subset = values.slice(0, i + 1);
    const currentRsi = rsi(subset, period);
    if (currentRsi !== null) {
      rsiSeries.push(currentRsi);
    }
  }

  const window = rsiSeries.slice(-period);
  const current = window.at(-1);
  const min = Math.min(...window);
  const max = Math.max(...window);

  if (current === undefined || max === min) {
    return null;
  }

  return ((current - min) / (max - min)) * 100;
}

function vwap(candles: Candle[]): number | null {
  if (candles.length === 0) {
    return null;
  }

  let cumulativePriceVolume = 0;
  let cumulativeVolume = 0;

  for (const candle of candles.slice(-50)) {
    const typicalPrice = (candle.high + candle.low + candle.close) / 3;
    cumulativePriceVolume += typicalPrice * candle.volume;
    cumulativeVolume += candle.volume;
  }

  if (cumulativeVolume === 0) {
    return null;
  }

  return cumulativePriceVolume / cumulativeVolume;
}

function snapshotForTimeframe(timeframe: Timeframe, candles: Candle[]): IndicatorSnapshot {
  const closes = candles.map((candle) => candle.close);
  const { macd: macdValue, signal, histogram } = macd(closes);

  return {
    timeframe,
    rsi: rsi(closes),
    macd: macdValue,
    macdSignal: signal,
    macdHistogram: histogram,
    stochasticRsi: stochasticRsi(closes),
    atr: atr(candles),
    ema20: ema(closes, 20),
    ema50: ema(closes, 50),
    ema100: ema(closes, 100),
    ema200: ema(closes, 200),
    vwap: vwap(candles)
  };
}

export function fetchIndicatorSnapshots(
  candlesByTimeframe: Record<Timeframe, Candle[]>
): Record<Timeframe, IndicatorSnapshot> {
  return {
    "15m": snapshotForTimeframe("15m", candlesByTimeframe["15m"]),
    "1h": snapshotForTimeframe("1h", candlesByTimeframe["1h"]),
    "4h": snapshotForTimeframe("4h", candlesByTimeframe["4h"]),
    "1d": snapshotForTimeframe("1d", candlesByTimeframe["1d"]),
    "3d": snapshotForTimeframe("3d", candlesByTimeframe["3d"]),
    "1w": snapshotForTimeframe("1w", candlesByTimeframe["1w"]),
    "1M": snapshotForTimeframe("1M", candlesByTimeframe["1M"])
  };
}
