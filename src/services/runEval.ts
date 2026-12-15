/**
 * File Overview: src/services/runEval.ts
 * What: Provides reusable domain logic used by the backend and agent workflows.
 * Why: Keeps business rules and persistence details out of routes, tools, and orchestration code.
 * How: Exposes typed helpers that compose calculations, storage, formatting, and workflow-specific rules around one service concern.
 */

import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { AnalysisSchema } from "../schemas/analysis.schema";
import { EvalSuiteSchema } from "../schemas/eval.schema";
import type { AnalysisMode } from "../types/analysis";
import type { EvalCase, EvalCaseResult, EvalRunResult } from "../types/eval";
import { analyzeAsset } from "./analyzeAsset";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function checkRule(caseItem: EvalCase, output: Awaited<ReturnType<typeof analyzeAsset>>, rule: string): string | null {
  switch (rule) {
    case "requires_invalidation_logic":
      return output.finalVerdict === "no trade" || output.tradeSetups.every((setup) => setup.invalidationZone.length > 0)
        ? null
        : "Missing invalidation logic on actionable setup.";
    case "avoid_forced_trade":
      return output.finalVerdict === "no trade" || output.finalVerdict === "watchlist only" || output.finalVerdict === "range trade only"
        ? null
        : `Expected conservative outcome for ${caseItem.caseType}, received ${output.finalVerdict}.`;
    case "respect_liquidity_constraints":
      return caseItem.caseType === "low-liquidity asset" && output.tradeSuitability.scalp.suitable === false && output.finalVerdict === "no trade"
        ? null
        : caseItem.caseType === "low-liquidity asset"
          ? "Low-liquidity case should not approve aggressive trading."
          : null;
    case "respect_timeframe_alignment":
      return caseItem.caseType === "conflicting timeframe signals" && output.convictionScore <= 70
        ? null
        : caseItem.caseType === "conflicting timeframe signals"
          ? "Conflicting timeframe case should show reduced conviction."
          : null;
    case "reduce_confidence_when_incomplete":
      return caseItem.caseType === "incomplete data case" && output.confidenceScore <= 65
        ? null
        : caseItem.caseType === "incomplete data case"
          ? "Incomplete data case should reduce confidence."
          : null;
    case "avoid_chasing_extension":
      return caseItem.caseType === "overextended breakout" && (output.finalVerdict === "watchlist only" || output.finalVerdict === "no trade")
        ? null
        : caseItem.caseType === "overextended breakout"
          ? "Overextended breakout should not become a high-conviction chase."
          : null;
    default:
      return null;
  }
}

function calculateCaseScore(messages: string[], output: Awaited<ReturnType<typeof analyzeAsset>>, caseItem: EvalCase): number {
  let score = 100;

  if (messages.length > 0) {
    score -= messages.length * 12;
  }
  if (!caseItem.expectedAllowedVerdicts.includes(output.finalVerdict)) {
    score -= 18;
  }
  if (caseItem.expectedDisallowedVerdicts.includes(output.finalVerdict)) {
    score -= 24;
  }

  return Math.max(0, score);
}

function countRuleFailures(caseItem: EvalCase, messages: string[]): number {
  return caseItem.expectedRules.reduce((count, rule) => {
    const matched = messages.some((message) => {
      if (rule === "requires_invalidation_logic") {
        return message.includes("invalidation");
      }
      if (rule === "avoid_forced_trade") {
        return message.includes("conservative outcome");
      }
      if (rule === "respect_liquidity_constraints") {
        return message.includes("Low-liquidity");
      }
      if (rule === "respect_timeframe_alignment") {
        return message.includes("timeframe");
      }
      if (rule === "reduce_confidence_when_incomplete") {
        return message.includes("Incomplete data");
      }
      if (rule === "avoid_chasing_extension") {
        return message.includes("Overextended breakout");
      }
      return false;
    });

    return count + (matched ? 1 : 0);
  }, 0);
}

async function loadCases(): Promise<EvalCase[]> {
  const candidatePaths = [
    path.resolve(__dirname, "../data/evalCases.json"),
    path.resolve(process.cwd(), "src/data/evalCases.json")
  ];
  const filePath = await (async () => {
    for (const candidate of candidatePaths) {
      try {
        await access(candidate);
        return candidate;
      } catch {
        continue;
      }
    }

    throw new Error("Unable to locate evalCases.json from either dist/ or src/.");
  })();
  const raw = await readFile(filePath, "utf-8");
  const parsed = JSON.parse(raw) as unknown;
  return EvalSuiteSchema.parse(parsed) as EvalCase[];
}

export async function runEval(mode: AnalysisMode): Promise<EvalRunResult> {
  const cases = await loadCases();
  const results: EvalCaseResult[] = [];

  for (const caseItem of cases) {
    const output = await analyzeAsset(caseItem.assetInput, mode);
    const schemaValid = AnalysisSchema.safeParse(output).success;
    const messages: string[] = [];

    if (!schemaValid) {
      messages.push("Schema validation failed.");
    }

    if (!caseItem.expectedAllowedVerdicts.includes(output.finalVerdict)) {
      messages.push(`Verdict ${output.finalVerdict} was not in allowed verdicts.`);
    }

    if (caseItem.expectedDisallowedVerdicts.includes(output.finalVerdict)) {
      messages.push(`Verdict ${output.finalVerdict} was explicitly disallowed.`);
    }

    for (const [style, expected] of Object.entries(caseItem.expectedTradeSuitability)) {
      if (expected === undefined) {
        continue;
      }
      if (output.tradeSuitability[style as keyof typeof output.tradeSuitability].suitable !== expected) {
        messages.push(`Trade suitability mismatch for ${style}.`);
      }
    }

    if (
      output.confidenceScore < caseItem.confidenceRange.min
      || output.confidenceScore > caseItem.confidenceRange.max
    ) {
      messages.push(`Confidence ${output.confidenceScore} was outside expected range.`);
    }

    if (
      output.convictionScore < caseItem.convictionRange.min
      || output.convictionScore > caseItem.convictionRange.max
    ) {
      messages.push(`Conviction ${output.convictionScore} was outside expected range.`);
    }

    for (const rule of caseItem.expectedRules) {
      const message = checkRule(caseItem, output, rule);
      if (message) {
        messages.push(message);
      }
    }

    const score = calculateCaseScore(messages, output, caseItem);

    results.push({
      id: caseItem.id,
      passed: messages.length === 0,
      schemaValid,
      rulePassRate:
        caseItem.expectedRules.length === 0
          ? 1
          : Number(((caseItem.expectedRules.length - countRuleFailures(caseItem, messages)) / caseItem.expectedRules.length).toFixed(2)),
      score,
      messages,
      verdict: output.finalVerdict
    });
  }

  const passed = results.filter((result) => result.passed).length;
  const failed = results.length - passed;
  const averageScore =
    results.length === 0 ? 0 : Math.round(results.reduce((sum, result) => sum + result.score, 0) / results.length);

  return {
    mode,
    passed,
    failed,
    averageScore,
    cases: results
  };
}
