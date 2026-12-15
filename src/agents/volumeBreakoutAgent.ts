/**
 * File Overview: src/agents/volumeBreakoutAgent.ts
 * What: Validates whether price movement has participation behind it.
 * Why: Breakouts without volume tend to fail more often.
 */

import type { IndicatorReport, LevelReport, MarketDataBundle, StructureReport, VolumeValidationReport } from "../types/analysis";
import { clampScore } from "../utils/scoring";

export function analyzeVolumeBreakout(
  bundle: MarketDataBundle,
  structure: StructureReport,
  levels: LevelReport,
  indicators: IndicatorReport
): VolumeValidationReport {
  const price = bundle.priceContext.lastPrice ?? bundle.candles["1h"].at(-1)?.close ?? 0;
  const relativeVolume = Number(bundle.liquidity.recentVolumeRatio.toFixed(2));
  const topResistance = levels.resistanceZones[0];
  const topSupport = levels.supportZones[0];
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const breakoutUp = topResistance ? price > topResistance.high : false;
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const breakoutDown = topSupport ? price < topSupport.low : false;
  // ( derive this decision flag and why to reuse the same rule consistently in later branches )
  const hasExpansion = relativeVolume >= 1.15 || bundle.liquidity.volumeTrendDirection === "expanding";
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const obvConfirmation =
    indicators.momentum === "bullish" && hasExpansion
      ? "positive"
      : indicators.momentum === "bearish" && hasExpansion
        ? "negative"
        : "neutral";

  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const breakoutQuality =
    hasExpansion && (breakoutUp || breakoutDown)
      ? relativeVolume >= 1.35
        ? "strong"
        : "moderate"
      : relativeVolume < 0.95
        ? "weak"
        : "moderate";

  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const fakeoutRisk =
    breakoutQuality === "weak"
      ? "high"
      : structure.exhaustionRisk === "high" || indicators.divergence !== "none"
        ? "moderate"
        : "low";

  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const volumeSignal =
    breakoutQuality === "strong" || (breakoutQuality === "moderate" && fakeoutRisk === "low")
      ? "confirmed"
      : breakoutQuality === "weak"
        ? "weak"
        : "mixed";

  const score = clampScore(
    48
      + (relativeVolume - 1) * 28
      // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
      + (breakoutQuality === "strong" ? 16 : breakoutQuality === "moderate" ? 8 : -10)
      // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
      + (fakeoutRisk === "high" ? -16 : fakeoutRisk === "moderate" ? -8 : 4)
  );

  return {
    volumeSignal,
    relativeVolume,
    breakoutQuality,
    fakeoutRisk,
    obvConfirmation,
    score
  };
}
