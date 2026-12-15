/**
 * File Overview: src/agents/structureAgent.ts
 * What: Reads swing structure first and uses moving averages as confirmation.
 * Why: The workflow should anchor on market structure before indicator overlays.
 */

import type { Direction, MarketDataBundle, SpecialistNote, StructureReport } from "../types/analysis";
import { clampScore } from "../utils/scoring";

type PivotPair = {
  highs: number[];
  lows: number[];
};

function extractRecentPivots(bundle: MarketDataBundle): PivotPair {
  const candles = bundle.candles["1h"];
  const highs: number[] = [];
  const lows: number[] = [];

  for (let index = 2; index < candles.length - 2; index += 1) {
    const current = candles[index];
    // ( evaluate this condition and why to route the decision flow toward the correct result )
    if (
      current.high >= candles[index - 1].high
      && current.high >= candles[index - 2].high
      && current.high >= candles[index + 1].high
      && current.high >= candles[index + 2].high
    ) {
      highs.push(current.high);
    }

    // ( evaluate this condition and why to route the decision flow toward the correct result )
    if (
      current.low <= candles[index - 1].low
      && current.low <= candles[index - 2].low
      && current.low <= candles[index + 1].low
      && current.low <= candles[index + 2].low
    ) {
      lows.push(current.low);
    }
  }

  return {
    highs: highs.slice(-3),
    lows: lows.slice(-3)
  };
}

function classifyStructure(pivots: PivotPair): StructureReport["structure"] {
  const lastTwoHighs = pivots.highs.slice(-2);
  const lastTwoLows = pivots.lows.slice(-2);

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (lastTwoHighs.length < 2 || lastTwoLows.length < 2) {
    return "transition";
  }

  // ( derive this decision flag and why to reuse the same rule consistently in later branches )
  const higherHighs = lastTwoHighs[1] > lastTwoHighs[0];
  // ( derive this decision flag and why to reuse the same rule consistently in later branches )
  const higherLows = lastTwoLows[1] > lastTwoLows[0];
  // ( derive this decision flag and why to reuse the same rule consistently in later branches )
  const lowerHighs = lastTwoHighs[1] < lastTwoHighs[0];
  // ( derive this decision flag and why to reuse the same rule consistently in later branches )
  const lowerLows = lastTwoLows[1] < lastTwoLows[0];

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (higherHighs && higherLows) {
    return "higher_highs_higher_lows";
  }
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (lowerHighs && lowerLows) {
    return "lower_highs_lower_lows";
  }
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if ((higherHighs && lowerLows) || (lowerHighs && higherLows)) {
    return "transition";
  }
  return "range";
}

function fallbackStructureFromTrend(bundle: MarketDataBundle): StructureReport["structure"] {
  const hourly = bundle.candles["1h"];
  const daily = bundle.candles["1d"];
  const hourlyFirst = hourly.at(-Math.min(hourly.length, 120))?.close ?? hourly[0]?.close ?? 0;
  const hourlyLast = hourly.at(-1)?.close ?? hourlyFirst;
  const dailyFirst = daily.at(-Math.min(daily.length, 120))?.close ?? daily[0]?.close ?? 0;
  const dailyLast = daily.at(-1)?.close ?? dailyFirst;
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const hourlyChange = hourlyFirst > 0 ? ((hourlyLast - hourlyFirst) / hourlyFirst) * 100 : 0;
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const dailyChange = dailyFirst > 0 ? ((dailyLast - dailyFirst) / dailyFirst) * 100 : 0;

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (hourlyChange > 2 && dailyChange > 3) {
    return "higher_highs_higher_lows";
  }
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (hourlyChange < -2 && dailyChange < -3) {
    return "lower_highs_lower_lows";
  }
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (Math.abs(hourlyChange) < 1.5 && Math.abs(dailyChange) < 2) {
    return "range";
  }
  return "transition";
}

function mapStructureToTrend(structure: StructureReport["structure"]): StructureReport["trend"] {
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (structure === "higher_highs_higher_lows") {
    return "bullish";
  }
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (structure === "lower_highs_lower_lows") {
    return "bearish";
  }
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (structure === "range") {
    return "sideways";
  }
  return "transitional";
}

function mapTrendToDirection(trend: StructureReport["trend"]): Direction {
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (trend === "bullish") {
    return "long";
  }
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (trend === "bearish") {
    return "short";
  }
  return "neutral";
}

function emaAlignment(bundle: MarketDataBundle): StructureReport["emaAlignment"] {
  const daily = bundle.indicators["1d"];
  const close = bundle.candles["1d"].at(-1)?.close ?? null;

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (
    close !== null
    && daily.ema20 !== null
    && daily.ema50 !== null
    && daily.ema200 !== null
    && close > daily.ema20
    && daily.ema20 > daily.ema50
    && daily.ema50 > daily.ema200
  ) {
    return "bullish";
  }

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (
    close !== null
    && daily.ema20 !== null
    && daily.ema50 !== null
    && daily.ema200 !== null
    && close < daily.ema20
    && daily.ema20 < daily.ema50
    && daily.ema50 < daily.ema200
  ) {
    return "bearish";
  }

  return "mixed";
}

export function analyzeStructure(bundle: MarketDataBundle): SpecialistNote & StructureReport {
  const pivots = extractRecentPivots(bundle);
  const pivotStructure = classifyStructure(pivots);
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const structure =
    pivots.highs.length < 2 || pivots.lows.length < 2
      ? fallbackStructureFromTrend(bundle)
      : pivotStructure;
  const trend = mapStructureToTrend(structure);
  const directionBias = mapTrendToDirection(trend);
  const alignment = emaAlignment(bundle);
  const dailyRsi = bundle.indicators["1d"].rsi ?? 50;
  const hourlyRsi = bundle.indicators["1h"].rsi ?? 50;
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const alignedBonus =
    (trend === "bullish" && alignment === "bullish")
    || (trend === "bearish" && alignment === "bearish")
      ? 14
      : alignment === "mixed"
        ? 0
        : -8;
  const trendStrength = clampScore(
    50
      // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
      + (structure === "higher_highs_higher_lows" || structure === "lower_highs_lower_lows" ? 18 : structure === "range" ? -6 : 4)
      + alignedBonus
      + Math.abs(dailyRsi - 50) * 0.6
  );
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const exhaustionRisk =
    bundle.scenarioTag === "overextended-breakout"
    || hourlyRsi >= 72
    || hourlyRsi <= 28
      ? "high"
      : hourlyRsi >= 66 || hourlyRsi <= 34
        ? "moderate"
        : "low";

  return {
    score: trendStrength,
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    confidence: clampScore(bundle.dataCompleteness - (trend === "transitional" ? 18 : 8)),
    directionBias,
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    summary:
      trend === "bullish"
        ? "Price structure is still printing constructive highs and lows."
        : trend === "bearish"
          ? "Price structure continues to favor lower highs and lower lows."
          : trend === "sideways"
            ? "Structure is rotational and lacks a clean directional sequence."
            : "Structure is transitioning and should be treated with caution.",
    details: [
      `Detected structure state: ${structure}.`,
      `EMA alignment on the higher timeframe is ${alignment}.`,
      `Daily RSI: ${dailyRsi.toFixed(1)} and 1h RSI: ${hourlyRsi.toFixed(1)}.`,
      `Exhaustion risk is ${exhaustionRisk}.`
    ],
    trend,
    structure,
    emaAlignment: alignment,
    trendStrength,
    exhaustionRisk
  };
}
