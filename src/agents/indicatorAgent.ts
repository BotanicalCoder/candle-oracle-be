/**
 * File Overview: src/agents/indicatorAgent.ts
 * What: Converts indicator snapshots into a compact momentum and volatility view.
 * Why: Indicators should support structure, not replace it.
 */

import type { Candle, IndicatorReport, MarketDataBundle } from "../types/analysis";
import { clampScore } from "../utils/scoring";

function detectMacdSignal(bundle: MarketDataBundle): IndicatorReport["macdSignal"] {
  const hourly = bundle.indicators["1h"];
  const macd = hourly.macd ?? 0;
  const signal = hourly.macdSignal ?? 0;
  const histogram = hourly.macdHistogram ?? 0;

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (macd > signal && histogram > 0) {
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    return Math.abs(macd - signal) < 0.15 ? "bullish_cross" : "bullish";
  }
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (macd < signal && histogram < 0) {
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    return Math.abs(macd - signal) < 0.15 ? "bearish_cross" : "bearish";
  }
  return "flat";
}

function detectDivergence(candles: Candle[], rsi: number | null): IndicatorReport["divergence"] {
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (candles.length < 20 || rsi === null) {
    return "none";
  }

  const firstWindow = candles.slice(-20, -10);
  const secondWindow = candles.slice(-10);
  const firstLow = Math.min(...firstWindow.map((candle) => candle.low));
  const secondLow = Math.min(...secondWindow.map((candle) => candle.low));
  const firstHigh = Math.max(...firstWindow.map((candle) => candle.high));
  const secondHigh = Math.max(...secondWindow.map((candle) => candle.high));

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (secondLow < firstLow && rsi > 40) {
    return "bullish";
  }
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (secondHigh > firstHigh && rsi < 60) {
    return "bearish";
  }
  return "none";
}

export function analyzeIndicators(bundle: MarketDataBundle): IndicatorReport {
  const hourly = bundle.indicators["1h"];
  const fourHour = bundle.indicators["4h"];
  const daily = bundle.indicators["1d"];
  const lastClose = bundle.candles["1h"].at(-1)?.close ?? null;
  const vwap = hourly.vwap;
  const macdSignal = detectMacdSignal(bundle);
  const divergence = detectDivergence(bundle.candles["1h"], hourly.rsi);
  const bullishSignals = [
    (daily.rsi ?? 50) >= 55,
    (fourHour.rsi ?? 50) >= 53,
    macdSignal === "bullish" || macdSignal === "bullish_cross",
    lastClose !== null && vwap !== null && lastClose > vwap,
    divergence === "bullish"
  ].filter(Boolean).length;
  const bearishSignals = [
    (daily.rsi ?? 50) <= 45,
    (fourHour.rsi ?? 50) <= 47,
    macdSignal === "bearish" || macdSignal === "bearish_cross",
    lastClose !== null && vwap !== null && lastClose < vwap,
    divergence === "bearish"
  ].filter(Boolean).length;

  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const momentum =
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    bullishSignals > bearishSignals ? "bullish" : bearishSignals > bullishSignals ? "bearish" : "neutral";
  const atrPct1h = bundle.volatility.atrPctByTimeframe["1h"] ?? 0;
  const atrPct4h = bundle.volatility.atrPctByTimeframe["4h"] ?? 0;
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const volatility =
    atrPct1h > atrPct4h * 1.1
      ? "expanding"
      : atrPct1h < atrPct4h * 0.85
        ? "contracting"
        : "stable";

  const rsiBalance = Math.abs((hourly.rsi ?? 50) - 50);
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const vwapBonus =
    lastClose !== null && vwap !== null
      ? Math.abs(((lastClose - vwap) / Math.max(vwap, 0.0001)) * 100) > 0.4
        ? 6
        : 2
      : 0;
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const divergenceAdjustment = divergence === "none" ? 0 : 8;
  const indicatorScore = clampScore(55 + rsiBalance + vwapBonus + divergenceAdjustment + (bullishSignals - bearishSignals) * 6);

  return {
    momentum,
    volatility,
    rsi: hourly.rsi,
    macdSignal,
    atr: hourly.atr,
    vwap,
    divergence,
    indicatorScore
  };
}
