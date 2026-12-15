/**
 * File Overview: src/services/formatMarkdown.ts
 * What: Provides reusable domain logic used by the backend and agent workflows.
 * Why: Keeps business rules and persistence details out of routes, tools, and orchestration code.
 * How: Exposes typed helpers that compose calculations, storage, formatting, and workflow-specific rules around one service concern.
 */

import type { AnalysisResult, HistoricalExpectancyStudy } from "../types/analysis";
import type { EvalRunResult } from "../types/eval";

function escapeMarkdownTableCell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\n/g, " ");
}

function timeframeLabel(timeframe: AnalysisResult["bestTimeframeRecommendation"]): string {
  if (timeframe === "15m") {
    return "15-minute";
  }
  if (timeframe === "1h") {
    return "1-hour";
  }
  if (timeframe === "4h") {
    return "4-hour";
  }
  if (timeframe === "1d") {
    return "1-day";
  }
  if (timeframe === "3d") {
    return "3-day";
  }
  if (timeframe === "1w") {
    return "1-week";
  }
  if (timeframe === "1M") {
    return "1-month";
  }
  return "execution";
}

function buildBeginnerGuide(result: AnalysisResult): string {
  if (result.finalVerdict === "no trade" || result.tradeSetups.length === 0) {
    const recheckWindow = result.bestTimeframeRecommendation === "no trade"
      ? "4h"
      : result.bestTimeframeRecommendation;
    return [
      "1. Do not enter a trade yet. This report does not show a clean edge.",
      "2. Add the listed support and resistance levels to your chart and wait for price to move into one of those areas.",
      `3. Re-run the analysis after a fresh ${recheckWindow} candle closes.`,
      "4. Only take the next trade if the verdict improves and the invalidation level is still clear."
    ].join("\n");
  }

  const setup = result.tradeSetups[0];
  const setupTimeframeLabel = timeframeLabel(setup.timeframe);

  return [
    `1. Open the ${setupTimeframeLabel} chart for ${result.tickerOrPair} and mark the entry zone, invalidation zone, and both targets from this report.`,
    `2. Do not enter immediately. Wait for the confirmation trigger: ${setup.confirmationTrigger}`,
    `3. Enter only if price is still inside or very close to the stated entry zone: ${setup.entryZone}. If price has already moved too far away, skip the trade.`,
    `4. Place your stop loss at the invalidation zone: ${setup.invalidationZone}. If that level is hit, exit instead of widening the stop.`,
    `5. Keep risk small. A beginner-friendly rule is to risk only 1% of account size on one trade.`,
    `6. Treat this as a modest-move setup. Take partial profit at target 1 (${setup.target1}) and be willing to close most or all of the rest near target 2 (${setup.target2}) instead of aiming for a big run.`,
    "7. If a candle closes strongly against your trade before target 1 is reached, stand aside or cut the trade early rather than hoping.",
    "8. Re-check the higher-timeframe direction before taking repeated trades. If the broader context flips against the setup, treat the idea as invalid."
  ].join("\n");
}

export function formatAnalysisMarkdown(result: AnalysisResult): string {
  const setups =
    result.tradeSetups.length === 0
      ? "_No actionable setup._"
      : result.tradeSetups
          .map(
            (setup, index) =>
              [
                `### Setup ${index + 1}: ${setup.setupType}`,
                `- Direction: ${setup.direction}`,
                `- Timeframe: ${setup.timeframe}`,
                `- Entry: ${setup.entryZone}`,
                `- Confirmation: ${setup.confirmationTrigger}`,
                `- Invalidation: ${setup.invalidationZone}`,
                `- Target 1: ${setup.target1}`,
                `- Target 2: ${setup.target2}`,
                `- Risk/Reward: ${setup.riskRewardEstimate}`,
                `- Quality: ${setup.setupQuality}`,
                `- Rationale: ${setup.rationale}`
              ].join("\n")
          )
          .join("\n\n");

  const sourceNotes =
    result.sourceNotes.length === 0
      ? "_No source notes._"
      : result.sourceNotes
          .map((note) => {
            const parts = [`- **${note.provider}:** ${note.detail}`];

            if (note.timestamp) {
              parts.push(`  - Timestamp: ${note.timestamp}`);
            }

            if (note.url) {
              parts.push(`  - URL: ${note.url}`);
            }

            return parts.join("\n");
          })
          .join("\n");

  return [
    `# ${result.asset} Analysis`,
    "",
    `- Pair: ${result.tickerOrPair}`,
    `- Verdict: ${result.finalVerdict}`,
    `- Best timeframe: ${result.bestTimeframeRecommendation}`,
    `- Confidence: ${result.confidenceScore}`,
    `- Conviction: ${result.convictionScore}`,
    `- OpenAI confirmation: ${result.openAIConfirmation.status}`,
    "",
    "## Summary",
    "",
    result.summary,
    "",
    "## Market Context",
    "",
    `- Regime: ${result.marketRegime}`,
    `- Data quality: ${result.dataQuality.status}`,
    `- Confluence: ${result.confluence.totalScore} (${result.confluence.bias})`,
    `- Higher timeframe: ${result.higherTimeframeView}`,
    `- Mid timeframe: ${result.midTimeframeView}`,
    `- Lower timeframe: ${result.lowerTimeframeView}`,
    "",
    "## Analysis",
    "",
    `- Structure: ${result.structureAnalysis}`,
    `- Momentum: ${result.momentumAnalysis}`,
    `- Volume: ${result.volumeAnalysis}`,
    `- Moving averages: ${result.movingAverageAnalysis}`,
    `- Volatility: ${result.volatilityAnalysis}`,
    `- Liquidity and execution: ${result.liquidityExecutionNotes}`,
    "",
    "## Workflow Checks",
    "",
    `- Data quality notes: ${result.dataQuality.notes.join(" ")}`,
    `- Preferred strategy: ${result.regimeContext.preferredStrategy}`,
    `- Volume validation: ${result.volumeValidation.volumeSignal}, breakout ${result.volumeValidation.breakoutQuality}, fakeout risk ${result.volumeValidation.fakeoutRisk}`,
    `- Risk plan: ${result.riskPlan.riskPerTrade} per trade, warning ${result.riskPlan.riskWarning}, max loss ${result.riskPlan.maxLoss ?? "n/a"}`,
    "",
    "## Key Levels",
    "",
    `- Supports: ${result.keyLevels.supports.join(", ") || "n/a"}`,
    `- Resistances: ${result.keyLevels.resistances.join(", ") || "n/a"}`,
    `- Invalidations: ${result.keyLevels.invalidationLevels.join(", ") || "n/a"}`,
    "",
    "## Trade Setups",
    "",
    setups,
    "",
    "## Beginner Trade Guide",
    "",
    buildBeginnerGuide(result),
    "",
    "## Suitability",
    "",
    `- Scalp: ${result.tradeSuitability.scalp.suitable ? "Yes" : "No"} - ${result.tradeSuitability.scalp.rationale}`,
    `- Swing: ${result.tradeSuitability.swing.suitable ? "Yes" : "No"} - ${result.tradeSuitability.swing.rationale}`,
    `- Position: ${result.tradeSuitability.position.suitable ? "Yes" : "No"} - ${result.tradeSuitability.position.rationale}`,
    "",
    "## Score Breakdown",
    "",
    `- Market structure: ${result.scoreBreakdown.marketStructure}`,
    `- Momentum alignment: ${result.scoreBreakdown.momentumAlignment}`,
    `- Volume confirmation: ${result.scoreBreakdown.volumeConfirmation}`,
    `- Multi-timeframe alignment: ${result.scoreBreakdown.multiTimeframeAlignment}`,
    `- Volatility/execution quality: ${result.scoreBreakdown.volatilityExecutionQuality}`,
    `- Risk/reward quality: ${result.scoreBreakdown.riskRewardQuality}`,
    `- Total score: ${result.scoreBreakdown.totalScore}`,
    `- Dominant direction: ${result.scoreBreakdown.dominantDirection}`,
    "",
    "## OpenAI Final Review",
    "",
    `- Provider: ${result.openAIConfirmation.provider}`,
    `- Model: ${result.openAIConfirmation.model ?? "n/a"}`,
    `- Status: ${result.openAIConfirmation.status}`,
    `- Agrees with verdict: ${result.openAIConfirmation.agreesWithVerdict == null ? "n/a" : result.openAIConfirmation.agreesWithVerdict ? "yes" : "no"}`,
    `- Agrees with setups: ${result.openAIConfirmation.agreesWithTradeSetups == null ? "n/a" : result.openAIConfirmation.agreesWithTradeSetups ? "yes" : "no"}`,
    `- Agreement score: ${result.openAIConfirmation.agreementScore ?? "n/a"}`,
    `- Summary: ${result.openAIConfirmation.summary}`,
    `- Cautions: ${result.openAIConfirmation.cautions.join("; ") || "none"}`,
    "",
    "## Notes",
    "",
    `- Trader note: ${result.traderNote}`,
    `- Disclaimer: ${result.disclaimer}`,
    "",
    "## Sources",
    "",
    sourceNotes
  ].join("\n");
}

export function formatEvalMarkdown(result: EvalRunResult): string {
  const rows = result.cases.map((testCase) =>
    `| ${escapeMarkdownTableCell(testCase.id)} | ${testCase.passed ? "pass" : "fail"} | ${testCase.schemaValid ? "yes" : "no"} | ${testCase.verdict} | ${testCase.score} | ${Math.round(testCase.rulePassRate * 100)}% | ${escapeMarkdownTableCell(testCase.messages.join("; ") || "none")} |`
  );

  return [
    `# Eval Results (${result.mode})`,
    "",
    `- Passed: ${result.passed}`,
    `- Failed: ${result.failed}`,
    `- Average score: ${result.averageScore}`,
    "",
    "## Cases",
    "",
    "| Case | Status | Schema valid | Verdict | Score | Rule pass rate | Messages |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...rows
  ].join("\n");
}

export function formatExpectancyMarkdown(result: HistoricalExpectancyStudy): string {
  const tradeRows =
    result.trades.length === 0
      ? ["| No historical trades generated. | | | | | | | | | | |"]
      : result.trades.slice(-25).map((trade) =>
          `| ${trade.signalTimestamp} | ${trade.timeframe} | ${trade.direction} | ${trade.verdict} | ${trade.entry} | ${trade.stop} | ${trade.target1} | ${trade.target2} | ${trade.realizedR}R | ${trade.outcome} | ${trade.barsHeld} |`
        );

  return [
    `# Historical Expectancy Study (${result.mode})`,
    "",
    `- Asset: ${result.asset}`,
    `- Pair: ${result.tickerOrPair}`,
    `- Historical samples reviewed: ${result.sampleSize}`,
    `- Trades generated: ${result.tradeCount}`,
    `- Win rate: ${Math.round(result.winRate * 100)}%`,
    `- Loss rate: ${Math.round(result.lossRate * 100)}%`,
    `- Partial rate: ${Math.round(result.partialRate * 100)}%`,
    `- Open rate: ${Math.round(result.openRate * 100)}%`,
    `- Average realized R: ${result.averageRealizedR}`,
    `- Expectancy R/trade: ${result.expectancyR}`,
    `- Profit factor: ${result.profitFactor}`,
    `- Max drawdown: ${result.maxDrawdownR}R`,
    `- Skipped signals: ${result.skippedSignals}`,
    "",
    "## Notes",
    "",
    ...result.notes.map((note) => `- ${note}`),
    "",
    "## Recent Trades",
    "",
    "| Signal time | TF | Dir | Verdict | Entry | Stop | T1 | T2 | Realized | Outcome | Bars held |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...tradeRows
  ].join("\n");
}
