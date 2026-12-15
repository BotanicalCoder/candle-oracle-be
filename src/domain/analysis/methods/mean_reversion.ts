import type { AnalysisMethod } from "./common";
import { clampConfidence } from "./common";

export const meanReversionMethod: AnalysisMethod = {
  name: "mean_reversion",
  evaluate({ bundle, analysis, timeframe }) {
    const indicators = bundle.indicators[timeframe];
    const rsi = indicators?.rsi ?? analysis.indicatorSignals.rsi;
    const nearestLevel = analysis.levelAnalysis.nearestKeyLevel;
    const lastPrice = bundle.priceContext.lastPrice ?? 0;
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    const nearLevel =
      nearestLevel != null && lastPrice > 0
        ? Math.abs(lastPrice - nearestLevel) / lastPrice < 0.025
        : false;

    // ( evaluate this condition and why to route the decision flow toward the correct result )
    if (rsi != null && rsi <= 35) {
      return {
        method: "mean_reversion",
        verdict: "buy",
        // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
        confidence: clampConfidence((35 - rsi) / 35 + (nearLevel ? 0.2 : 0)),
        rationale: `RSI is ${rsi.toFixed(1)}, favoring a possible support reaction.`,
      };
    }

    // ( evaluate this condition and why to route the decision flow toward the correct result )
    if (rsi != null && rsi >= 65) {
      return {
        method: "mean_reversion",
        verdict: "sell",
        // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
        confidence: clampConfidence((rsi - 65) / 35 + (nearLevel ? 0.2 : 0)),
        rationale: `RSI is ${rsi.toFixed(1)}, favoring a possible resistance reaction.`,
      };
    }

    return {
      method: "mean_reversion",
      verdict: "hold",
      // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
      confidence: clampConfidence(0.45 + (nearLevel ? 0.1 : 0)),
      rationale: "Mean-reversion trigger is not stretched enough.",
    };
  },
};
