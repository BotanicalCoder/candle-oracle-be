/**
 * File Overview: src/agents/tradingGatewayAgent.ts
 * What: Contains agent-facing logic that analyzes, coordinates, or routes trading workflows.
 * Why: Keeps each analysis or execution stage modular so orchestration stays predictable.
 * How: Combines typed inputs, prompts, and tool data into normalized outputs for the next workflow step.
 */

import type {
  AnalysisMode,
  AnalysisResult,
  AnalysisRuntimeOptions,
  AnalysisSizingContext,
  AnalysisWithTrace
} from "../types/analysis";
import type { ScanCandidate, ScanStrategy } from "../types/trade";
import { runMarketScannerAgent, type MarketScannerAgentResult } from "./marketScannerAgent";
import { analyzeAsset, analyzeAssetDetailed } from "../services/analyzeAsset";

/**
 * Backend-facing gateway that keeps API handlers interacting with a single agent
 * boundary for scan/analyze flows.
 */

/**
 * Runs the market scanner through the agent boundary.
 *
 * @param input - Scan strategy plus optional result limit.
 * @returns Normalized scan result from the scanner agent.
 */
export async function scanMarketWithAgent(input: {
  strategy: ScanStrategy;
  limit?: number;
}): Promise<MarketScannerAgentResult> {
  return runMarketScannerAgent(input);
}

/**
 * Convenience helper for the common case where the caller only needs one candidate.
 *
 * @param strategy - Scan strategy used to choose candidate pairs.
 * @returns The best current scan candidate or `null` when none were found.
 */
export async function pickScanCandidateWithAgent(strategy: ScanStrategy): Promise<ScanCandidate | null> {
  const result = await runMarketScannerAgent({ strategy, limit: 1 });
  return result.candidates[0] ?? null;
}

/**
 * Runs the full analysis pipeline for one pair through the agent boundary.
 *
 * @param pair - Asset pair to analyze, for example `BTCUSDT`.
 * @param mode - Legacy metadata retained for API and history compatibility; analysis uses the specialist path.
 * @param sizingContext - Optional notional context used by risk/suitability logic.
 * @returns The final structured analysis result.
 */
export async function analyzePairWithAgent(
  pair: string,
  mode: AnalysisMode,
  sizingContext: AnalysisSizingContext = {},
  runtimeOptions: AnalysisRuntimeOptions = {}
): Promise<AnalysisResult> {
  return analyzeAsset(pair, mode, sizingContext, runtimeOptions);
}

export async function analyzePairWithAgentDetailed(
  pair: string,
  mode: AnalysisMode,
  sizingContext: AnalysisSizingContext = {},
  runtimeOptions: AnalysisRuntimeOptions = {}
): Promise<AnalysisWithTrace> {
  return analyzeAssetDetailed(pair, mode, sizingContext, runtimeOptions);
}
