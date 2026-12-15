/**
 * File Overview: src/agents/regimeAgent.ts
 * What: Chooses the market regime and the strategy family that fits it.
 * Why: Matching the regime to the setup type avoids forcing trend logic into chop.
 */

import type {
  DataQualityReport,
  IndicatorReport,
  MarketDataBundle,
  RegimeReport,
  StructureReport
} from "../types/analysis";

export function analyzeRegime(
  bundle: MarketDataBundle,
  dataQuality: DataQualityReport,
  structure: StructureReport,
  indicators: IndicatorReport
): RegimeReport {
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (bundle.liquidity.liquidityScore < 40 || dataQuality.liquidityWarning) {
    return {
      marketRegime: "low-liquidity",
      preferredStrategy: "none",
      avoid: ["breakout_chasing", "large_intraday_size"],
      summary: "Liquidity is too weak for dependable technical execution."
    };
  }

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (bundle.volatility.volatilityRegime === "extreme" || bundle.volatility.volatilityRegime === "elevated") {
    return {
      marketRegime: "volatile",
      // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
      preferredStrategy: structure.trend === "bullish" || structure.trend === "bearish" ? "pullback_continuation" : "reversal",
      avoid: ["late_breakout_entries"],
      summary: "Volatility is elevated, so selective pullbacks or reversal reactions are safer than late chases."
    };
  }

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (
    structure.trendStrength >= 68
    && structure.trend !== "sideways"
    && structure.trend !== "transitional"
    && indicators.momentum !== "neutral"
  ) {
    return {
      marketRegime: "trending",
      preferredStrategy: "pullback_continuation",
      avoid: ["countertrend_fades"],
      summary: "Trend structure is healthy enough to prioritize continuation logic."
    };
  }

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (structure.trend === "sideways" || indicators.momentum === "neutral") {
    return {
      marketRegime: "ranging",
      preferredStrategy: "range_bounce",
      avoid: ["trend_follow_chasing"],
      summary: "Conditions are rotational and better suited to range reactions than breakout assumptions."
    };
  }

  return {
    marketRegime: "unclear",
    preferredStrategy: "none",
    avoid: ["aggressive_directional_entries"],
    summary: "Signals are mixed enough that the market does not fit one clean strategy family."
  };
}
