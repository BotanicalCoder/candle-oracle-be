/**
 * File Overview: src/agents/coordinator.ts
 * What: Contains agent-facing logic that analyzes, coordinates, or routes trading workflows.
 * Why: Keeps each analysis or execution stage modular so orchestration stays predictable.
 * How: Combines typed inputs, prompts, and tool data into normalized outputs for the next workflow step.
 */

import OpenAI from "openai";
import { z } from "zod";

import { hasOpenAIConfig, resolveOpenAIRuntimeConfig } from "../config";
import { SYSTEM_PROMPT } from "../prompts/systemPrompt";
import { buildUserPrompt } from "../prompts/userPrompt";
import type {
  AnalysisMode,
  OpenAIConfirmation,
  AnalysisResult,
  AnalysisTrace,
  AnalysisWithTrace,
  AnalysisRuntimeOptions,
  AnalysisSizingContext,
  MarketDataBundle,
  SetupScoreBreakdown
} from "../types/analysis";
import {
  extractResponseFailureReason,
  extractStructuredOutput,
  isMaxOutputTokensIncomplete,
  logOpenAIResponseDiagnostic
} from "./openAIResponses";

function combineSummary(parts: string[]): string {
  return parts.join(" ");
}

type OpenAIReviewResponse = {
  review: {
    status: "confirmed" | "caution" | "not_confirmed";
    agreesWithVerdict: boolean;
    agreesWithTradeSetups: boolean;
    agreementScore: number;
    verdictEvidenceIsExplicit: boolean;
    setupEvidenceIsExplicit: boolean;
    hallucinationFree: true;
    assumptionFree: true;
    unsupportedClaims: string[];
    unsupportedAssumptions: string[];
    cautionFlags: Array<
      | "data_incomplete"
      | "mixed_timeframes"
      | "weak_risk_reward"
      | "unclear_invalidation"
      | "low_liquidity"
      | "high_volatility"
      | "weak_volume_confirmation"
      | "news_catalyst_risk"
      | "extended_price_action"
      | "mixed_signals"
    >;
  };
};

const ReviewSchema = z.object({
  status: z.enum(["confirmed", "caution", "not_confirmed"]),
  agreesWithVerdict: z.boolean(),
  agreesWithTradeSetups: z.boolean(),
  agreementScore: z.number().min(0).max(1),
  verdictEvidenceIsExplicit: z.boolean(),
  setupEvidenceIsExplicit: z.boolean(),
  hallucinationFree: z.literal(true),
  assumptionFree: z.literal(true),
  unsupportedClaims: z.array(z.string()),
  unsupportedAssumptions: z.array(z.string()),
  cautionFlags: z.array(z.enum([
    "data_incomplete",
    "mixed_timeframes",
    "weak_risk_reward",
    "unclear_invalidation",
    "low_liquidity",
    "high_volatility",
    "weak_volume_confirmation",
    "news_catalyst_risk",
    "extended_price_action",
    "mixed_signals"
  ]))
});

const OpenAIReviewResponseSchema = z.object({
  review: ReviewSchema
});

const ReviewJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    status: { type: "string", enum: ["confirmed", "caution", "not_confirmed"] },
    agreesWithVerdict: { type: "boolean" },
    agreesWithTradeSetups: { type: "boolean" },
    agreementScore: { type: "number", minimum: 0, maximum: 1 },
    verdictEvidenceIsExplicit: { type: "boolean" },
    setupEvidenceIsExplicit: { type: "boolean" },
    hallucinationFree: { type: "boolean", enum: [true] },
    assumptionFree: { type: "boolean", enum: [true] },
    unsupportedClaims: {
      type: "array",
      items: { type: "string" }
    },
    unsupportedAssumptions: {
      type: "array",
      items: { type: "string" }
    },
    cautionFlags: {
      type: "array",
      items: {
        type: "string",
        enum: [
          "data_incomplete",
          "mixed_timeframes",
          "weak_risk_reward",
          "unclear_invalidation",
          "low_liquidity",
          "high_volatility",
          "weak_volume_confirmation",
          "news_catalyst_risk",
          "extended_price_action",
          "mixed_signals"
        ]
      }
    }
  },
  required: [
    "status",
    "agreesWithVerdict",
    "agreesWithTradeSetups",
    "agreementScore",
    "verdictEvidenceIsExplicit",
    "setupEvidenceIsExplicit",
    "hallucinationFree",
    "assumptionFree",
    "unsupportedClaims",
    "unsupportedAssumptions",
    "cautionFlags"
  ]
} as const;

const OpenAIReviewJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    review: ReviewJsonSchema
  },
  required: ["review"]
} as const;

type ReviewPromptMode = "full" | "compact" | "minimal";

const INITIAL_OPENAI_REVIEW_MAX_OUTPUT_TOKENS = 1200;
const RETRY_OPENAI_REVIEW_MAX_OUTPUT_TOKENS = 2200;
const FINAL_OPENAI_REVIEW_MAX_OUTPUT_TOKENS = 3200;
function buildDefaultConfirmation(): OpenAIConfirmation {
  return {
    provider: "local",
    model: null,
    status: "not_run",
    agreesWithVerdict: null,
    agreesWithTradeSetups: null,
    agreementScore: null,
    summary: "OpenAI confirmation did not run, so the deterministic local-agent analysis is returned as-is.",
    cautions: []
  };
}

function buildOpenAIFailureConfirmation(model: string, reason: string): OpenAIConfirmation {
  return {
    provider: "openai",
    model,
    status: "not_run",
    agreesWithVerdict: null,
    agreesWithTradeSetups: null,
    agreementScore: null,
    summary: `OpenAI final review was attempted but did not complete successfully: ${reason}`,
    cautions: []
  };
}

function extractParsedOpenAIReview(response: unknown): OpenAIReviewResponse | null {
  return extractStructuredOutput(response, OpenAIReviewResponseSchema);
}

function buildRewritePrompt(
  bundle: MarketDataBundle,
  deterministicResult: AnalysisResult,
  sizingContext: AnalysisSizingContext,
  mode: ReviewPromptMode = "full"
): string {
  const immutableFacts = {
    asset: deterministicResult.asset,
    tickerOrPair: deterministicResult.tickerOrPair,
    marketRegime: deterministicResult.marketRegime,
    finalVerdict: deterministicResult.finalVerdict,
    confidenceScore: deterministicResult.confidenceScore,
    convictionScore: deterministicResult.convictionScore,
    bestTimeframeRecommendation: deterministicResult.bestTimeframeRecommendation,
    keyLevels: deterministicResult.keyLevels,
    scoreBreakdown: deterministicResult.scoreBreakdown,
    tradeSetups: deterministicResult.tradeSetups,
    tradeSuitability: deterministicResult.tradeSuitability
  };

  const requestContext = buildUserPrompt({
    assetInput: bundle.assetInput,
    marketType: bundle.marketType,
    tickerOrPair: bundle.tickerOrPair,
    timeframes: ["15m", "1h", "4h", "1d", "3d", "1w", "1M"],
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    ...(typeof sizingContext.notionalUsd === "number" ? { notionalUsd: sizingContext.notionalUsd } : {}),
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    ...(typeof sizingContext.riskPct === "number" ? { riskPct: sizingContext.riskPct } : {}),
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    ...(typeof sizingContext.maxDailyLossUsd === "number" ? { maxDailyLossUsd: sizingContext.maxDailyLossUsd } : {})
  });

  const sharedInstructions = [
    "Review the local-agent analysis and confirm whether the final verdict and proposed setups are consistent with the provided evidence.",
    "Be a skeptical verifier, not a supportive reviewer. Your job is to disprove the analysis unless the evidence explicitly supports it.",
    "Return only structured review fields. Do not produce narrative prose.",
    "Do not add facts, numbers, levels, or claims beyond the immutable data below.",
    "Treat missing evidence as failure. Do not infer, interpolate, generalize, or rely on market common sense.",
    "If a claim is not explicitly grounded in the provided deterministic fields, record it in unsupportedClaims or unsupportedAssumptions and do not confirm it.",
    "hallucinationFree must always be true because your own review output must contain zero hallucinations.",
    "assumptionFree must always be true because your own review output must contain zero assumptions or inferences.",
    "verdictEvidenceIsExplicit must be true only when the final verdict is directly justified by the provided evidence. setupEvidenceIsExplicit must be true only when entry, stop, target, and invalidation logic are directly justified by the provided evidence.",
    "Use status='confirmed' only when hallucinationFree=true, assumptionFree=true, verdictEvidenceIsExplicit=true, setupEvidenceIsExplicit=true, and the verdict and setups are supported by the evidence.",
    "Use status='caution' only when the core idea is plausible but fully clean confirmation is not warranted.",
    "Use status='not_confirmed' when the verdict or setups are not sufficiently supported by the evidence, or when any unsupported claim or assumption exists.",
    "Set agreementScore between 0 and 1."
  ];

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (mode === "minimal") {
    return [
      requestContext,
      "Return the schema only. No prose.",
      "Use only immutable facts. Missing evidence means not_confirmed.",
      "Set hallucinationFree=true and assumptionFree=true.",
      "Mark verdictEvidenceIsExplicit/setupEvidenceIsExplicit true only when directly proven by immutable facts.",
      `Immutable facts:\n${JSON.stringify(immutableFacts)}`
    ].join("\n\n");
  }

  const promptSections = [
    requestContext,
    ...sharedInstructions,
    mode === "compact"
      ? "Use caution flags sparingly and only when directly supported by the provided evidence."
      : "Use only the defined caution flags and only when they are directly supported by the provided evidence.",
    `Immutable facts:\n${JSON.stringify(immutableFacts)}`
  ];

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (mode === "full") {
    promptSections.push(
      `Existing deterministic narrative for context only:\n${JSON.stringify({
        summary: deterministicResult.summary,
        structureAnalysis: deterministicResult.structureAnalysis,
        momentumAnalysis: deterministicResult.momentumAnalysis,
        liquidityExecutionNotes: deterministicResult.liquidityExecutionNotes,
        traderNote: deterministicResult.traderNote
      })}`
    );
  }

  return promptSections.join("\n\n");
}

function buildConfirmationSummary(status: OpenAIConfirmation["status"]): string {
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (status === "confirmed") {
    return "OpenAI review found the deterministic verdict and setups consistent with the provided evidence.";
  }

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (status === "caution") {
    return "OpenAI review found the deterministic idea plausible but flagged material caveats in the provided evidence.";
  }

  return "OpenAI review did not find the deterministic verdict or setups sufficiently supported by the provided evidence.";
}

function dedupeStrings(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

function mapCautionFlag(flag: OpenAIReviewResponse["review"]["cautionFlags"][number]): string {
  // ( inspect this decision key and why to map each known state to the intended result )
  switch (flag) {
    // ( handle this specific decision state and why to return the matching result for the current scenario )
    case "data_incomplete":
      return "Data completeness is limited enough to reduce confidence.";
    // ( handle this specific decision state and why to return the matching result for the current scenario )
    case "mixed_timeframes":
      return "Timeframes are materially mixed rather than cleanly aligned.";
    // ( handle this specific decision state and why to return the matching result for the current scenario )
    case "weak_risk_reward":
      return "Risk/reward is not especially attractive for the proposed setup.";
    // ( handle this specific decision state and why to return the matching result for the current scenario )
    case "unclear_invalidation":
      return "Invalidation logic is not especially clean.";
    // ( handle this specific decision state and why to return the matching result for the current scenario )
    case "low_liquidity":
      return "Liquidity conditions look weaker than ideal.";
    // ( handle this specific decision state and why to return the matching result for the current scenario )
    case "high_volatility":
      return "Volatility looks elevated enough to increase execution risk.";
    // ( handle this specific decision state and why to return the matching result for the current scenario )
    case "weak_volume_confirmation":
      return "Volume confirmation looks weaker than ideal.";
    // ( handle this specific decision state and why to return the matching result for the current scenario )
    case "news_catalyst_risk":
      return "News context suggests event-driven catalyst risk.";
    // ( handle this specific decision state and why to return the matching result for the current scenario )
    case "extended_price_action":
      return "Price action looks extended enough to increase chase risk.";
    // ( handle this specific decision state and why to return the matching result for the current scenario )
    case "mixed_signals":
      return "Signals are mixed rather than decisively aligned.";
  }
}

function normalizeReview(review: OpenAIReviewResponse["review"]): OpenAIReviewResponse["review"] {
  const unsupportedClaims = dedupeStrings(review.unsupportedClaims);
  const unsupportedAssumptions = dedupeStrings(review.unsupportedAssumptions);
  const hallucinationFree = true;
  const assumptionFree = true;
  // ( derive this decision flag and why to reuse the same rule consistently in later branches )
  const evidenceIsExplicit = review.verdictEvidenceIsExplicit && review.setupEvidenceIsExplicit;
  // ( derive this decision flag and why to reuse the same rule consistently in later branches )
  const fullySupported =
    review.agreesWithVerdict &&
    review.agreesWithTradeSetups &&
    evidenceIsExplicit;

  return {
    ...review,
    unsupportedClaims,
    unsupportedAssumptions,
    hallucinationFree,
    assumptionFree,
    status: fullySupported
      ? "confirmed"
      : review.status === "confirmed"
        ? "not_confirmed"
        : review.status,
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    agreesWithVerdict: fullySupported ? review.agreesWithVerdict : review.agreesWithVerdict && review.verdictEvidenceIsExplicit,
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    agreesWithTradeSetups: fullySupported ? review.agreesWithTradeSetups : review.agreesWithTradeSetups && review.setupEvidenceIsExplicit,
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    agreementScore: fullySupported ? review.agreementScore : Math.min(review.agreementScore, 0.49)
  };
}

function buildConfirmationFromReview(
  review: OpenAIReviewResponse["review"],
  model: string
): OpenAIConfirmation {
  const normalizedReview = normalizeReview(review);
  const verificationCautions: string[] = [];

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (!normalizedReview.hallucinationFree) {
    verificationCautions.push(
      ...normalizedReview.unsupportedClaims.map((claim) => `Unsupported claim detected in confirmation review: ${claim}`)
    );
  }

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (!normalizedReview.assumptionFree) {
    verificationCautions.push(
      ...normalizedReview.unsupportedAssumptions.map((assumption) => `Unsupported assumption detected in confirmation review: ${assumption}`)
    );
  }

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (!normalizedReview.verdictEvidenceIsExplicit) {
    verificationCautions.push("The confirmation review could not explicitly prove the final verdict from the provided evidence.");
  }

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (!normalizedReview.setupEvidenceIsExplicit) {
    verificationCautions.push("The confirmation review could not explicitly prove the trade setup details from the provided evidence.");
  }

  return {
    provider: "openai",
    model,
    status: normalizedReview.status,
    agreesWithVerdict: normalizedReview.agreesWithVerdict,
    agreesWithTradeSetups: normalizedReview.agreesWithTradeSetups,
    agreementScore: normalizedReview.agreementScore,
    summary: buildConfirmationSummary(normalizedReview.status),
    cautions: [
      ...normalizedReview.cautionFlags.map(mapCautionFlag),
      ...verificationCautions
    ]
  };
}

async function createOpenAIReviewResponse(
  client: OpenAI,
  model: string,
  prompt: string,
  maxOutputTokens: number,
  reasoningEffort: "minimal" | "low" = "low"
): Promise<unknown> {
  return client.responses.create({
    model,
    service_tier: "flex",
    input: [
      { role: "system", content: SYSTEM_PROMPT },
      {
        role: "user",
        content: prompt
      }
    ],
    reasoning: { effort: reasoningEffort },
    max_output_tokens: maxOutputTokens,
    text: {
      format: {
        type: "json_schema",
        name: "technical_analysis_final_review",
        strict: true,
        schema: OpenAIReviewJsonSchema
      }
    }
  } as never);
}

async function tryOpenAISynthesis(
  bundle: MarketDataBundle,
  deterministicResult: AnalysisResult,
  sizingContext: AnalysisSizingContext,
  runtimeOptions: AnalysisRuntimeOptions = {}
): Promise<AnalysisWithTrace> {
  const runtime = resolveOpenAIRuntimeConfig();
  const useOpenAIConfirmation = runtimeOptions.useOpenAIConfirmation ?? runtime.useOpenAIConfirmation;
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const client = hasOpenAIConfig(runtime) ? new OpenAI({ apiKey: runtime.openaiApiKey }) : null;
  const baseTrace: AnalysisTrace = {
    rawOpenAIResponse: null,
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    openAIModel: client && useOpenAIConfirmation ? runtime.openaiModel : null,
    openAIReviewAttempted: false
  };

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (!client || !useOpenAIConfirmation) {
    return {
      analysis: {
        ...deterministicResult,
        openAIConfirmation: buildDefaultConfirmation()
      },
      trace: baseTrace
    };
  }

  try {
    let response = await createOpenAIReviewResponse(
      client,
      runtime.openaiModel,
      buildRewritePrompt(bundle, deterministicResult, sizingContext, "full"),
      INITIAL_OPENAI_REVIEW_MAX_OUTPUT_TOKENS,
      "low"
    );
    baseTrace.rawOpenAIResponse = response;
    baseTrace.openAIReviewAttempted = true;

    let parsed = extractParsedOpenAIReview(response);

    // ( evaluate this condition and why to route the decision flow toward the correct result )
    if (!parsed && isMaxOutputTokensIncomplete(response)) {
      response = await createOpenAIReviewResponse(
        client,
        runtime.openaiModel,
        buildRewritePrompt(bundle, deterministicResult, sizingContext, "compact"),
        RETRY_OPENAI_REVIEW_MAX_OUTPUT_TOKENS,
        "minimal"
      );
      baseTrace.rawOpenAIResponse = response;
      parsed = extractParsedOpenAIReview(response);
    }

    // ( evaluate this condition and why to route the decision flow toward the correct result )
    if (!parsed && isMaxOutputTokensIncomplete(response)) {
      response = await createOpenAIReviewResponse(
        client,
        runtime.openaiModel,
        buildRewritePrompt(bundle, deterministicResult, sizingContext, "minimal"),
        FINAL_OPENAI_REVIEW_MAX_OUTPUT_TOKENS,
        "minimal"
      );
      baseTrace.rawOpenAIResponse = response;
      parsed = extractParsedOpenAIReview(response);
    }

    // ( evaluate this condition and why to route the decision flow toward the correct result )
    if (!parsed) {
      logOpenAIResponseDiagnostic("analysis_unstructured_response", response);
      return {
        analysis: {
          ...deterministicResult,
          openAIConfirmation: buildOpenAIFailureConfirmation(
            runtime.openaiModel,
            extractResponseFailureReason(response) ?? "the Responses API returned no structured text output"
          )
        },
        trace: baseTrace
      };
    }

    return {
      analysis: {
        ...deterministicResult,
        openAIConfirmation: buildConfirmationFromReview(parsed.review, runtime.openaiModel)
      },
      trace: baseTrace
    };
  } catch (error) {
    // ( derive this decision flag and why to reuse the same rule consistently in later branches )
    const reason = error instanceof Error && error.message.trim()
      ? error.message.trim()
      : "unknown OpenAI error";

    return {
      analysis: {
        ...deterministicResult,
        openAIConfirmation: buildOpenAIFailureConfirmation(runtime.openaiModel, reason)
      },
      trace: {
        ...baseTrace,
        openAIReviewAttempted: true,
        rawOpenAIResponse: {
          error: reason
        }
      }
    };
  }
}

export async function runCoordinatorDetailed(
  bundle: MarketDataBundle,
  _mode: AnalysisMode,
  _scoreBreakdown: SetupScoreBreakdown,
  baseResult: Omit<AnalysisResult, "summary" | "sourceNotes" | "openAIConfirmation">,
  sizingContext: AnalysisSizingContext = {},
  runtimeOptions: AnalysisRuntimeOptions = {}
): Promise<AnalysisWithTrace> {
  const deterministicResult: AnalysisResult = {
    ...baseResult,
    // ( derive this decision flag and why to reuse the same rule consistently in later branches )
    summary: combineSummary([
      baseResult.structureAnalysis,
      baseResult.momentumAnalysis,
      baseResult.liquidityExecutionNotes,
      `Final stance: ${baseResult.finalVerdict}.`
    ]),
    sourceNotes: [...bundle.sourceNotes, ...bundle.news.sourceNotes],
    openAIConfirmation: buildDefaultConfirmation()
  };

  return tryOpenAISynthesis(bundle, deterministicResult, sizingContext, runtimeOptions);
}

export async function runCoordinator(
  bundle: MarketDataBundle,
  mode: AnalysisMode,
  scoreBreakdown: SetupScoreBreakdown,
  baseResult: Omit<AnalysisResult, "summary" | "sourceNotes" | "openAIConfirmation">,
  sizingContext: AnalysisSizingContext = {},
  runtimeOptions: AnalysisRuntimeOptions = {}
): Promise<AnalysisResult> {
  const result = await runCoordinatorDetailed(
    bundle,
    mode,
    scoreBreakdown,
    baseResult,
    sizingContext,
    runtimeOptions
  );

  return result.analysis;
}
