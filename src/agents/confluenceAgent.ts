/**
 * File Overview: src/agents/confluenceAgent.ts
 * What: Combines structure, levels, indicators, patterns, and volume into one decision layer.
 * Why: The final trade bias should come from aligned evidence, not one loud signal.
 */

import type {
  Bias,
  ConfluenceReport,
  DataQualityReport,
  IndicatorReport,
  LevelReport,
  MarketDataBundle,
  PatternSignal,
  RegimeReport,
  StructureReport,
  VolumeValidationReport
} from "../types/analysis";
import { clampScore } from "../utils/scoring";

type DirectionalConfluence = {
  bias: Bias;
  longScore: number;
  shortScore: number;
  longLevelScore: number;
  shortLevelScore: number;
  longPatternScore: number;
  shortPatternScore: number;
};

function midpoint(low: number, high: number): number {
  return (low + high) / 2;
}

function directionalLevelScore(
  price: number,
  zones: LevelReport["supportZones"] | LevelReport["resistanceZones"]
): number {
  const nearestZone = zones
    .map((zone) => ({
      zone,
      // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
      distancePct: price > 0 ? Math.abs(midpoint(zone.low, zone.high) - price) / price * 100 : Number.POSITIVE_INFINITY
    }))
    .sort((left, right) => left.distancePct - right.distancePct)[0];

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (!nearestZone) {
    return 42;
  }

  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const proximityBonus =
    nearestZone.distancePct <= 0.45
      ? 12
      : nearestZone.distancePct <= 0.9
        ? 6
        : nearestZone.distancePct <= 1.8
          ? 2
          : 0;
  const distancePenalty = Math.min(26, Math.round(nearestZone.distancePct * 12));
  return clampScore(nearestZone.zone.score + proximityBonus - distancePenalty);
}

function directionalPatternScore(direction: "long" | "short", patterns: PatternSignal[]): number {
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (patterns.length === 0) {
    return 35;
  }

  const score = patterns.reduce((best, pattern) => {
    const name = pattern.name.toLowerCase();
    // ( derive this decision flag and why to reuse the same rule consistently in later branches )
    const bullishName =
      name.includes("bull")
      || name.includes("reclaim")
      || name.includes("support_reversal");
    // ( derive this decision flag and why to reuse the same rule consistently in later branches )
    const bearishName =
      name.includes("bear")
      || name.includes("rejection")
      || name.includes("resistance_reversal");

    // ( evaluate this condition and why to route the decision flow toward the correct result )
    if (direction === "long") {
      // ( evaluate this condition and why to route the decision flow toward the correct result )
      if (pattern.locationQuality === "near_support") {
        return Math.max(best, pattern.confidence + 8);
      }
      // ( evaluate this condition and why to route the decision flow toward the correct result )
      if (bullishName) {
        return Math.max(best, pattern.confidence + 5);
      }
      // ( evaluate this condition and why to route the decision flow toward the correct result )
      if (pattern.locationQuality === "breakout_area" && bullishName) {
        return Math.max(best, pattern.confidence + 3);
      }
      return best;
    }

    // ( evaluate this condition and why to route the decision flow toward the correct result )
    if (pattern.locationQuality === "near_resistance") {
      return Math.max(best, pattern.confidence + 8);
    }
    // ( evaluate this condition and why to route the decision flow toward the correct result )
    if (bearishName) {
      return Math.max(best, pattern.confidence + 5);
    }
    // ( evaluate this condition and why to route the decision flow toward the correct result )
    if (pattern.locationQuality === "breakout_area" && bearishName) {
      return Math.max(best, pattern.confidence + 3);
    }
    return best;
  }, 35);

  return clampScore(score);
}

function scoreDirection(
  direction: "long" | "short",
  structure: StructureReport,
  indicators: IndicatorReport,
  regime: RegimeReport,
  volumeValidation: VolumeValidationReport,
  levelScore: number,
  patternScore: number
): number {
  // ( derive this decision flag and why to reuse the same rule consistently in later branches )
  const favorsLong = direction === "long";
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const trendBoost =
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    structure.trend === (favorsLong ? "bullish" : "bearish")
      ? 16
      : structure.trend === "transitional"
        ? 6
        : structure.trend === "sideways"
          ? 4
          : -8;
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const emaBoost =
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    structure.emaAlignment === (favorsLong ? "bullish" : "bearish")
      ? 8
      : structure.emaAlignment === "mixed"
        ? 2
        : -5;
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const momentumBoost =
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    indicators.momentum === (favorsLong ? "bullish" : "bearish")
      ? 16
      : indicators.momentum === "neutral"
        ? 4
        : -10;
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const macdBoost =
    (favorsLong && (indicators.macdSignal === "bullish" || indicators.macdSignal === "bullish_cross"))
    || (!favorsLong && (indicators.macdSignal === "bearish" || indicators.macdSignal === "bearish_cross"))
      ? 7
      : indicators.macdSignal === "flat"
        ? 1
        : -4;
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const divergenceBoost =
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    indicators.divergence === (favorsLong ? "bullish" : "bearish")
      ? 8
      : indicators.divergence === "none"
        ? 0
        : -6;
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const obvBoost =
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    volumeValidation.obvConfirmation === (favorsLong ? "positive" : "negative")
      ? 7
      : volumeValidation.obvConfirmation === "neutral"
        ? 1
        : -5;
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const strategyBoost =
    regime.preferredStrategy === "range_bounce"
      ? levelScore >= 62
        ? 6
        : 2
      : regime.preferredStrategy === "reversal"
        ? patternScore >= 68
          ? 7
          : 3
        : 0;
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const exhaustionAdjustment =
    structure.exhaustionRisk === "high"
      ? structure.trend === "bearish"
        // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
        ? favorsLong ? 10 : -6
        : structure.trend === "bullish"
          // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
          ? favorsLong ? -6 : 10
          : 2
      : structure.exhaustionRisk === "moderate"
        ? structure.trend === "bearish"
          // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
          ? favorsLong ? 4 : -2
          : structure.trend === "bullish"
            // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
            ? favorsLong ? -2 : 4
            : 1
        : 0;

  return clampScore(
    32
      + trendBoost
      + emaBoost
      + momentumBoost
      + macdBoost
      + divergenceBoost
      + obvBoost
      + strategyBoost
      + exhaustionAdjustment
      + (levelScore - 50) * 0.32
      + (patternScore - 40) * 0.18
  );
}

function inferBias(
  price: number,
  structure: StructureReport,
  levels: LevelReport,
  indicators: IndicatorReport,
  patterns: PatternSignal[],
  volumeValidation: VolumeValidationReport,
  regime: RegimeReport
): DirectionalConfluence {
  const longLevelScore = directionalLevelScore(price, levels.supportZones);
  const shortLevelScore = directionalLevelScore(price, levels.resistanceZones);
  const longPatternScore = directionalPatternScore("long", patterns);
  const shortPatternScore = directionalPatternScore("short", patterns);
  const longScore = scoreDirection(
    "long",
    structure,
    indicators,
    regime,
    volumeValidation,
    longLevelScore,
    longPatternScore
  );
  const shortScore = scoreDirection(
    "short",
    structure,
    indicators,
    regime,
    volumeValidation,
    shortLevelScore,
    shortPatternScore
  );
  const directionalEdge = Math.abs(longScore - shortScore);
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const bias =
    directionalEdge < 8
      ? "neutral"
      : longScore > shortScore
        ? "bullish"
        : "bearish";

  return {
    bias,
    longScore,
    shortScore,
    longLevelScore,
    shortLevelScore,
    longPatternScore,
    shortPatternScore
  };
}

export function analyzeConfluence(
  bundle: MarketDataBundle,
  dataQuality: DataQualityReport,
  structure: StructureReport,
  levels: LevelReport,
  indicators: IndicatorReport,
  patterns: PatternSignal[],
  volumeValidation: VolumeValidationReport,
  regime: RegimeReport
): ConfluenceReport {
  const price = bundle.priceContext.lastPrice ?? bundle.candles["1h"].at(-1)?.close ?? 0;
  const directionalView = inferBias(price, structure, levels, indicators, patterns, volumeValidation, regime);
  const bias = directionalView.bias;
  const trendScore = structure.trendStrength;
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const levelScore =
    bias === "bullish"
      ? directionalView.longLevelScore
      : bias === "bearish"
        ? directionalView.shortLevelScore
        : clampScore((directionalView.longLevelScore + directionalView.shortLevelScore) / 2);
  const momentumScore = indicators.indicatorScore;
  const volumeScore = volumeValidation.score;
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const patternScore =
    bias === "bullish"
      ? directionalView.longPatternScore
      : bias === "bearish"
        ? directionalView.shortPatternScore
        : clampScore((directionalView.longPatternScore + directionalView.shortPatternScore) / 2);
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const directionalScore =
    bias === "bullish"
      ? directionalView.longScore
      : bias === "bearish"
        ? directionalView.shortScore
        : Math.max(directionalView.longScore, directionalView.shortScore);
  const directionalEdge = Math.abs(directionalView.longScore - directionalView.shortScore);

  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const riskPenalty =
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    (dataQuality.status === "poor" ? 20 : dataQuality.status === "degraded" ? 8 : 0)
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    + (regime.marketRegime === "low-liquidity" ? 18 : 0)
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    + (volumeValidation.fakeoutRisk === "high" ? 8 : 0)
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    + (structure.exhaustionRisk === "high" ? 6 : 0)
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    + (regime.marketRegime === "unclear" ? 6 : 0);

  const totalScore = clampScore(
    trendScore * 0.25
      + levelScore * 0.22
      + momentumScore * 0.16
      + volumeScore * 0.17
      + patternScore * 0.12
      + directionalScore * 0.08
      - riskPenalty
  );

  // ( derive this decision flag and why to reuse the same rule consistently in later branches )
  const shouldTrade =
    totalScore >= 68
    && bias !== "neutral"
    && directionalScore >= 62
    && directionalEdge >= 8
    && dataQuality.status !== "poor"
    && regime.marketRegime !== "low-liquidity"
    && volumeValidation.volumeSignal !== "weak";

  return {
    trendScore,
    levelScore,
    momentumScore,
    volumeScore,
    patternScore,
    riskPenalty,
    totalScore,
    bias,
    shouldTrade,
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    summary:
      shouldTrade
        // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
        ? `${bias === "bullish" ? "Bullish" : "Bearish"} confluence is strong enough to allow setup generation.`
        : "Confluence is too mixed or too fragile to justify an actionable trade."
  };
}
