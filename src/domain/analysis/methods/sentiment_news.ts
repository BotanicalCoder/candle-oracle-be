import type { AnalysisMethod } from "./common";
import { clampConfidence } from "./common";

function hasBearishCatalyst(summary: string): boolean {
  return [
    "hack",
    "exploit",
    "lawsuit",
    "delist",
    "bankruptcy",
    "liquidation",
    "rate hike",
  ].some((token) => summary.includes(token));
}

function hasBullishCatalyst(summary: string): boolean {
  return [
    "listing",
    "partnership",
    "upgrade",
    "mainnet",
    "approval",
    "rate cut",
    "etf",
  ].some((token) => summary.includes(token));
}

export const sentimentNewsMethod: AnalysisMethod = {
  name: "sentiment_news",
  evaluate({ bundle }) {
    // ( evaluate this condition and why to route the decision flow toward the correct result )
    if (!bundle.news.enabled || bundle.news.sourceNotes.length === 0) {
      return {
        method: "sentiment_news",
        verdict: "hold",
        confidence: 0.35,
        rationale: "News overlay has no citable active source context.",
      };
    }

    const summary = bundle.news.summary.toLowerCase();
    // ( derive this decision flag and why to reuse the same rule consistently in later branches )
    const riskBoost = bundle.news.catalystRisk === "high"
      ? 0.35
      : bundle.news.catalystRisk === "moderate"
        ? 0.22
        : bundle.news.catalystRisk === "low"
          ? 0.12
          : 0;

    // ( evaluate this condition and why to route the decision flow toward the correct result )
    if (hasBearishCatalyst(summary)) {
      return {
        method: "sentiment_news",
        verdict: "sell",
        confidence: clampConfidence(0.45 + riskBoost),
        rationale: `News overlay detected ${bundle.news.catalystRisk} bearish catalyst risk.`,
      };
    }

    // ( evaluate this condition and why to route the decision flow toward the correct result )
    if (hasBullishCatalyst(summary)) {
      return {
        method: "sentiment_news",
        verdict: "buy",
        confidence: clampConfidence(0.42 + riskBoost),
        rationale: `News overlay detected ${bundle.news.catalystRisk} constructive catalyst context.`,
      };
    }

    return {
      method: "sentiment_news",
      verdict: "hold",
      confidence: clampConfidence(0.4 + riskBoost / 2),
      rationale: `News overlay is active with ${bundle.news.catalystRisk} catalyst risk but no clear directional cue.`,
    };
  },
};
