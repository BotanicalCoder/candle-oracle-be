/**
 * File Overview: src/utils/scoring.ts
 * What: Provides small utility helpers that support validation, scoring, and logging.
 * Why: Avoids repeating low-level plumbing across the codebase.
 * How: Packages focused shared helpers for cross-cutting concerns used by higher-level modules.
 */

import type { Direction, FinalVerdict, SetupScoreBreakdown, Timeframe, TradeSuitability, VerdictConfig } from "../types/analysis";

const WEIGHTS = {
  marketStructure: 0.25,
  momentumAlignment: 0.2,
  volumeConfirmation: 0.15,
  multiTimeframeAlignment: 0.15,
  volatilityExecutionQuality: 0.15,
  riskRewardQuality: 0.1
} as const;

export const DEFAULT_VERDICT_CONFIG = {
  strongSetupMinScore: 85,
  moderateSetupMinScore: 70,
  watchlistMinScore: 55,
  rangeTradeMinConfluenceScore: 55,
  minLiquidityScore: 35
} as const satisfies Required<VerdictConfig>;

export type ResolvedVerdictConfig = Required<VerdictConfig>;

export function clampScore(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function computeWeightedSetupScore(
  input: Omit<SetupScoreBreakdown, "totalScore" | "dominantDirection"> & { dominantDirection: Direction }
): SetupScoreBreakdown {
  const totalScore = clampScore(
    input.marketStructure * WEIGHTS.marketStructure
      + input.momentumAlignment * WEIGHTS.momentumAlignment
      + input.volumeConfirmation * WEIGHTS.volumeConfirmation
      + input.multiTimeframeAlignment * WEIGHTS.multiTimeframeAlignment
      + input.volatilityExecutionQuality * WEIGHTS.volatilityExecutionQuality
      + input.riskRewardQuality * WEIGHTS.riskRewardQuality
  );

  return {
    ...input,
    totalScore
  };
}

export function computeConfidence(values: number[]): number {
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (values.length === 0) {
    return 0;
  }

  const average = values.reduce((sum, value) => sum + value, 0) / values.length;
  return clampScore(average);
}

export function resolveVerdictConfig(input: VerdictConfig | undefined): ResolvedVerdictConfig {
  return {
    ...DEFAULT_VERDICT_CONFIG,
    ...input
  };
}

export function mapScoreToVerdict(
  score: number,
  direction: Direction,
  verdictConfigInput?: VerdictConfig
): FinalVerdict {
  const verdictConfig = resolveVerdictConfig(verdictConfigInput);

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (score >= verdictConfig.strongSetupMinScore) {
    // ( evaluate this condition and why to route the decision flow toward the correct result )
    if (direction === "long") {
      return "strong long setup";
    }
    // ( evaluate this condition and why to route the decision flow toward the correct result )
    if (direction === "short") {
      return "strong short setup";
    }
    return "watchlist only";
  }

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (score >= verdictConfig.moderateSetupMinScore) {
    // ( evaluate this condition and why to route the decision flow toward the correct result )
    if (direction === "long") {
      return "moderate long setup";
    }
    // ( evaluate this condition and why to route the decision flow toward the correct result )
    if (direction === "short") {
      return "moderate short setup";
    }
    return "watchlist only";
  }

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (score >= verdictConfig.watchlistMinScore) {
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    return direction === "neutral" ? "range trade only" : "watchlist only";
  }

  return "no trade";
}

export function determineBestTimeframe(
  verdict: FinalVerdict,
  tradeSuitability: TradeSuitability
): Timeframe | "no trade" {
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (verdict === "no trade") {
    return "no trade";
  }
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (tradeSuitability.position.suitable) {
    return "1d";
  }
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (tradeSuitability.scalp.suitable) {
    return "1h";
  }
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (tradeSuitability.swing.suitable) {
    return "4h";
  }
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (verdict === "watchlist only" || verdict === "range trade only") {
    return "1h";
  }
  return "no trade";
}
