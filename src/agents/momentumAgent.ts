/**
 * File Overview: src/agents/momentumAgent.ts
 * What: Contains agent-facing logic that analyzes, coordinates, or routes trading workflows.
 * Why: Keeps each analysis or execution stage modular so orchestration stays predictable.
 * How: Combines typed inputs, prompts, and tool data into normalized outputs for the next workflow step.
 */

import type { Direction, MarketDataBundle, SpecialistNote } from "../types/analysis";
import { clampScore } from "../utils/scoring";

function inferMomentumDirection(bundle: MarketDataBundle): Direction {
  const higher = bundle.indicators["1d"];
  const lower = bundle.indicators["1h"];

  const positiveSignals = [
    (higher.rsi ?? 50) > 55,
    (lower.rsi ?? 50) > 52,
    (higher.macdHistogram ?? 0) > 0,
    (lower.macdHistogram ?? 0) > 0
  ].filter(Boolean).length;

  const negativeSignals = [
    (higher.rsi ?? 50) < 45,
    (lower.rsi ?? 50) < 48,
    (higher.macdHistogram ?? 0) < 0,
    (lower.macdHistogram ?? 0) < 0
  ].filter(Boolean).length;

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (positiveSignals >= 3) {
    return "long";
  }
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (negativeSignals >= 3) {
    return "short";
  }
  return "neutral";
}

export function analyzeMomentum(bundle: MarketDataBundle): SpecialistNote & {
  movingAverageSummary: string;
  volumeSummary: string;
} {
  const directionBias = inferMomentumDirection(bundle);
  const hourly = bundle.indicators["1h"];
  const daily = bundle.indicators["1d"];
  const lastDailyClose = bundle.candles["1d"].at(-1)?.close ?? null;

  const aboveTrendFilters = [
    lastDailyClose !== null && daily.ema20 !== null && lastDailyClose > daily.ema20,
    lastDailyClose !== null && daily.ema50 !== null && lastDailyClose > daily.ema50,
    lastDailyClose !== null && daily.ema200 !== null && lastDailyClose > daily.ema200
  ].filter(Boolean).length;

  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const scoreBase =
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    directionBias === "neutral" ? 58 : directionBias === "long" ? 76 : 74;
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const rsiPenalty =
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    bundle.scenarioTag === "overextended-breakout" && (hourly.rsi ?? 50) > 72 ? 12 : 0;
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const conflictPenalty =
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    bundle.scenarioTag === "conflicting-timeframes" ? 15 : 0;

  // ( derive this decision flag and why to reuse the same rule consistently in later branches )
  const movingAverageSummary = lastDailyClose === null
    ? "Moving average context is incomplete."
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    : `Daily price is ${aboveTrendFilters >= 2 ? "holding above" : "not cleanly above"} key trend filters, with EMA20 ${formatValue(daily.ema20)}, EMA50 ${formatValue(daily.ema50)}, and EMA200 ${formatValue(daily.ema200)}.`;

  const recentHourlyVolume = bundle.candles["1h"].slice(-15).reduce((sum, candle) => sum + candle.volume, 0);
  const olderHourlyVolume = bundle.candles["1h"].slice(-30, -15).reduce((sum, candle) => sum + candle.volume, 0);
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const volumeRatio = olderHourlyVolume <= 0 ? 1 : recentHourlyVolume / olderHourlyVolume;
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const volumeSummary =
    volumeRatio > 1.1
      ? `Recent volume participation is improving enough to support continuation if price confirms. 1h relative volume ratio: ${volumeRatio.toFixed(2)}x.`
      : volumeRatio < 0.9
        ? `Volume participation is fading, so breakouts should be treated more cautiously. 1h relative volume ratio: ${volumeRatio.toFixed(2)}x.`
        : `Volume participation is steady rather than clearly expanding. 1h relative volume ratio: ${volumeRatio.toFixed(2)}x.`;

  return {
    score: clampScore(scoreBase + aboveTrendFilters * 4 - rsiPenalty - conflictPenalty),
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    confidence: clampScore(bundle.dataCompleteness - (conflictPenalty > 0 ? 18 : 10)),
    directionBias,
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    summary:
      directionBias === "long"
        ? "Momentum is constructive overall, though entry quality still depends on extension."
        : directionBias === "short"
          ? "Momentum favors downside continuation more than sustained upside reversal."
          : "Momentum is mixed and does not offer a clean directional confirmation.",
    details: [
      `15m RSI: ${formatValue(bundle.indicators["15m"].rsi)}. 1h RSI: ${formatValue(hourly.rsi)}. 1d RSI: ${formatValue(daily.rsi)}.`,
      `15m MACD histogram: ${formatValue(bundle.indicators["15m"].macdHistogram)}. 1h MACD histogram: ${formatValue(hourly.macdHistogram)}. 1d MACD histogram: ${formatValue(daily.macdHistogram)}.`,
      `1h stochastic RSI: ${formatValue(hourly.stochasticRsi)}.`,
      movingAverageSummary
    ],
    movingAverageSummary,
    volumeSummary
  };
}

function formatValue(value: number | null): string {
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  return value === null ? "n/a" : value.toFixed(2);
}
