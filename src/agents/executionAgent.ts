/**
 * File Overview: src/agents/executionAgent.ts
 * What: Contains agent-facing logic that analyzes, coordinates, or routes trading workflows.
 * Why: Keeps each analysis or execution stage modular so orchestration stays predictable.
 * How: Combines typed inputs, prompts, and tool data into normalized outputs for the next workflow step.
 */

import type { MarketDataBundle, SpecialistNote } from "../types/analysis";
import { clampScore } from "../utils/scoring";

export function analyzeExecution(bundle: MarketDataBundle): SpecialistNote {
  const liquidity = bundle.liquidity;
  const volatility = bundle.volatility;

  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const score =
    liquidity.liquidityScore
    - (liquidity.spreadBps ?? 0) * 0.25
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    - (volatility.tradability === "poor" ? 25 : volatility.tradability === "difficult" ? 12 : 0);

  return {
    score: clampScore(score),
    confidence: clampScore(bundle.dataCompleteness - 10),
    directionBias: "neutral",
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    summary:
      liquidity.liquidityScore < 40
        ? "Execution quality is weak and slippage risk is high."
        : volatility.tradability === "poor"
          ? "Volatility is too unstable for clean execution."
          : "Execution conditions are acceptable if price confirms around clean levels.",
    details: [
      `Liquidity score: ${liquidity.liquidityScore}/100.`,
      `Spread: ${liquidity.spreadBps ?? "n/a"} bps.`,
      `Slippage risk: ${liquidity.slippageRisk}.`,
      `Volatility regime: ${volatility.volatilityRegime}. ${volatility.note}`
    ]
  };
}
