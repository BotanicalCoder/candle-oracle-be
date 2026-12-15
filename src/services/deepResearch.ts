import OpenAI from "openai";
import { z } from "zod";

import {
  extractResponseFailureReason,
  extractStructuredOutput,
  extractWebSearchSources,
  isMaxOutputTokensIncomplete,
  logOpenAIResponseDiagnostic,
} from "../agents/openAIResponses";
import { hasOpenAIConfig, resolveOpenAIRuntimeConfig } from "../config";
import type {
  DeepResearchCandidate,
  DeepResearchMarket,
  DeepResearchReport,
  DeepResearchSource,
  DeepResearchTimeframe,
} from "../types/research";

const DEFAULT_LIMIT = 3;
const MAX_LIMIT = 8;
const DEFAULT_MARKET_SCOPE: DeepResearchMarket = "multi_asset";
const DEFAULT_DEEP_RESEARCH_FOCUS =
  "Automatically scan the internet and recent market news for strong catalysts, tradable structure, and clear asymmetric setups.";
const INITIAL_SYNTHESIS_MAX_OUTPUT_TOKENS = 3200;
const RETRY_SYNTHESIS_MAX_OUTPUT_TOKENS = 4200;
const FINAL_SYNTHESIS_MAX_OUTPUT_TOKENS = 5200;
const MIN_TOTAL_SOURCES = 6;
const MIN_CONFIRMATION_SITES = 4;
const MIN_SUPPORTING_SITES_PER_CANDIDATE = 4;
const ALLOWED_MARKETS: DeepResearchMarket[] = [
  "crypto",
  "forex",
  "stocks",
  "multi_asset",
];
const ALLOWED_TIMEFRAMES: DeepResearchTimeframe[] = [
  "15m",
  "1h",
  "4h",
  "1d",
  "1w",
];

type DeepResearchPromptDetail = "full" | "compact" | "minimal";

const DeepResearchSchema = z.object({
  summary: z.string(),
  marketNarrative: z.string(),
  baselinePrinciple: z.string(),
  operatingPrinciples: z.array(z.string()).min(3).max(7),
  candidates: z.array(
    z.object({
      symbol: z.string(),
      assetName: z.string(),
      market: z.enum(["crypto", "forex", "stocks"]),
      primaryThesis: z.string(),
      strategicLens: z.string(),
      catalystSummary: z.string(),
      technicalSummary: z.string(),
      liquiditySummary: z.string(),
      rumorNewsEdge: z.string(),
      alternativeEdge: z.string(),
      keyCatalysts: z.array(z.string()).min(2).max(5),
      invalidationSignals: z.array(z.string()).min(2).max(5),
      timeframeSignals: z.array(
        z.object({
          timeframe: z.enum(["15m", "1h", "4h", "1d", "1w"]),
          bias: z.enum(["long", "short", "watchlist", "avoid"]),
          confidence: z.number().min(0).max(100),
          entryZone: z.string(),
          confirmationTrigger: z.string(),
          takeProfitZone: z.string(),
          stopLossZone: z.string(),
          exitPlan: z.string(),
        }),
      ).min(2).max(5),
      entryChecklist: z.array(z.string()).min(2).max(5),
      exitChecklist: z.array(z.string()).min(2).max(5),
      supportingSourceUrls: z
        .array(z.string().url())
        .min(MIN_SUPPORTING_SITES_PER_CANDIDATE)
        .max(6),
    }),
  ).max(MAX_LIMIT),
});

const DeepResearchJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    summary: { type: "string" },
    marketNarrative: { type: "string" },
    baselinePrinciple: { type: "string" },
    operatingPrinciples: {
      type: "array",
      minItems: 3,
      maxItems: 7,
      items: { type: "string" },
    },
    candidates: {
      type: "array",
      maxItems: MAX_LIMIT,
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          symbol: { type: "string" },
          assetName: { type: "string" },
          market: {
            type: "string",
            enum: ["crypto", "forex", "stocks"],
          },
          primaryThesis: { type: "string" },
          strategicLens: { type: "string" },
          catalystSummary: { type: "string" },
          technicalSummary: { type: "string" },
          liquiditySummary: { type: "string" },
          rumorNewsEdge: { type: "string" },
          alternativeEdge: { type: "string" },
          keyCatalysts: {
            type: "array",
            minItems: 2,
            maxItems: 5,
            items: { type: "string" },
          },
          invalidationSignals: {
            type: "array",
            minItems: 2,
            maxItems: 5,
            items: { type: "string" },
          },
          timeframeSignals: {
            type: "array",
            minItems: 2,
            maxItems: 5,
            items: {
              type: "object",
              additionalProperties: false,
              properties: {
                timeframe: {
                  type: "string",
                  enum: ["15m", "1h", "4h", "1d", "1w"],
                },
                bias: {
                  type: "string",
                  enum: ["long", "short", "watchlist", "avoid"],
                },
                confidence: { type: "number" },
                entryZone: { type: "string" },
                confirmationTrigger: { type: "string" },
                takeProfitZone: { type: "string" },
                stopLossZone: { type: "string" },
                exitPlan: { type: "string" },
              },
              required: [
                "timeframe",
                "bias",
                "confidence",
                "entryZone",
                "confirmationTrigger",
                "takeProfitZone",
                "stopLossZone",
                "exitPlan",
              ],
            },
          },
          entryChecklist: {
            type: "array",
            minItems: 2,
            maxItems: 5,
            items: { type: "string" },
          },
          exitChecklist: {
            type: "array",
            minItems: 2,
            maxItems: 5,
            items: { type: "string" },
          },
          supportingSourceUrls: {
            type: "array",
            minItems: MIN_SUPPORTING_SITES_PER_CANDIDATE,
            maxItems: 6,
            items: { type: "string" },
          },
        },
        required: [
          "symbol",
          "assetName",
          "market",
          "primaryThesis",
          "strategicLens",
          "catalystSummary",
          "technicalSummary",
          "liquiditySummary",
          "rumorNewsEdge",
          "alternativeEdge",
          "keyCatalysts",
          "invalidationSignals",
          "timeframeSignals",
          "entryChecklist",
          "exitChecklist",
          "supportingSourceUrls",
        ],
      },
    },
  },
  required: [
    "summary",
    "marketNarrative",
    "baselinePrinciple",
    "operatingPrinciples",
    "candidates",
  ],
} as const;

function normalizeFocus(input: unknown): string {
  if (typeof input !== "string") {
    return DEFAULT_DEEP_RESEARCH_FOCUS;
  }

  const normalized = input.trim().replace(/\s+/g, " ");
  if (!normalized) {
    return DEFAULT_DEEP_RESEARCH_FOCUS;
  }

  return DEFAULT_DEEP_RESEARCH_FOCUS;
}

function normalizeMarketScope(input: unknown): DeepResearchMarket {
  if (typeof input !== "string") {
    return DEFAULT_MARKET_SCOPE;
  }

  return ALLOWED_MARKETS.includes(input as DeepResearchMarket)
    ? (input as DeepResearchMarket)
    : DEFAULT_MARKET_SCOPE;
}

function normalizeLimit(input: unknown): number {
  if (input == null || input === "") {
    return DEFAULT_LIMIT;
  }

  const parsed = Number(input);
  if (!Number.isFinite(parsed) || parsed < 1 || parsed > MAX_LIMIT) {
    throw new Error(`limit must be between 1 and ${MAX_LIMIT}.`);
  }

  return Math.floor(parsed);
}

function normalizeTimeframes(input: unknown): DeepResearchTimeframe[] {
  if (!Array.isArray(input)) {
    return ["15m", "1h", "4h", "1d"];
  }

  const selected = input
    .filter((value): value is DeepResearchTimeframe => typeof value === "string")
    .filter((value) => ALLOWED_TIMEFRAMES.includes(value))
    .filter((value, index, list) => list.indexOf(value) === index);

  if (selected.length === 0) {
    return ["15m", "1h", "4h", "1d"];
  }

  return selected;
}

function normalizeHostname(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return null;
  }
}

function countUniqueHosts(sources: Array<{ url: string }>): number {
  return new Set(
    sources
      .map((source) => normalizeHostname(source.url))
      .filter((host): host is string => Boolean(host)),
  ).size;
}

function buildDiscoveryPrompt(input: {
  focus: string;
  marketScope: DeepResearchMarket;
  limit: number;
  timeframes: DeepResearchTimeframe[];
  asOfDate: string;
}): string {
  return [
    `Today is ${input.asOfDate}.`,
    "Search the internet for recent, reputable, and tradable market opportunities.",
    `Focus: ${input.focus}`,
    `Market scope: ${input.marketScope}. Include crypto, forex, and stocks when relevant to the scope.`,
    `Target up to ${input.limit} candidates that look tradable across these timeframes: ${input.timeframes.join(", ")}.`,
    'Use "buy the rumour, sell the news" as one core lens, but also consider breakout continuation, mean reversion, macro rotation, earnings or data-event positioning, liquidity shifts, and momentum expansion.',
    "Prioritize sources that help justify tradability, catalyst timing, and probable entry or exit windows.",
    `Collect materially relevant evidence from at least ${MIN_TOTAL_SOURCES} sources spanning at least ${MIN_CONFIRMATION_SITES} different sites before analysis.`,
    "Return recent news, research, market commentary, or official releases from live web results. Do not invent sources.",
  ].join(" ");
}

async function fetchDeepResearchSources(input: {
  focus: string;
  marketScope: DeepResearchMarket;
  limit: number;
  timeframes: DeepResearchTimeframe[];
  asOfDate: string;
}): Promise<DeepResearchSource[]> {
  const runtime = resolveOpenAIRuntimeConfig();
  const client = new OpenAI({ apiKey: runtime.openaiApiKey });
  const response = await client.responses.create({
    model: runtime.openaiNewsModel,
    service_tier: "flex",
    reasoning: { effort: "low" },
    tools: [
      {
        type: "web_search_preview",
        search_context_size: "medium",
      },
    ],
    tool_choice: "required",
    input: [
      {
        role: "system",
        content:
          "Use web search to gather recent internet coverage and market news for multi-asset trade research. Favor official sources, exchange or broker market notes, major financial media, and high-signal research providers.",
      },
      {
        role: "user",
        content: buildDiscoveryPrompt(input),
      },
    ],
  });

  const sources = extractWebSearchSources(response)
    .filter((source) => /^https?:\/\//i.test(source.url))
    .filter(
      (source, index, list) =>
        list.findIndex((candidate) => candidate.url === source.url) === index,
    )
    .slice(0, 18);

  return sources;
}

function buildSynthesisPrompt(input: {
  focus: string;
  marketScope: DeepResearchMarket;
  limit: number;
  timeframes: DeepResearchTimeframe[];
  asOfDate: string;
  sources: DeepResearchSource[];
  detail?: DeepResearchPromptDetail;
}): string {
  const detail = input.detail ?? "full";
  const evidenceLimit =
    detail === "full" ? Math.min(input.sources.length, 12) : detail === "compact" ? 8 : 5;
  const candidateLimit =
    detail === "full" ? input.limit : detail === "compact" ? Math.min(input.limit, 4) : Math.min(input.limit, 3);
  const principleInstruction =
    detail === "full"
      ? "Keep each narrative field concise and avoid repeating the same evidence across sections."
      : detail === "compact"
        ? "Be compact. Keep narratives short, use 2 to 4 items per list, and avoid repetition."
        : "Be extremely concise. Use short phrases, 2 to 3 items per list, and only the strongest evidence.";
  const evidence = input.sources
    .slice(0, evidenceLimit)
    .map((source, index) => `${index + 1}. ${source.title} - ${source.url}`)
    .join("\n");

  return [
    `You are building a deep-research trading memo as of ${input.asOfDate}.`,
    `Focus: ${input.focus}`,
    `Market scope: ${input.marketScope}`,
    `Timeframes to evaluate: ${input.timeframes.join(", ")}`,
    `Return up to ${candidateLimit} candidates.`,
    'Use "buy the rumour, sell the news" as the baseline principle, but do not force it when a stronger edge is coming from trend continuation, sentiment exhaustion, relative strength, macro repricing, or volatility compression/expansion.',
    "Only include assets that appear tradable, liquid enough for active participation, and explain both entry and exit logic.",
    "Do not fabricate precise live prices. Entry, stop, and take-profit zones must be expressed as scenario-based zones, structure references, or conditional ranges.",
    `Each candidate must include at least ${MIN_SUPPORTING_SITES_PER_CANDIDATE} supportingSourceUrls taken exactly from the evidence list below, and those URLs must come from at least ${MIN_SUPPORTING_SITES_PER_CANDIDATE} different sites.`,
    "If the evidence is conflicting, thin, or not independently confirmed, do not guess. Return zero candidates and state plainly that there is no confirmed conclusion yet.",
    principleInstruction,
    "Evidence list:",
    evidence,
  ].join("\n");
}

async function createDeepResearchResponse(
  client: OpenAI,
  model: string,
  input: {
    focus: string;
    marketScope: DeepResearchMarket;
    limit: number;
    timeframes: DeepResearchTimeframe[];
    asOfDate: string;
    sources: DeepResearchSource[];
    detail: DeepResearchPromptDetail;
    maxOutputTokens: number;
  },
) {
  return client.responses.create({
    model,
    service_tier: "flex",
    reasoning: { effort: input.detail === "full" ? "medium" : "low" },
    max_output_tokens: input.maxOutputTokens,
    input: [
      {
        role: "system",
        content:
          "Produce structured multi-asset trade research. Be conservative, explicit about uncertainty, and keep outputs actionable without pretending to know exact live prints. Do not infer facts that are not directly supported by the cited evidence. When the evidence is insufficient, conflicting, or unconfirmed across independent sites, say there is no confirmed conclusion and return zero candidates.",
      },
      {
        role: "user",
        content: buildSynthesisPrompt(input),
      },
    ],
    text: {
      format: {
        type: "json_schema",
        name: "deep_research_report",
        strict: true,
        schema: DeepResearchJsonSchema,
      },
    },
  });
}

function buildCandidateSources(
  urls: string[],
  sources: DeepResearchSource[],
): DeepResearchSource[] {
  const sourceMap = new Map(sources.map((source) => [source.url, source]));
  const selected: DeepResearchSource[] = [];
  const seenHosts = new Set<string>();

  for (const url of urls) {
    const source = sourceMap.get(url);
    if (!source) {
      continue;
    }

    const host = normalizeHostname(source.url);
    if (!host || seenHosts.has(host)) {
      continue;
    }

    seenHosts.add(host);
    selected.push(source);

    if (selected.length >= 6) {
      break;
    }
  }

  return selected;
}

function buildDisclaimer(asOfDate: string, sourceCount: number): string {
  return `This deep-research scan reflects cited web evidence available as of ${asOfDate} across ${sourceCount} gathered sources. Markets can reprice quickly around news, liquidity, and macro events, so validate execution levels on your own charts before entering any position.`;
}

function buildNoConclusionReport(input: {
  asOfDate: string;
  focus: string;
  marketScope: DeepResearchMarket;
  sourceCount: number;
  reason: string;
}): DeepResearchReport {
  return {
    generatedAt: new Date().toISOString(),
    asOfDate: input.asOfDate,
    focus: input.focus,
    marketScope: input.marketScope,
    summary: "No confirmed conclusion yet.",
    marketNarrative: input.reason,
    baselinePrinciple:
      "Wait for broader independent confirmation before treating any setup as actionable.",
    operatingPrinciples: [
      "Do not force a trade when independent confirmation is missing.",
      "Prefer explicit uncertainty over unsupported conclusions.",
      "Re-run research only after fresh reporting or official updates improve coverage.",
    ],
    candidates: [],
    disclaimer: buildDisclaimer(input.asOfDate, input.sourceCount),
  };
}

export async function runDeepResearch(input: {
  focus?: unknown;
  marketScope?: unknown;
  limit?: unknown;
  timeframes?: unknown;
}): Promise<DeepResearchReport> {
  const runtime = resolveOpenAIRuntimeConfig();
  if (!hasOpenAIConfig(runtime)) {
    throw new Error("OPENAI_API_KEY is required for deep research.");
  }

  const focus = normalizeFocus(input.focus);
  const marketScope = normalizeMarketScope(input.marketScope);
  const limit = normalizeLimit(input.limit);
  const timeframes = normalizeTimeframes(input.timeframes);
  const asOfDate = new Date().toISOString().slice(0, 10);
  const sources = await fetchDeepResearchSources({
    focus,
    marketScope,
    limit,
    timeframes,
    asOfDate,
  });
  const uniqueHostCount = countUniqueHosts(sources);

  if (
    sources.length < MIN_TOTAL_SOURCES ||
    uniqueHostCount < MIN_CONFIRMATION_SITES
  ) {
    return buildNoConclusionReport({
      asOfDate,
      focus,
      marketScope,
      sourceCount: sources.length,
      reason: `Research found only ${sources.length} citable sources across ${uniqueHostCount} different sites. That does not meet the minimum confirmation threshold of ${MIN_TOTAL_SOURCES} sources across ${MIN_CONFIRMATION_SITES} sites, so no responsible conclusion is being made.`,
    });
  }

  const client = new OpenAI({ apiKey: runtime.openaiApiKey });
  let response = await createDeepResearchResponse(client, runtime.openaiModel, {
    focus,
    marketScope,
    limit,
    timeframes,
    asOfDate,
    sources,
    detail: "full",
    maxOutputTokens: INITIAL_SYNTHESIS_MAX_OUTPUT_TOKENS,
  });
  let parsed = extractStructuredOutput(response, DeepResearchSchema);

  if (!parsed && isMaxOutputTokensIncomplete(response)) {
    response = await createDeepResearchResponse(client, runtime.openaiModel, {
      focus,
      marketScope,
      limit,
      timeframes,
      asOfDate,
      sources,
      detail: "compact",
      maxOutputTokens: RETRY_SYNTHESIS_MAX_OUTPUT_TOKENS,
    });
    parsed = extractStructuredOutput(response, DeepResearchSchema);
  }

  if (!parsed && isMaxOutputTokensIncomplete(response)) {
    response = await createDeepResearchResponse(client, runtime.openaiModel, {
      focus,
      marketScope,
      limit,
      timeframes,
      asOfDate,
      sources,
      detail: "minimal",
      maxOutputTokens: FINAL_SYNTHESIS_MAX_OUTPUT_TOKENS,
    });
    parsed = extractStructuredOutput(response, DeepResearchSchema);
  }

  if (!parsed) {
    logOpenAIResponseDiagnostic("deep_research_unstructured_response", response);
    throw new Error(
      (isMaxOutputTokensIncomplete(response)
        ? "Deep research output was truncated after multiple attempts. Please retry with fewer candidates or fewer timeframes."
        : extractResponseFailureReason(response))
        ?? "Deep research synthesis did not return valid structured output.",
    );
  }

  const candidates: DeepResearchCandidate[] = parsed.candidates
    .slice(0, limit)
    .map((candidate) => ({
      ...candidate,
      symbol: candidate.symbol.trim().toUpperCase(),
      assetName: candidate.assetName.trim(),
      primaryThesis: candidate.primaryThesis.trim(),
      strategicLens: candidate.strategicLens.trim(),
      catalystSummary: candidate.catalystSummary.trim(),
      technicalSummary: candidate.technicalSummary.trim(),
      liquiditySummary: candidate.liquiditySummary.trim(),
      rumorNewsEdge: candidate.rumorNewsEdge.trim(),
      alternativeEdge: candidate.alternativeEdge.trim(),
      keyCatalysts: candidate.keyCatalysts.map((item) => item.trim()).filter(Boolean),
      invalidationSignals: candidate.invalidationSignals
        .map((item) => item.trim())
        .filter(Boolean),
      timeframeSignals: candidate.timeframeSignals
        .filter((signal) => timeframes.includes(signal.timeframe))
        .map((signal) => ({
          ...signal,
          confidence: Number(signal.confidence.toFixed(1)),
          entryZone: signal.entryZone.trim(),
          confirmationTrigger: signal.confirmationTrigger.trim(),
          takeProfitZone: signal.takeProfitZone.trim(),
          stopLossZone: signal.stopLossZone.trim(),
          exitPlan: signal.exitPlan.trim(),
        })),
      entryChecklist: candidate.entryChecklist.map((item) => item.trim()).filter(Boolean),
      exitChecklist: candidate.exitChecklist.map((item) => item.trim()).filter(Boolean),
      supportingSources: buildCandidateSources(candidate.supportingSourceUrls, sources),
    }))
    .filter((candidate) => candidate.timeframeSignals.length > 0)
    .filter(
      (candidate) =>
        candidate.supportingSources.length >= MIN_SUPPORTING_SITES_PER_CANDIDATE,
    );

  const hasConfirmedConclusion = candidates.length > 0;

  return {
    generatedAt: new Date().toISOString(),
    asOfDate,
    focus,
    marketScope,
    summary: hasConfirmedConclusion
      ? parsed.summary.trim()
      : "No confirmed conclusion yet. The current internet and news evidence did not meet the multi-site confirmation threshold required for a tradable setup.",
    marketNarrative: hasConfirmedConclusion
      ? parsed.marketNarrative.trim()
      : "Recent coverage was either too thin, too conflicting, or not independently confirmed across enough sites to support a responsible trade conclusion.",
    baselinePrinciple: parsed.baselinePrinciple.trim(),
    operatingPrinciples: parsed.operatingPrinciples
      .map((item) => item.trim())
      .filter(Boolean)
      .slice(0, 7),
    candidates,
    disclaimer: buildDisclaimer(asOfDate, sources.length),
  };
}

export function isDeepResearchReport(value: unknown): value is DeepResearchReport {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as Partial<DeepResearchReport>;
  return (
    typeof candidate.generatedAt === "string" &&
    typeof candidate.asOfDate === "string" &&
    typeof candidate.focus === "string" &&
    typeof candidate.marketScope === "string" &&
    typeof candidate.summary === "string" &&
    typeof candidate.marketNarrative === "string" &&
    typeof candidate.baselinePrinciple === "string" &&
    Array.isArray(candidate.operatingPrinciples) &&
    Array.isArray(candidate.candidates) &&
    typeof candidate.disclaimer === "string"
  );
}
