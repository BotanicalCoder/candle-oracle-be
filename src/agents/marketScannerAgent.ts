/**
 * File Overview: src/agents/marketScannerAgent.ts
 * What: Contains agent-facing logic that analyzes, coordinates, or routes trading workflows.
 * Why: Keeps each analysis or execution stage modular so orchestration stays predictable.
 * How: Combines typed inputs, prompts, and tool data into normalized outputs for the next workflow step.
 */

import OpenAI from "openai";
import { z } from "zod";

import { hasOpenAIConfig, resolveOpenAIRuntimeConfig } from "../config";
import { SYSTEM_PROMPT } from "../prompts/systemPrompt";
import { scanPairsByStrategy } from "../services/marketScanner";
import type { ScanCandidate, ScanOpenAIConfirmation, ScanStrategy } from "../types/trade";
import {
  extractResponseFailureReason,
  extractStructuredOutput,
  isMaxOutputTokensIncomplete,
  logOpenAIResponseDiagnostic
} from "./openAIResponses";

type ScannerSourceSummary = "binance" | "fallback" | "mixed" | "none";

const INITIAL_SCAN_REVIEW_MAX_OUTPUT_TOKENS = 700;
const RETRY_SCAN_REVIEW_MAX_OUTPUT_TOKENS = 1200;

export type MarketScannerAgentInput = {
  strategy: ScanStrategy;
  limit?: number;
};

export type MarketScannerAgentResult = {
  strategy: ScanStrategy;
  limit: number;
  count: number;
  selectedPair: string | null;
  source: ScannerSourceSummary;
  candidates: ScanCandidate[];
  openAIConfirmation: ScanOpenAIConfirmation;
};

type ScanOpenAIReviewResponse = {
  review: {
    status: "confirmed" | "caution" | "not_confirmed";
    agreesWithSelection: boolean;
    agreementScore: number;
    cautionFlags: Array<
      | "thin_volume"
      | "outsized_24h_move"
      | "mixed_sources"
      | "stale_listing_signal"
      | "weak_rank_score_gap"
      | "no_clear_edge"
    >;
    alternativePair: string | null;
  };
};

const ScanReviewSchema = z.object({
  status: z.enum(["confirmed", "caution", "not_confirmed"]),
  agreesWithSelection: z.boolean(),
  agreementScore: z.number().min(0).max(1),
  cautionFlags: z.array(z.enum([
    "thin_volume",
    "outsized_24h_move",
    "mixed_sources",
    "stale_listing_signal",
    "weak_rank_score_gap",
    "no_clear_edge"
  ])),
  alternativePair: z.string().nullable()
});

const ScanOpenAIReviewResponseSchema = z.object({
  review: ScanReviewSchema
});

const ScanOpenAIReviewJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    review: {
      type: "object",
      additionalProperties: false,
      properties: {
        status: { type: "string", enum: ["confirmed", "caution", "not_confirmed"] },
        agreesWithSelection: { type: "boolean" },
        agreementScore: { type: "number", minimum: 0, maximum: 1 },
        cautionFlags: {
          type: "array",
          items: {
            type: "string",
            enum: [
              "thin_volume",
              "outsized_24h_move",
              "mixed_sources",
              "stale_listing_signal",
              "weak_rank_score_gap",
              "no_clear_edge"
            ]
          }
        },
        alternativePair: { type: ["string", "null"] }
      },
      required: [
        "status",
        "agreesWithSelection",
        "agreementScore",
        "cautionFlags",
        "alternativePair"
      ]
    }
  },
  required: ["review"]
} as const;

function buildDefaultConfirmation(): ScanOpenAIConfirmation {
  return {
    provider: "local",
    model: null,
    status: "not_run",
    agreesWithSelection: null,
    agreementScore: null,
    summary: "OpenAI scan confirmation did not run, so the deterministic scanner ranking is returned as-is.",
    cautions: [],
    alternativePair: null
  };
}

function buildOpenAIFailureConfirmation(model: string, reason: string): ScanOpenAIConfirmation {
  return {
    provider: "openai",
    model,
    status: "not_run",
    agreesWithSelection: null,
    agreementScore: null,
    summary: `OpenAI scan confirmation was attempted but did not complete successfully: ${reason}`,
    cautions: [],
    alternativePair: null
  };
}

function buildScanReviewPrompt(result: Omit<MarketScannerAgentResult, "openAIConfirmation">, compact = false): string {
  const candidateFacts = result.candidates.slice(0, 8).map((candidate, index) => ({
    rank: index + 1,
    pair: candidate.pair,
    quoteVolumeUsd: candidate.quoteVolumeUsd,
    lastPrice: candidate.lastPrice,
    change24hPct: candidate.change24hPct,
    rankScore: candidate.rankScore,
    strategy: candidate.strategy,
    source: candidate.source,
    listedAt: candidate.listedAt ?? null,
    listingSource: candidate.listingSource ?? null,
    listingTitle: candidate.listingTitle ?? null
  }));

  return [
    "Review the deterministic market scanner output and confirm whether the selected pair is a reasonable top candidate.",
    "The deterministic scanner remains authoritative. Do not rewrite, re-rank, or mutate the candidate list.",
    "Assess the chosen pair against the visible evidence only: rank score, volume, 24h change, listing recency, and source quality.",
    "Return only structured review fields. Do not produce prose.",
    compact
      ? "Use caution flags sparingly and only when directly supported by the visible candidate facts."
      : "Use only the defined caution flags and only when directly supported by the visible candidate facts.",
    "Use status='confirmed' when the selected pair looks like a solid top choice.",
    "Use status='caution' when the selection is plausible but you see meaningful caveats.",
    "Use status='not_confirmed' when another visible candidate appears materially stronger or the top choice is weak.",
    "Set alternativePair to another candidate pair only when a materially better visible choice exists; otherwise return null.",
    "Set agreementScore between 0 and 1.",
    `Scanner facts:\n${JSON.stringify({
      strategy: result.strategy,
      limit: result.limit,
      count: result.count,
      selectedPair: result.selectedPair,
      source: result.source,
      candidates: candidateFacts
    })}`
  ].join("\n\n");
}

function buildScanConfirmationSummary(status: ScanOpenAIConfirmation["status"]): string {
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (status === "confirmed") {
    return "OpenAI scan review found the selected pair consistent with the visible scanner evidence.";
  }

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (status === "caution") {
    return "OpenAI scan review found the selected pair plausible but flagged caveats in the visible scanner evidence.";
  }

  return "OpenAI scan review did not find the selected pair sufficiently supported by the visible scanner evidence.";
}

function mapScanCaution(flag: ScanOpenAIReviewResponse["review"]["cautionFlags"][number]): string {
  // ( inspect this decision key and why to map each known state to the intended result )
  switch (flag) {
    // ( handle this specific decision state and why to return the matching result for the current scenario )
    case "thin_volume":
      return "Visible volume does not stand out enough for a high-conviction top pick.";
    // ( handle this specific decision state and why to return the matching result for the current scenario )
    case "outsized_24h_move":
      return "The 24h move looks stretched enough to increase chase risk.";
    // ( handle this specific decision state and why to return the matching result for the current scenario )
    case "mixed_sources":
      return "Candidate source quality is mixed rather than cleanly consistent.";
    // ( handle this specific decision state and why to return the matching result for the current scenario )
    case "stale_listing_signal":
      return "The listing-recency edge appears stale or weak.";
    // ( handle this specific decision state and why to return the matching result for the current scenario )
    case "weak_rank_score_gap":
      return "The selected pair does not separate clearly from nearby candidates.";
    // ( handle this specific decision state and why to return the matching result for the current scenario )
    case "no_clear_edge":
      return "No candidate appears to have a particularly clear edge.";
  }
}

function buildScanConfirmation(
  review: ScanOpenAIReviewResponse["review"],
  model: string
): ScanOpenAIConfirmation {
  return {
    provider: "openai",
    model,
    status: review.status,
    agreesWithSelection: review.agreesWithSelection,
    agreementScore: review.agreementScore,
    summary: buildScanConfirmationSummary(review.status),
    cautions: review.cautionFlags.map(mapScanCaution),
    alternativePair: review.alternativePair
  };
}

async function createOpenAIScanReviewResponse(
  client: OpenAI,
  model: string,
  prompt: string,
  maxOutputTokens: number
): Promise<unknown> {
  return client.responses.create({
    model,
    service_tier: "flex",
    input: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: prompt }
    ],
    max_output_tokens: maxOutputTokens,
    text: {
      format: {
        type: "json_schema",
        name: "market_scan_final_review",
        strict: true,
        schema: ScanOpenAIReviewJsonSchema
      }
    }
  } as never);
}

function extractParsedScanOpenAIReview(response: unknown): ScanOpenAIReviewResponse | null {
  return extractStructuredOutput(response, ScanOpenAIReviewResponseSchema);
}

async function confirmScannerSelection(
  result: Omit<MarketScannerAgentResult, "openAIConfirmation">
): Promise<ScanOpenAIConfirmation> {
  const runtime = resolveOpenAIRuntimeConfig();
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const client = hasOpenAIConfig(runtime) ? new OpenAI({ apiKey: runtime.openaiApiKey }) : null;

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (!client || !runtime.useOpenAIConfirmation) {
    return buildDefaultConfirmation();
  }

  try {
    let response = await createOpenAIScanReviewResponse(
      client,
      runtime.openaiModel,
      buildScanReviewPrompt(result),
      INITIAL_SCAN_REVIEW_MAX_OUTPUT_TOKENS
    );

    let parsed = extractParsedScanOpenAIReview(response);

    // ( evaluate this condition and why to route the decision flow toward the correct result )
    if (!parsed && isMaxOutputTokensIncomplete(response)) {
      response = await createOpenAIScanReviewResponse(
        client,
        runtime.openaiModel,
        buildScanReviewPrompt(result, true),
        RETRY_SCAN_REVIEW_MAX_OUTPUT_TOKENS
      );
      parsed = extractParsedScanOpenAIReview(response);
    }

    // ( evaluate this condition and why to route the decision flow toward the correct result )
    if (!parsed) {
      logOpenAIResponseDiagnostic("scan_unstructured_response", response);
      return buildOpenAIFailureConfirmation(
        runtime.openaiModel,
        extractResponseFailureReason(response) ?? "the Responses API returned no structured text output"
      );
    }

    return buildScanConfirmation(parsed.review, runtime.openaiModel);
  } catch (error) {
    // ( derive this decision flag and why to reuse the same rule consistently in later branches )
    const reason = error instanceof Error && error.message.trim()
      ? error.message.trim()
      : "unknown OpenAI error";

    return buildOpenAIFailureConfirmation(runtime.openaiModel, reason);
  }
}

function normalizeLimit(limit: number | undefined): number {
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (!Number.isFinite(limit)) {
    return 10;
  }

  return Math.max(1, Math.min(50, Math.floor(limit ?? 10)));
}

function summarizeSource(candidates: ScanCandidate[]): ScannerSourceSummary {
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (candidates.length === 0) {
    return "none";
  }

  const sources = new Set(candidates.map((candidate) => candidate.source));
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (sources.size === 1) {
    return candidates[0]?.source ?? "none";
  }

  return "mixed";
}

function dedupeCandidates(candidates: ScanCandidate[]): ScanCandidate[] {
  // ( derive this decision flag and why to reuse the same rule consistently in later branches )
  const seen = new Set<string>();
  const unique: ScanCandidate[] = [];

  for (const candidate of candidates) {
    // ( evaluate this condition and why to route the decision flow toward the correct result )
    if (seen.has(candidate.pair)) {
      continue;
    }
    seen.add(candidate.pair);
    unique.push(candidate);
  }

  return unique;
}

export async function runMarketScannerAgent(input: MarketScannerAgentInput): Promise<MarketScannerAgentResult> {
  const limit = normalizeLimit(input.limit);
  const rawCandidates = await scanPairsByStrategy(input.strategy, limit);
  const candidates = dedupeCandidates(rawCandidates).slice(0, limit);
  const deterministicResult = {
    strategy: input.strategy,
    limit,
    count: candidates.length,
    selectedPair: candidates[0]?.pair ?? null,
    source: summarizeSource(candidates),
    candidates
  };

  return {
    ...deterministicResult,
    openAIConfirmation: await confirmScannerSelection(deterministicResult)
  };
}

export async function pickScanCandidate(strategy: ScanStrategy): Promise<ScanCandidate | null> {
  const result = await runMarketScannerAgent({ strategy, limit: 1 });
  return result.candidates[0] ?? null;
}
