import type { AnalysisMethod } from "./common";
import { clampConfidence, verdictFromFinalVerdict } from "./common";

export const trendFollowingMethod: AnalysisMethod = {
  name: "trend_following",
  evaluate({ analysis, regime }) {
    const trend = analysis.marketStructure.trend;
    const verdict = verdictFromFinalVerdict(analysis.finalVerdict);
    // ( derive this decision flag and why to reuse the same rule consistently in later branches )
    const trendAligned =
      (trend === "bullish" && verdict === "buy") ||
      (trend === "bearish" && verdict === "sell");
    const confidence = clampConfidence(
      (analysis.marketStructure.trendStrength / 100) * 0.55 +
        (analysis.scoreBreakdown.marketStructure / 100) * 0.3 +
        (regime?.confidence ?? 0.5) * 0.15,
    );

    return {
      method: "trend_following",
      // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
      verdict: trendAligned ? verdict : "hold",
      confidence,
      rationale: `Trend is ${trend} with strength ${analysis.marketStructure.trendStrength}.`,
    };
  },
};
