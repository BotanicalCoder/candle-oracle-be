/**
 * File Overview: src/services/formatReport.ts
 * What: Provides reusable domain logic used by the backend and agent workflows.
 * Why: Keeps business rules and persistence details out of routes, tools, and orchestration code.
 * How: Exposes typed helpers that compose calculations, storage, formatting, and workflow-specific rules around one service concern.
 */

import type { AnalysisResult } from "../types/analysis";

export function formatReport(result: AnalysisResult): string {
  // Keep the rendered section stable whether or not the analyzer produced setups.
  const setups =
    result.tradeSetups.length === 0
      ? "No actionable setup.\n"
      : result.tradeSetups
          .map(
            (setup) =>
              `- ${setup.setupType} (${setup.direction}, ${setup.timeframe}) | entry ${setup.entryZone} | invalidation ${setup.invalidationZone} | T1 ${setup.target1} | T2 ${setup.target2} | RR ${setup.riskRewardEstimate}`
          )
          .join("\n");

  // Build the report as line fragments so formatting stays easy to scan and extend.
  return [
    `${result.asset} (${result.tickerOrPair})`,
    `Verdict: ${result.finalVerdict}`,
    `Best timeframe: ${result.bestTimeframeRecommendation}`,
    `Confidence: ${result.confidenceScore} | Conviction: ${result.convictionScore}`,
    `OpenAI confirmation: ${result.openAIConfirmation.status} | ${result.openAIConfirmation.summary}`,
    "",
    `Summary: ${result.summary}`,
    `Regime: ${result.marketRegime}`,
    `Data quality: ${result.dataQuality.status}`,
    `Confluence: ${result.confluence.totalScore} (${result.confluence.bias})`,
    `HTF: ${result.higherTimeframeView}`,
    `MTF: ${result.midTimeframeView}`,
    `LTF: ${result.lowerTimeframeView}`,
    "",
    `Structure: ${result.structureAnalysis}`,
    `Momentum: ${result.momentumAnalysis}`,
    `Volume: ${result.volumeAnalysis}`,
    `MAs: ${result.movingAverageAnalysis}`,
    `Volatility: ${result.volatilityAnalysis}`,
    `Liquidity: ${result.liquidityExecutionNotes}`,
    "",
    `Supports: ${result.keyLevels.supports.join(", ") || "n/a"}`,
    `Resistances: ${result.keyLevels.resistances.join(", ") || "n/a"}`,
    `Invalidation: ${result.keyLevels.invalidationLevels.join(", ") || "n/a"}`,
    "",
    "Trade setups:",
    setups,
    "",
    `Risk plan: ${result.riskPlan.riskPerTrade} per trade | warning ${result.riskPlan.riskWarning} | max loss ${result.riskPlan.maxLoss ?? "n/a"}`,
    "",
    `Trader note: ${result.traderNote}`,
    `OpenAI cautions: ${result.openAIConfirmation.cautions.join("; ") || "none"}`,
    `Disclaimer: ${result.disclaimer}`
  ].join("\n");
}
