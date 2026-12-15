import type {
  Candle,
  MarketDataBundle,
  RegimeDetection,
  Timeframe,
} from "../../types/analysis";

const DEFAULT_TIMEFRAME: Timeframe = "1h";

function average(values: number[]): number {
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (values.length === 0) {
    return 0;
  }

  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function roundMetric(value: number): number {
  return Number(value.toFixed(4));
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function computeTrueRanges(candles: Candle[]): number[] {
  const ranges: number[] = [];

  for (let index = 1; index < candles.length; index += 1) {
    const current = candles[index];
    const previous = candles[index - 1];
    // ( evaluate this condition and why to route the decision flow toward the correct result )
    if (!current || !previous) {
      continue;
    }

    ranges.push(
      Math.max(
        current.high - current.low,
        Math.abs(current.high - previous.close),
        Math.abs(current.low - previous.close),
      ),
    );
  }

  return ranges;
}

function computeAtrPct(candles: Candle[], period = 14): number {
  const close = candles.at(-1)?.close ?? 0;
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (close <= 0) {
    return 0;
  }

  const ranges = computeTrueRanges(candles).slice(-period);
  return (average(ranges) / close) * 100;
}

function computeAdx(candles: Candle[], period = 14): number {
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (candles.length < period + 2) {
    return 0;
  }

  const dxValues: number[] = [];

  for (let index = 1; index < candles.length; index += 1) {
    const current = candles[index];
    const previous = candles[index - 1];
    // ( evaluate this condition and why to route the decision flow toward the correct result )
    if (!current || !previous) {
      continue;
    }

    const upMove = current.high - previous.high;
    const downMove = previous.low - current.low;
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    const plusDm = upMove > downMove && upMove > 0 ? upMove : 0;
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    const minusDm = downMove > upMove && downMove > 0 ? downMove : 0;
    const trueRange = Math.max(
      current.high - current.low,
      Math.abs(current.high - previous.close),
      Math.abs(current.low - previous.close),
    );

    // ( evaluate this condition and why to route the decision flow toward the correct result )
    if (trueRange <= 0) {
      continue;
    }

    const plusDi = (plusDm / trueRange) * 100;
    const minusDi = (minusDm / trueRange) * 100;
    const denominator = plusDi + minusDi;

    // ( evaluate this condition and why to route the decision flow toward the correct result )
    if (denominator > 0) {
      dxValues.push((Math.abs(plusDi - minusDi) / denominator) * 100);
    }
  }

  return average(dxValues.slice(-period));
}

function computeRealizedVolatilityPct(candles: Candle[], period = 20): number {
  const closes = candles.slice(-(period + 1)).map((candle) => candle.close);
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (closes.length < 2) {
    return 0;
  }

  const returns = closes.slice(1).map((close, index) => {
    const previous = closes[index] ?? close;
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    return previous > 0 ? (close - previous) / previous : 0;
  });
  const mean = average(returns);
  const variance = average(returns.map((value) => (value - mean) ** 2));

  return Math.sqrt(variance) * Math.sqrt(returns.length) * 100;
}

function computeBollingerBandwidth(candles: Candle[], period = 20): number {
  const closes = candles.slice(-period).map((candle) => candle.close);
  const basis = average(closes);
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (closes.length < period || basis <= 0) {
    return 0;
  }

  const variance = average(closes.map((close) => (close - basis) ** 2));
  const standardDeviation = Math.sqrt(variance);
  const upper = basis + standardDeviation * 2;
  const lower = basis - standardDeviation * 2;

  return ((upper - lower) / basis) * 100;
}

function computeEmaSpreadPct(bundle: MarketDataBundle, timeframe: Timeframe): number {
  const indicators = bundle.indicators[timeframe];
  const ema20 = indicators?.ema20;
  const ema50 = indicators?.ema50;
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (ema20 == null || ema50 == null || ema50 === 0) {
    return 0;
  }

  return ((ema20 - ema50) / ema50) * 100;
}

function computeSlopePct(candles: Candle[], period = 20): number {
  const recent = candles.slice(-period);
  const first = recent[0]?.close ?? 0;
  const last = recent.at(-1)?.close ?? 0;
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (first <= 0) {
    return 0;
  }

  return ((last - first) / first) * 100;
}

export function detectRegime(
  bundle: MarketDataBundle,
  timeframe: Timeframe = DEFAULT_TIMEFRAME,
): RegimeDetection {
  const candles = bundle.candles[timeframe] ?? bundle.candles[DEFAULT_TIMEFRAME];
  const adx = computeAdx(candles);
  const atrPct = computeAtrPct(candles);
  const realizedVolatilityPct = computeRealizedVolatilityPct(candles);
  const bollingerBandwidth = computeBollingerBandwidth(candles);
  const emaSpreadPct = computeEmaSpreadPct(bundle, timeframe);
  const slopePct = computeSlopePct(candles);

  const highVolScore = clamp01(Math.max(atrPct / 4, realizedVolatilityPct / 8));
  const lowVolScore = clamp01(1 - Math.max(atrPct / 1.2, bollingerBandwidth / 4));
  const trendScore = clamp01((adx - 18) / 18 + Math.abs(emaSpreadPct) / 4 + Math.abs(slopePct) / 12);
  const rangeScore = clamp01(1 - trendScore + Math.max(0, 4 - bollingerBandwidth) / 6);

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (highVolScore >= 0.78) {
    return {
      regime: "high_volatility",
      confidence: roundMetric(highVolScore),
      metrics: {
        adx: roundMetric(adx),
        atr_pct: roundMetric(atrPct),
        bollinger_bandwidth: roundMetric(bollingerBandwidth),
        realized_volatility_pct: roundMetric(realizedVolatilityPct),
        ema_spread_pct: roundMetric(emaSpreadPct),
        slope_pct: roundMetric(slopePct),
      },
    };
  }

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (lowVolScore >= 0.7) {
    return {
      regime: "low_volatility",
      confidence: roundMetric(lowVolScore),
      metrics: {
        adx: roundMetric(adx),
        atr_pct: roundMetric(atrPct),
        bollinger_bandwidth: roundMetric(bollingerBandwidth),
        realized_volatility_pct: roundMetric(realizedVolatilityPct),
        ema_spread_pct: roundMetric(emaSpreadPct),
        slope_pct: roundMetric(slopePct),
      },
    };
  }

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (trendScore >= 0.58) {
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    return {
      // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
      regime: slopePct >= 0 || emaSpreadPct >= 0 ? "trending_up" : "trending_down",
      confidence: roundMetric(trendScore),
      metrics: {
        adx: roundMetric(adx),
        atr_pct: roundMetric(atrPct),
        bollinger_bandwidth: roundMetric(bollingerBandwidth),
        realized_volatility_pct: roundMetric(realizedVolatilityPct),
        ema_spread_pct: roundMetric(emaSpreadPct),
        slope_pct: roundMetric(slopePct),
      },
    };
  }

  return {
    regime: "ranging",
    confidence: roundMetric(rangeScore),
    metrics: {
      adx: roundMetric(adx),
      atr_pct: roundMetric(atrPct),
      bollinger_bandwidth: roundMetric(bollingerBandwidth),
      realized_volatility_pct: roundMetric(realizedVolatilityPct),
      ema_spread_pct: roundMetric(emaSpreadPct),
      slope_pct: roundMetric(slopePct),
    },
  };
}
