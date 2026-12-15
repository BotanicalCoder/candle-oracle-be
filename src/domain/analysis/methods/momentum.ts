import type { AnalysisMethod } from "./common";
import { clampConfidence } from "./common";

export const momentumMethod: AnalysisMethod = {
  name: "momentum",
  evaluate({ bundle, analysis, timeframe }) {
    const indicators = bundle.indicators[timeframe];
    const macdHistogram = indicators?.macdHistogram ?? 0;
    // ( derive this decision flag and why to reuse the same rule consistently in later branches )
    const momentum = indicators?.rsi != null && indicators.rsi > 55
      ? "bullish"
      : indicators?.rsi != null && indicators.rsi < 45
        ? "bearish"
        : analysis.indicatorSignals.momentum;
    const confidence = clampConfidence(
      (analysis.scoreBreakdown.momentumAlignment / 100) * 0.7 +
        Math.min(Math.abs(macdHistogram), 10) / 50,
    );

    return {
      method: "momentum",
      // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
      verdict: momentum === "bullish" ? "buy" : momentum === "bearish" ? "sell" : "hold",
      confidence,
      rationale: `Momentum is ${momentum} with MACD histogram ${macdHistogram.toFixed(4)}.`,
    };
  },
};
