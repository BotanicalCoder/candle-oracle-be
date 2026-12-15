import type { AnalysisMethod } from "./common";
import { clampConfidence } from "./common";

export const volumeOrderflowMethod: AnalysisMethod = {
  name: "volume_orderflow",
  evaluate({ analysis }) {
    const volume = analysis.volumeValidation;
    const liquidityScore = analysis.scoreBreakdown.volumeConfirmation;
    const confidence = clampConfidence(
      (volume.score / 100) * 0.6 +
        (liquidityScore / 100) * 0.25 +
        // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
        (volume.relativeVolume >= 1 ? 0.15 : 0),
    );

    // ( evaluate this condition and why to route the decision flow toward the correct result )
    if (volume.volumeSignal === "confirmed" && analysis.confluence.bias === "bullish") {
      return {
        method: "volume_orderflow",
        verdict: "buy",
        confidence,
        rationale: `Volume is confirmed with ${volume.relativeVolume}x relative participation.`,
      };
    }

    // ( evaluate this condition and why to route the decision flow toward the correct result )
    if (volume.volumeSignal === "confirmed" && analysis.confluence.bias === "bearish") {
      return {
        method: "volume_orderflow",
        verdict: "sell",
        confidence,
        rationale: `Volume is confirmed with ${volume.relativeVolume}x relative participation.`,
      };
    }

    return {
      method: "volume_orderflow",
      verdict: "hold",
      confidence,
      rationale: `Volume signal is ${volume.volumeSignal}; breakout quality is ${volume.breakoutQuality}.`,
    };
  },
};
