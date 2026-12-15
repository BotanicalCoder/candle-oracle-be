/**
 * File Overview: src/agents/patternCandleAgent.ts
 * What: Detects high-level patterns only when they line up with location and trend context.
 * Why: Patterns without structure or level context are usually noise.
 */

import type { LevelReport, MarketDataBundle, PatternSignal, StructureReport } from "../types/analysis";

function nearZone(price: number, low: number, high: number): boolean {
  const midpoint = (low + high) / 2;
  return Math.abs(price - midpoint) <= Math.max(midpoint * 0.004, 0.0001);
}

export function analyzePatterns(
  bundle: MarketDataBundle,
  structure: StructureReport,
  levels: LevelReport
): PatternSignal[] {
  const candles15m = bundle.candles["15m"];
  const candles1h = bundle.candles["1h"];
  const last = candles15m.at(-1);
  const prior = candles15m.at(-2);
  const lastHour = candles1h.at(-1);
  const price = bundle.priceContext.lastPrice ?? last?.close ?? 0;

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (!last || !prior || !lastHour) {
    return [];
  }

  const topSupport = levels.supportZones[0];
  const topResistance = levels.resistanceZones[0];
  const patterns: PatternSignal[] = [];

  // ( derive this decision flag and why to reuse the same rule consistently in later branches )
  const bullishEngulfing =
    prior.close < prior.open
    && last.close > last.open
    && last.close >= prior.open
    && last.open <= prior.close;
  // ( derive this decision flag and why to reuse the same rule consistently in later branches )
  const bearishEngulfing =
    prior.close > prior.open
    && last.close < last.open
    && last.open >= prior.close
    && last.close <= prior.open;

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (topSupport && bullishEngulfing && nearZone(price, topSupport.low, topSupport.high)) {
    patterns.push({
      // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
      name: structure.trend === "bullish" ? "pullback_reclaim" : "support_reversal",
      // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
      confidence: structure.trend === "bullish" ? 72 : 68,
      locationQuality: "near_support",
      status: "confirmed"
    });
  }

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (topResistance && bearishEngulfing && nearZone(price, topResistance.low, topResistance.high)) {
    patterns.push({
      // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
      name: structure.trend === "bearish" ? "rejection_reversal" : "resistance_reversal",
      // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
      confidence: structure.trend === "bearish" ? 72 : 68,
      locationQuality: "near_resistance",
      status: "confirmed"
    });
  }

  const recentHighs = candles1h.slice(-12).map((candle) => candle.high);
  const recentLows = candles1h.slice(-12).map((candle) => candle.low);
  const compressedRange = Math.max(...recentHighs) - Math.min(...recentLows);
  const atr = bundle.indicators["1h"].atr ?? 0;

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (
    structure.trend === "bullish"
    && topResistance
    && compressedRange <= Math.max(atr * 1.8, price * 0.012)
    && price >= topResistance.low * 0.995
  ) {
    patterns.push({
      name: "bull_flag",
      confidence: 68,
      locationQuality: "breakout_area",
      status: "developing"
    });
  }

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (
    structure.trend === "bearish"
    && topSupport
    && compressedRange <= Math.max(atr * 1.8, price * 0.012)
    && price <= topSupport.high * 1.005
  ) {
    patterns.push({
      name: "bear_flag",
      confidence: 68,
      locationQuality: "breakout_area",
      status: "developing"
    });
  }

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (patterns.length === 0 && (topSupport || topResistance)) {
    patterns.push({
      name: "range_rotation",
      confidence: 48,
      // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
      locationQuality: topSupport && nearZone(price, topSupport.low, topSupport.high) ? "near_support" : "mid_range",
      status: "developing"
    });
  }

  return patterns.slice(0, 3);
}
