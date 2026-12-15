/**
 * File Overview: src/services/adaptiveTimeframe.ts
 * What: Chooses execution and monitoring timeframes from regime and friction context.
 */

import type {
  FinalVerdict,
  MarketRegime,
  Timeframe,
  TradeSuitability,
  VolatilityContext
} from "../types/analysis";

type AdaptiveTimeframeInput = {
  marketRegime: MarketRegime;
  tradeSuitability: TradeSuitability;
  liquidityScore: number;
  spreadBps: number | null;
  volatilityRegime: VolatilityContext["volatilityRegime"];
  tradability: VolatilityContext["tradability"];
  scenarioTag: string;
  convictionScore: number;
};

type AdaptiveRecommendationInput = AdaptiveTimeframeInput & {
  finalVerdict: FinalVerdict;
};

function chooseAdaptiveTimeframe(input: AdaptiveTimeframeInput): Timeframe {
  const spreadBps = input.spreadBps ?? 999;
  // ( derive this decision flag and why to reuse the same rule consistently in later branches )
  const isHighFriction =
    input.liquidityScore < 60
    || spreadBps > 18
    || input.tradability === "poor";
  // ( derive this decision flag and why to reuse the same rule consistently in later branches )
  const isMediumFriction =
    input.liquidityScore < 70
    || spreadBps > 12
    || input.tradability === "difficult";
  // ( derive this decision flag and why to reuse the same rule consistently in later branches )
  const isRangeLike = input.marketRegime === "ranging";
  // ( derive this decision flag and why to reuse the same rule consistently in later branches )
  const isExtremeVolatility = input.volatilityRegime === "extreme";

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (
    input.tradeSuitability.position.suitable
    && isHighFriction === false
    && input.marketRegime === "trending"
    && input.convictionScore >= 75
  ) {
    return "1d";
  }

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (
    input.tradeSuitability.scalp.suitable
    && isMediumFriction === false
    && input.marketRegime !== "volatile"
    && input.marketRegime !== "low-liquidity"
    && isExtremeVolatility === false
  ) {
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    return input.convictionScore >= 82 ? "15m" : "1h";
  }

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (input.tradeSuitability.swing.suitable) {
    // ( evaluate this condition and why to route the decision flow toward the correct result )
    if (isHighFriction || isRangeLike || input.marketRegime === "volatile") {
      return "4h";
    }
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    return input.convictionScore >= 76 ? "1h" : "4h";
  }

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (input.tradeSuitability.position.suitable) {
    return "1d";
  }

  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  return isHighFriction ? "4h" : "1h";
}

export function selectExecutionTimeframe(input: AdaptiveTimeframeInput): Timeframe {
  return chooseAdaptiveTimeframe(input);
}

export function selectBestTimeframeRecommendation(
  input: AdaptiveRecommendationInput
): Timeframe | "no trade" {
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (input.finalVerdict === "no trade") {
    return "no trade";
  }

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (input.finalVerdict === "watchlist only" || input.finalVerdict === "range trade only") {
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    return input.marketRegime === "trending" ? "1h" : "4h";
  }

  return chooseAdaptiveTimeframe(input);
}
