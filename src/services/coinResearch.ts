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
  CoinResearchCoverageTopic,
  CoinResearchReport,
  CoinResearchSource,
  PreReleaseCoinCandidate,
  PreReleaseCoinWatchlistReport,
} from "../types/research";

const MAX_WEB_SOURCES = 14;
const MAX_SCRAPED_SOURCES = 10;
const MAX_SOURCES_PER_PROVIDER = 3;
const FETCH_TIMEOUT_MS = 8000;
const INITIAL_SYNTHESIS_MAX_OUTPUT_TOKENS = 2200;
const RETRY_SYNTHESIS_MAX_OUTPUT_TOKENS = 3200;
const FINAL_SYNTHESIS_MAX_OUTPUT_TOKENS = 4200;
const THIRD_PARTY_PROVIDERS = new Set([
  "binance",
  "messari",
  "coingecko",
  "coinmarketcap",
  "coindesk",
  "theblock",
  "decrypt",
  "cryptorank",
  "kucoin",
  "bybit",
  "okx",
  "mexc",
  "gate.io",
  "coinbase",
  "kraken",
]);
const EXPLORER_HOST_KEYWORDS = [
  "etherscan",
  "arbiscan",
  "basescan",
  "bscscan",
  "solscan",
  "polygonscan",
  "snowtrace",
  "tronscan",
  "explorer",
];

type SearchLabel = "official" | "research" | "risk" | "launch";

type SearchTask = {
  label: SearchLabel;
  prompt: string;
};

type SearchCandidate = {
  title: string;
  url: string;
  labels: SearchLabel[];
};

type ScrapedSource = CoinResearchSource & {
  rawText: string;
};

type SynthesisPromptDetail = "full" | "compact" | "minimal";

type CoverageTopicDefinition = {
  id: CoinResearchCoverageTopic["id"];
  label: string;
  critical: boolean;
  keywords: string[];
  documentedWhen: (source: ScrapedSource, projectTokens: string[]) => boolean;
  partialWhen?: (source: ScrapedSource, projectTokens: string[]) => boolean;
};

const CoinResearchSynthesisSchema = z.object({
  marketStage: z.enum(["pre_tge", "pre_listing", "unknown"]),
  investmentReadiness: z.enum([
    "high_conviction_watchlist",
    "selective_speculation",
    "wait_for_more_data",
    "avoid_for_now",
  ]),
  summary: z.string(),
  purchaseGuidance: z.object({
    guidance: z.string(),
    reasons: z.array(z.string()),
  }),
  sellStrategy: z.object({
    baseCase: z.string(),
    profitTakingPlan: z.array(z.string()),
    earlyExitSignals: z.array(z.string()),
  }),
  diligenceChecklist: z.array(z.string()),
  catalysts: z.array(z.string()),
  riskFlags: z.array(z.string()),
});

const CoinResearchJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    marketStage: {
      type: "string",
      enum: ["pre_tge", "pre_listing", "unknown"],
    },
    investmentReadiness: {
      type: "string",
      enum: [
        "high_conviction_watchlist",
        "selective_speculation",
        "wait_for_more_data",
        "avoid_for_now",
      ],
    },
    summary: { type: "string" },
    purchaseGuidance: {
      type: "object",
      additionalProperties: false,
      properties: {
        guidance: { type: "string" },
        reasons: { type: "array", items: { type: "string" } },
      },
      required: ["guidance", "reasons"],
    },
    sellStrategy: {
      type: "object",
      additionalProperties: false,
      properties: {
        baseCase: { type: "string" },
        profitTakingPlan: { type: "array", items: { type: "string" } },
        earlyExitSignals: { type: "array", items: { type: "string" } },
      },
      required: ["baseCase", "profitTakingPlan", "earlyExitSignals"],
    },
    diligenceChecklist: { type: "array", items: { type: "string" } },
    catalysts: { type: "array", items: { type: "string" } },
    riskFlags: { type: "array", items: { type: "string" } },
  },
  required: [
    "marketStage",
    "investmentReadiness",
    "summary",
    "purchaseGuidance",
    "sellStrategy",
    "diligenceChecklist",
    "catalysts",
    "riskFlags",
  ],
} as const;

const PreReleaseWatchlistSchema = z.object({
  summary: z.string(),
  candidates: z.array(
    z.object({
      project: z.string(),
      symbol: z.string().nullable(),
      stage: z.enum([
        "pre_tge",
        "pre_listing",
        "launchpad_or_premarket",
        "early_access_watchlist",
      ]),
      whyItIsOnTheList: z.string(),
      statusNote: z.string(),
      keyCatalysts: z.array(z.string()),
      keyRisks: z.array(z.string()),
      supportingSourceUrls: z.array(z.string()),
    }),
  ).min(1).max(10),
});

const PreReleaseWatchlistJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    summary: { type: "string" },
    candidates: {
      type: "array",
      minItems: 1,
      maxItems: 10,
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          project: { type: "string" },
          symbol: { type: ["string", "null"] },
          stage: {
            type: "string",
            enum: [
              "pre_tge",
              "pre_listing",
              "launchpad_or_premarket",
              "early_access_watchlist",
            ],
          },
          whyItIsOnTheList: { type: "string" },
          statusNote: { type: "string" },
          keyCatalysts: { type: "array", items: { type: "string" } },
          keyRisks: { type: "array", items: { type: "string" } },
          supportingSourceUrls: { type: "array", items: { type: "string" } },
        },
        required: [
          "project",
          "symbol",
          "stage",
          "whyItIsOnTheList",
          "statusNote",
          "keyCatalysts",
          "keyRisks",
          "supportingSourceUrls",
        ],
      },
    },
  },
  required: ["summary", "candidates"],
} as const;

function normalizeProject(input: unknown): string {
  if (typeof input !== "string" || !input.trim()) {
    throw new Error("project is required.");
  }

  const normalized = input.trim().replace(/\s+/g, " ");
  if (normalized.length < 2 || normalized.length > 120) {
    throw new Error("project must be between 2 and 120 characters.");
  }

  return normalized;
}

function normalizeOptionalFocus(input: unknown): string {
  if (typeof input !== "string") {
    return "";
  }

  const normalized = input.trim().replace(/\s+/g, " ");
  if (!normalized) {
    return "";
  }

  if (normalized.length > 120) {
    throw new Error("focus must be 120 characters or fewer.");
  }

  return normalized;
}

function normalizeWatchlistLimit(input: unknown): number {
  if (input == null || input === "") {
    return 8;
  }

  const parsed = Number(input);
  if (!Number.isInteger(parsed) || parsed < 3 || parsed > 10) {
    throw new Error("limit must be an integer between 3 and 10.");
  }

  return parsed;
}

function tokenizeProject(project: string): string[] {
  return Array.from(
    new Set(
      project
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .map((token) => token.trim())
        .filter((token) => token.length >= 3),
    ),
  );
}

function buildSearchTasks(project: string): SearchTask[] {
  return [
    {
      label: "official",
      prompt: [
        `Find the official website, docs, whitepaper, litepaper, roadmap, tokenomics, and blog pages for the crypto project or token "${project}".`,
        "Prioritize primary project sources and return only citable web results.",
      ].join("\n"),
    },
    {
      label: "research",
      prompt: [
        `Find reputable third-party research for the crypto project or token "${project}".`,
        "Prioritize Binance Research, Messari, CoinGecko, CoinMarketCap, CoinDesk, The Block, Decrypt, and exchange research desks when relevant.",
        "Return only citable web results.",
      ].join("\n"),
    },
    {
      label: "risk",
      prompt: [
        `Find evidence about "${project}" tokenomics, supply, allocations, vesting, unlock schedule, contract addresses, audits, founders, team, funding rounds, and investors.`,
        "Prioritize primary sources, reputable security firms, explorers, and well-sourced reporting.",
        "Return only citable web results.",
      ].join("\n"),
    },
    {
      label: "launch",
      prompt: [
        `Find launch, TGE, mainnet, roadmap milestone, partnership, and exchange listing or launchpool announcements related to "${project}".`,
        "Prioritize official announcements and exchange notices.",
        "Return only citable web results.",
      ].join("\n"),
    },
  ];
}

function buildPreReleaseWatchlistSearchTasks(
  focus: string,
  asOfDate: string,
): SearchTask[] {
  const focusClause = focus
    ? `Focus especially on ${focus}.`
    : "Cover a broad mix of major sectors instead of only one niche.";

  return [
    {
      label: "launch",
      prompt: [
        `Today is ${asOfDate}. Find recent citable sources about upcoming crypto token launches, TGEs, launchpads, launchpools, and pre-market tokens that still appear early as of ${asOfDate}.`,
        focusClause,
        "Prioritize projects that are pre-TGE, pre-listing, launchpool-only, or otherwise still early before broad exchange discovery.",
        "Exclude tokens that are already clearly broadly listed unless the source explicitly frames them as newly launching.",
      ].join("\n"),
    },
    {
      label: "research",
      prompt: [
        `Today is ${asOfDate}. Find reputable research and market coverage on upcoming or newly emerging crypto projects that traders are watching before broad listing attention.`,
        focusClause,
        "Prioritize Messari, Binance Research, CoinGecko, CoinMarketCap, CryptoRank, CoinDesk, The Block, Decrypt, and exchange research desks.",
        "Return only citable web results.",
      ].join("\n"),
    },
    {
      label: "official",
      prompt: [
        `Today is ${asOfDate}. Find official project announcements, blogs, docs, roadmaps, and launch updates for crypto projects that are preparing for token launches, listings, or exchange launch programs.`,
        focusClause,
        "Return only citable web results.",
      ].join("\n"),
    },
    {
      label: "risk",
      prompt: [
        `Today is ${asOfDate}. Find evidence on tokenomics, funding, audits, unlock schedules, and team/backer quality for upcoming crypto projects that are still in an early access or pre-listing phase.`,
        focusClause,
        "Prioritize primary sources, reputable research desks, and well-sourced reporting.",
        "Return only citable web results.",
      ].join("\n"),
    },
  ];
}

function detectProvider(url: string): string {
  try {
    const hostname = new URL(url).hostname.toLowerCase();
    if (hostname.includes("binance")) return "binance";
    if (hostname.includes("messari")) return "messari";
    if (hostname.includes("coingecko")) return "coingecko";
    if (hostname.includes("coinmarketcap")) return "coinmarketcap";
    if (hostname.includes("coindesk")) return "coindesk";
    if (hostname.includes("theblock")) return "theblock";
    if (hostname.includes("decrypt")) return "decrypt";
    if (hostname.includes("cryptorank")) return "cryptorank";
    if (hostname.includes("coinbase")) return "coinbase";
    if (hostname.includes("kraken")) return "kraken";
    if (hostname.includes("bybit")) return "bybit";
    if (hostname.includes("okx")) return "okx";
    if (hostname.includes("kucoin")) return "kucoin";
    if (hostname.includes("mexc")) return "mexc";
    if (hostname.includes("gate.io")) return "gate.io";
    return hostname.replace(/^www\./, "");
  } catch {
    return "web";
  }
}

function normalizeSourceUrl(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (/^(utm_|ref|source|si)$/i.test(key)) {
        parsed.searchParams.delete(key);
      }
    }
    return parsed.toString().replace(/\/$/, "");
  } catch {
    return url.trim();
  }
}

function cleanText(value: string): string {
  return value
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

function extractMeta(html: string, pattern: RegExp): string | null {
  const match = html.match(pattern);
  return match?.[1]?.trim() || null;
}

function shorten(text: string, maxLength: number): string {
  if (text.length <= maxLength) {
    return text;
  }

  return `${text.slice(0, Math.max(0, maxLength - 3)).trim()}...`;
}

function parsePossibleDate(value: string | null): string | null {
  if (!value) {
    return null;
  }

  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) {
    return null;
  }

  return new Date(parsed).toISOString();
}

function extractPublishedAt(html: string): string | null {
  const candidates = [
    extractMeta(html, /<meta[^>]+property=["']article:published_time["'][^>]+content=["']([^"']+)["']/i),
    extractMeta(html, /<meta[^>]+property=["']og:published_time["'][^>]+content=["']([^"']+)["']/i),
    extractMeta(html, /<meta[^>]+name=["']pubdate["'][^>]+content=["']([^"']+)["']/i),
    extractMeta(html, /<meta[^>]+name=["']publishdate["'][^>]+content=["']([^"']+)["']/i),
    extractMeta(html, /<time[^>]+datetime=["']([^"']+)["']/i),
    extractMeta(html, /"datePublished"\s*:\s*"([^"]+)"/i),
  ];

  for (const candidate of candidates) {
    const normalized = parsePossibleDate(candidate);
    if (normalized) {
      return normalized;
    }
  }

  return null;
}

function sourceText(source: ScrapedSource): string {
  return `${source.title}\n${source.snippet}\n${source.rawText}`.toLowerCase();
}

function sourceUrlText(source: ScrapedSource): string {
  return `${source.title}\n${source.url}\n${source.snippet}`.toLowerCase();
}

function includesAny(text: string, keywords: string[]): boolean {
  return keywords.some((keyword) => text.includes(keyword));
}

function isLikelyPrimaryProjectSource(source: { title: string; url: string }, projectTokens: string[]): boolean {
  const combined = `${source.title} ${source.url}`.toLowerCase();
  const provider = detectProvider(source.url);
  const hasProjectToken = projectTokens.some((token) => combined.includes(token));

  if (!hasProjectToken) {
    return false;
  }

  if (THIRD_PARTY_PROVIDERS.has(provider)) {
    return false;
  }

  return /docs|whitepaper|litepaper|roadmap|blog|foundation|official|tokenomics/.test(combined);
}

function scoreSearchCandidate(candidate: SearchCandidate, projectTokens: string[]): number {
  const provider = detectProvider(candidate.url);
  const combined = `${candidate.title} ${candidate.url}`.toLowerCase();
  let score = 0;

  for (const label of candidate.labels) {
    if (label === "official") score += 40;
    if (label === "risk") score += 28;
    if (label === "research") score += 22;
    if (label === "launch") score += 16;
  }

  if (isLikelyPrimaryProjectSource(candidate, projectTokens)) {
    score += 35;
  }

  if (THIRD_PARTY_PROVIDERS.has(provider)) {
    score += 18;
  }

  if (includesAny(combined, ["tokenomics", "whitepaper", "litepaper", "docs", "roadmap"])) {
    score += 18;
  }

  if (includesAny(combined, ["vesting", "unlock", "audit", "contract", "address", "investor", "funding"])) {
    score += 16;
  }

  if (EXPLORER_HOST_KEYWORDS.some((keyword) => provider.includes(keyword))) {
    score += 14;
  }

  return score;
}

async function runSearchTask(
  client: OpenAI,
  model: string,
  task: SearchTask,
): Promise<SearchCandidate[]> {
  const response = await client.responses.create({
    model,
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
        content: "Use web search to find recent and reputable cited sources. Do not invent sources.",
      },
      {
        role: "user",
        content: task.prompt,
      },
    ],
  });

  return extractWebSearchSources(response)
    .filter((source) => /^https?:\/\//i.test(source.url))
    .map((source) => ({
      title: source.title,
      url: source.url,
      labels: [task.label],
    }));
}

function mergeSearchCandidates(
  projectTokens: string[],
  candidates: SearchCandidate[],
): SearchCandidate[] {
  const merged = new Map<string, SearchCandidate>();

  for (const candidate of candidates) {
    const normalizedUrl = normalizeSourceUrl(candidate.url);
    const existing = merged.get(normalizedUrl);
    if (existing) {
      existing.labels = Array.from(new Set([...existing.labels, ...candidate.labels]));
      if (candidate.title.length > existing.title.length) {
        existing.title = candidate.title;
      }
      continue;
    }

    merged.set(normalizedUrl, {
      title: candidate.title,
      url: normalizedUrl,
      labels: [...candidate.labels],
    });
  }

  const selected: SearchCandidate[] = [];
  const providerCounts = new Map<string, number>();

  for (const candidate of Array.from(merged.values()).sort((left, right) => {
    return scoreSearchCandidate(right, projectTokens) - scoreSearchCandidate(left, projectTokens);
  })) {
    const provider = detectProvider(candidate.url);
    const count = providerCounts.get(provider) ?? 0;
    if (count >= MAX_SOURCES_PER_PROVIDER) {
      continue;
    }

    providerCounts.set(provider, count + 1);
    selected.push(candidate);

    if (selected.length >= MAX_WEB_SOURCES) {
      break;
    }
  }

  return selected;
}

async function scrapeSource(source: SearchCandidate): Promise<ScrapedSource> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const response = await fetch(source.url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "CandleOracleResearchBot/1.0 (+https://candleoracle.local)",
        Accept: "text/html,application/xhtml+xml",
      },
      cache: "no-store",
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const contentType = response.headers.get("content-type") ?? "";
    if (!/text\/html|application\/xhtml\+xml/i.test(contentType)) {
      return {
        provider: detectProvider(source.url),
        title: source.title,
        url: source.url,
        snippet: shorten(source.title, 320),
        publishedAt: null,
        scraped: false,
        rawText: "",
      };
    }

    const html = await response.text();
    const text = cleanText(html);
    const title =
      extractMeta(html, /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)
      ?? extractMeta(html, /<title>([^<]+)<\/title>/i)
      ?? source.title;
    const snippet = shorten(
      extractMeta(html, /<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i)
        ?? extractMeta(html, /<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i)
        ?? text,
      360,
    );

    return {
      provider: detectProvider(source.url),
      title: shorten(title, 180),
      url: source.url,
      snippet,
      publishedAt: extractPublishedAt(html),
      scraped: true,
      rawText: shorten(text, 7000),
    };
  } catch {
    return {
      provider: detectProvider(source.url),
      title: source.title,
      url: source.url,
      snippet: shorten(source.title, 320),
      publishedAt: null,
      scraped: false,
      rawText: "",
    };
  } finally {
    clearTimeout(timeout);
  }
}

const COVERAGE_TOPICS: CoverageTopicDefinition[] = [
  {
    id: "official_docs",
    label: "Official docs",
    critical: true,
    keywords: ["docs", "whitepaper", "litepaper", "roadmap", "blog", "foundation"],
    documentedWhen: (source, projectTokens) => isLikelyPrimaryProjectSource(source, projectTokens),
    partialWhen: (source) => includesAny(sourceUrlText(source), ["docs", "whitepaper", "litepaper", "roadmap"]),
  },
  {
    id: "on_chain_contract",
    label: "On-chain contract",
    critical: true,
    keywords: ["contract address", "token address", "0x", "solscan", "etherscan", "basescan", "arbiscan"],
    documentedWhen: (source) => {
      const text = sourceText(source);
      return /\b0x[a-f0-9]{10,}\b/.test(text)
        || includesAny(text, ["contract address", "token address", "solscan", "etherscan", "basescan", "arbiscan"]);
    },
    partialWhen: (source) => EXPLORER_HOST_KEYWORDS.some((keyword) => source.provider.includes(keyword)),
  },
  {
    id: "tokenomics",
    label: "Tokenomics",
    critical: true,
    keywords: ["tokenomics", "total supply", "circulating supply", "allocation", "distribution", "fdv"],
    documentedWhen: (source) => includesAny(sourceText(source), ["tokenomics", "total supply", "circulating supply", "allocation", "distribution"]),
    partialWhen: (source) => includesAny(sourceUrlText(source), ["tokenomics", "supply", "allocation"]),
  },
  {
    id: "vesting_unlocks",
    label: "Vesting and unlocks",
    critical: true,
    keywords: ["vesting", "unlock", "cliff", "release schedule", "emissions"],
    documentedWhen: (source) => includesAny(sourceText(source), ["vesting", "unlock", "cliff", "release schedule", "token unlock"]),
    partialWhen: (source) => includesAny(sourceUrlText(source), ["vesting", "unlock"]),
  },
  {
    id: "team_identity",
    label: "Team identity",
    critical: true,
    keywords: ["founder", "co-founder", "team", "ceo", "linkedin", "background"],
    documentedWhen: (source) => includesAny(sourceText(source), ["founder", "co-founder", "team", "ceo", "chief executive", "background"]),
    partialWhen: (source) => includesAny(sourceUrlText(source), ["team", "founder"]),
  },
  {
    id: "funding_backers",
    label: "Funding and backers",
    critical: false,
    keywords: ["funding", "raised", "investors", "backed by", "seed", "series"],
    documentedWhen: (source) => includesAny(sourceText(source), ["funding", "raised", "investors", "backed by", "seed round", "series a"]),
    partialWhen: (source) => includesAny(sourceUrlText(source), ["funding", "investor", "raised"]),
  },
  {
    id: "audits_security",
    label: "Audits and security",
    critical: true,
    keywords: ["audit", "audited", "security review", "certik", "zellic", "trail of bits", "sherlock"],
    documentedWhen: (source) => includesAny(sourceText(source), ["audit", "audited", "security review", "certik", "zellic", "trail of bits", "sherlock"]),
    partialWhen: (source) => includesAny(sourceUrlText(source), ["audit", "security"]),
  },
  {
    id: "roadmap_catalysts",
    label: "Roadmap and catalysts",
    critical: false,
    keywords: ["roadmap", "mainnet", "testnet", "launch", "milestone", "partnership", "airdrop"],
    documentedWhen: (source) => includesAny(sourceText(source), ["roadmap", "mainnet", "testnet", "launch", "milestone", "partnership", "airdrop"]),
    partialWhen: (source) => includesAny(sourceUrlText(source), ["roadmap", "launch", "listing", "mainnet", "testnet"]),
  },
  {
    id: "exchange_access",
    label: "Exchange access",
    critical: false,
    keywords: ["listing", "launchpool", "launchpad", "binance", "coinbase", "kraken", "bybit", "okx"],
    documentedWhen: (source) => includesAny(sourceText(source), ["listing", "launchpool", "launchpad", "binance", "coinbase", "kraken", "bybit", "okx"]),
    partialWhen: (source) => includesAny(sourceUrlText(source), ["listing", "launchpool", "launchpad"]),
  },
];

function evaluateCoverageTopic(
  definition: CoverageTopicDefinition,
  sources: ScrapedSource[],
  projectTokens: string[],
): CoinResearchCoverageTopic {
  const documentedMatches: ScrapedSource[] = [];
  const partialMatches: ScrapedSource[] = [];

  for (const source of sources) {
    if (definition.documentedWhen(source, projectTokens)) {
      documentedMatches.push(source);
      continue;
    }

    if (definition.partialWhen?.(source, projectTokens)) {
      partialMatches.push(source);
      continue;
    }

    const urlText = sourceUrlText(source);
    if (includesAny(urlText, definition.keywords)) {
      partialMatches.push(source);
    }
  }

  const supporting = (documentedMatches.length > 0 ? documentedMatches : partialMatches)
    .slice(0, 3)
    .map((source) => `${source.provider}: ${source.title}`);

  if (documentedMatches.length > 0) {
    return {
      id: definition.id,
      label: definition.label,
      status: "documented",
      detail: `Direct evidence found in ${supporting.join("; ")}.`,
      supportingSources: supporting,
    };
  }

  if (partialMatches.length > 0) {
    return {
      id: definition.id,
      label: definition.label,
      status: "partial",
      detail: `Only limited mentions were found in ${supporting.join("; ")}. Confirm this area with a primary source before acting.`,
      supportingSources: supporting,
    };
  }

  return {
    id: definition.id,
    label: definition.label,
    status: "not_found",
    detail: `No direct evidence for ${definition.label.toLowerCase()} was found in the current cited source set.`,
    supportingSources: [],
  };
}

function buildCoverageByTopic(project: string, sources: ScrapedSource[]): CoinResearchCoverageTopic[] {
  const projectTokens = tokenizeProject(project);
  return COVERAGE_TOPICS.map((definition) => evaluateCoverageTopic(definition, sources, projectTokens));
}

function buildCoverageSnapshot(topics: CoinResearchCoverageTopic[]): string {
  return topics
    .map((topic) => `- ${topic.label}: ${topic.status}. ${topic.detail}`)
    .join("\n");
}

function buildResearchDisclaimer(
  sourceCount: number,
  coverageByTopic: CoinResearchCoverageTopic[],
): string {
  const unresolved = coverageByTopic
    .filter((topic) => topic.status !== "documented" && COVERAGE_TOPICS.find((entry) => entry.id === topic.id)?.critical)
    .map((topic) => topic.label.toLowerCase());

  if (unresolved.length === 0) {
    return `This memo is based on ${sourceCount} cited web sources gathered for the current run. Higher-confidence areas were documented directly in the evidence bundle, but you should still verify execution-sensitive details like listings and unlock timing before buying.`;
  }

  return `This memo is based on ${sourceCount} cited web sources gathered for the current run. Confidence is limited where critical diligence items remain unresolved or only partially documented: ${unresolved.join(", ")}. Treat any claim outside the cited evidence as unverified until you confirm it from primary project, exchange, or security documentation.`;
}

function buildSynthesisPrompt(
  project: string,
  sources: ScrapedSource[],
  coverageByTopic: CoinResearchCoverageTopic[],
  detail: SynthesisPromptDetail = "full",
): string {
  const sourceLimit = detail === "full" ? sources.length : detail === "compact" ? 5 : 3;
  const bodyLimit = detail === "full" ? 5000 : detail === "compact" ? 1400 : 500;
  const listLimitInstruction = detail === "full"
    ? "Keep every field concise and use no more than 4 items per list unless the evidence truly requires it."
    : detail === "compact"
      ? "Keep every field short. Use 2 to 4 items per list and avoid repeating the same evidence."
      : "Be extremely concise. Use 2 to 3 items per list and short phrases wherever possible.";
  const sourceLines = sources.slice(0, sourceLimit).map((source, index) => [
    `Source ${index + 1}: ${source.title}`,
    `Provider: ${source.provider}`,
    `URL: ${source.url}`,
    `Published at: ${source.publishedAt ?? "unknown"}`,
    `Snippet: ${source.snippet}`,
    `Scraped: ${source.scraped ? "yes" : "no"}`,
    `Body extract: ${shorten(source.rawText || "Not available.", bodyLimit)}`,
  ].join("\n"));

  return [
    `You are preparing a pre-listing coin research memo for "${project}".`,
    "Base the memo only on the evidence bundle below, but do not default to a generic limitation warning.",
    "Instead, use the coverage snapshot to name which diligence areas are documented, partially documented, or unresolved.",
    "Do not invent funding, tokenomics, dates, vesting schedules, exchange listings, audits, or performance claims.",
    "The user wants help deciding whether the project is worth buying before broader listing attention and what a disciplined sell plan could look like.",
    "If the evidence is thin, downgrade readiness and explain why plainly.",
    "For the sell plan, prefer conditional triggers such as TGE pop, first major listing, token unlock pressure, failed roadmap delivery, or volume fade rather than fake certainty.",
    listLimitInstruction,
    "",
    "Coverage snapshot:",
    buildCoverageSnapshot(coverageByTopic),
    "",
    ...sourceLines,
  ].join("\n");
}

async function createCoinResearchResponse(
  client: OpenAI,
  model: string,
  project: string,
  sources: ScrapedSource[],
  coverageByTopic: CoinResearchCoverageTopic[],
  detail: SynthesisPromptDetail,
  maxOutputTokens: number,
): Promise<unknown> {
  return client.responses.create({
    model,
    service_tier: "flex",
    reasoning: { effort: detail === "full" ? "low" : "minimal" },
    input: [
      {
        role: "system",
        content: "Produce structured research from the provided evidence bundle. Be conservative, explicit about uncertainty, and distinguish between documented evidence and missing information.",
      },
      {
        role: "user",
        content: buildSynthesisPrompt(project, sources, coverageByTopic, detail),
      },
    ],
    max_output_tokens: maxOutputTokens,
    text: {
      format: {
        type: "json_schema",
        name: "coin_research_report",
        strict: true,
        schema: CoinResearchJsonSchema,
      },
    },
  } as never);
}

async function fetchWebSources(project: string): Promise<ScrapedSource[]> {
  const runtime = resolveOpenAIRuntimeConfig();
  if (!hasOpenAIConfig(runtime)) {
    throw new Error("OPENAI_API_KEY is required for coin research web discovery.");
  }

  const client = new OpenAI({ apiKey: runtime.openaiApiKey });
  const tasks = buildSearchTasks(project);
  const settled = await Promise.allSettled(
    tasks.map((task) => runSearchTask(client, runtime.openaiNewsModel, task)),
  );

  const candidates: SearchCandidate[] = [];

  for (const result of settled) {
    if (result.status === "fulfilled") {
      candidates.push(...result.value);
    }
  }

  const rankedSources = mergeSearchCandidates(tokenizeProject(project), candidates);
  if (rankedSources.length === 0) {
    throw new Error("No citable sources were returned for the project.");
  }

  return Promise.all(
    rankedSources.slice(0, MAX_SCRAPED_SOURCES).map((source) => scrapeSource(source)),
  );
}

async function fetchPreReleaseWatchlistSources(
  focus: string,
  asOfDate: string,
): Promise<ScrapedSource[]> {
  const runtime = resolveOpenAIRuntimeConfig();
  if (!hasOpenAIConfig(runtime)) {
    throw new Error("OPENAI_API_KEY is required for pre-release coin discovery.");
  }

  const client = new OpenAI({ apiKey: runtime.openaiApiKey });
  const tasks = buildPreReleaseWatchlistSearchTasks(focus, asOfDate);
  const settled = await Promise.allSettled(
    tasks.map((task) => runSearchTask(client, runtime.openaiNewsModel, task)),
  );

  const candidates: SearchCandidate[] = [];

  for (const result of settled) {
    if (result.status === "fulfilled") {
      candidates.push(...result.value);
    }
  }

  const rankedSources = mergeSearchCandidates(
    focus ? tokenizeProject(focus) : [],
    candidates,
  );
  if (rankedSources.length === 0) {
    throw new Error("No citable pre-release project sources were returned.");
  }

  return Promise.all(
    rankedSources.slice(0, MAX_SCRAPED_SOURCES).map((source) => scrapeSource(source)),
  );
}

function buildPreReleaseWatchlistPrompt(args: {
  focus: string;
  limit: number;
  asOfDate: string;
  sources: ScrapedSource[];
}): string {
  const focusLabel = args.focus || "all sectors";
  const sourceLines = args.sources.map((source, index) => [
    `Source ${index + 1}: ${source.title}`,
    `Provider: ${source.provider}`,
    `URL: ${source.url}`,
    `Published at: ${source.publishedAt ?? "unknown"}`,
    `Snippet: ${source.snippet}`,
    `Scraped: ${source.scraped ? "yes" : "no"}`,
    `Body extract: ${shorten(source.rawText || "Not available.", 2000)}`,
  ].join("\n"));

  return [
    `Today is ${args.asOfDate}. Build a watchlist of up to ${args.limit} crypto projects that still appear early as of ${args.asOfDate}.`,
    `Sector focus: ${focusLabel}.`,
    "Target projects that fit at least one of these buckets: pre-TGE, pre-listing, launchpad/launchpool or pre-market access, or an early-access watchlist before broad exchange discovery.",
    "Exclude projects that are already obviously mature and broadly listed unless the evidence explicitly shows a brand-new token launch phase.",
    "Use only the evidence bundle below. Do not invent tickers, launch dates, exchange relationships, funding details, or catalysts.",
    "For each candidate, keep the thesis practical: why it is early, what could unlock attention next, and what could go wrong.",
    "The status note should state the most important stage caveat plainly, using exact timing only when the evidence supports it.",
    "Each candidate must include 1 to 4 supporting source URLs copied exactly from the evidence bundle.",
    "",
    ...sourceLines,
  ].join("\n");
}

async function createPreReleaseWatchlistResponse(
  client: OpenAI,
  model: string,
  args: {
    focus: string;
    limit: number;
    asOfDate: string;
    sources: ScrapedSource[];
  },
): Promise<unknown> {
  return client.responses.create({
    model,
    service_tier: "flex",
    reasoning: { effort: "low" },
    input: [
      {
        role: "system",
        content: "Produce a conservative early-project crypto watchlist from cited web evidence only. Be explicit about uncertainty and current stage.",
      },
      {
        role: "user",
        content: buildPreReleaseWatchlistPrompt(args),
      },
    ],
    max_output_tokens: 3600,
    text: {
      format: {
        type: "json_schema",
        name: "pre_release_coin_watchlist",
        strict: true,
        schema: PreReleaseWatchlistJsonSchema,
      },
    },
  } as never);
}

function buildCandidateSourceHighlights(
  project: string,
  supportingSourceUrls: string[],
  sources: CoinResearchSource[],
): CoinResearchSource[] {
  const normalizedSources = new Map(
    sources.map((source) => [normalizeSourceUrl(source.url), source] as const),
  );
  const selected: CoinResearchSource[] = [];

  for (const url of supportingSourceUrls) {
    const matched = normalizedSources.get(normalizeSourceUrl(url));
    if (matched && !selected.some((source) => source.url === matched.url)) {
      selected.push(matched);
    }
  }

  if (selected.length > 0) {
    return selected.slice(0, 3);
  }

  const projectTokens = tokenizeProject(project);
  return sources
    .filter((source) => {
      const text = `${source.title} ${source.snippet} ${source.url}`.toLowerCase();
      return projectTokens.some((token) => text.includes(token));
    })
    .slice(0, 3);
}

function buildPreReleaseDisclaimer(
  asOfDate: string,
  sourceCount: number,
): string {
  return `This watchlist reflects cited web evidence available as of ${asOfDate} from ${sourceCount} gathered sources. Early-stage crypto projects change quickly, so recheck listing status, launch timing, unlocks, and access rules before committing capital.`;
}

export async function researchCoin(input: {
  project?: unknown;
}): Promise<CoinResearchReport> {
  const project = normalizeProject(input.project);
  const runtime = resolveOpenAIRuntimeConfig();

  if (!hasOpenAIConfig(runtime)) {
    throw new Error("OPENAI_API_KEY is required for coin research.");
  }

  const sources = await fetchWebSources(project);
  const coverageByTopic = buildCoverageByTopic(project, sources);
  const client = new OpenAI({ apiKey: runtime.openaiApiKey });
  let response = await createCoinResearchResponse(
    client,
    runtime.openaiModel,
    project,
    sources,
    coverageByTopic,
    "full",
    INITIAL_SYNTHESIS_MAX_OUTPUT_TOKENS,
  );
  let parsed = extractStructuredOutput(response, CoinResearchSynthesisSchema);

  if (!parsed && isMaxOutputTokensIncomplete(response)) {
    response = await createCoinResearchResponse(
      client,
      runtime.openaiModel,
      project,
      sources,
      coverageByTopic,
      "compact",
      RETRY_SYNTHESIS_MAX_OUTPUT_TOKENS,
    );
    parsed = extractStructuredOutput(response, CoinResearchSynthesisSchema);
  }

  if (!parsed && isMaxOutputTokensIncomplete(response)) {
    response = await createCoinResearchResponse(
      client,
      runtime.openaiModel,
      project,
      sources,
      coverageByTopic,
      "minimal",
      FINAL_SYNTHESIS_MAX_OUTPUT_TOKENS,
    );
    parsed = extractStructuredOutput(response, CoinResearchSynthesisSchema);
  }

  if (!parsed) {
    logOpenAIResponseDiagnostic("coin_research_unstructured_response", response);
    const failureReason =
      (isMaxOutputTokensIncomplete(response)
        ? "Coin research output was truncated after multiple attempts. Please retry or narrow the project name."
        : extractResponseFailureReason(response))
      ?? "Coin research synthesis did not return valid structured output.";
    throw new Error(failureReason);
  }

  const normalizedSources: CoinResearchSource[] = sources.map((source) => ({
    provider: source.provider,
    title: source.title,
    url: source.url,
    snippet: source.snippet,
    publishedAt: source.publishedAt ?? null,
    scraped: source.scraped,
  }));

  const binanceResearchReferenced = normalizedSources.some((source) =>
    source.provider.includes("binance"),
  );
  const reputableSources = Array.from(new Set(normalizedSources.map((source) => source.provider))).slice(0, 10);
  const missingCriticalItems = coverageByTopic
    .filter((topic) => topic.status !== "documented" && COVERAGE_TOPICS.find((entry) => entry.id === topic.id)?.critical)
    .map((topic) => topic.label);

  return {
    ...parsed,
    project,
    generatedAt: new Date().toISOString(),
    sourceCoverage: {
      totalSources: normalizedSources.length,
      scrapedSources: normalizedSources.filter((source) => source.scraped).length,
      binanceResearchReferenced,
      reputableSources,
      coverageByTopic,
      missingCriticalItems,
    },
    sourceHighlights: normalizedSources,
    disclaimer: buildResearchDisclaimer(normalizedSources.length, coverageByTopic),
  };
}

export async function findPreReleaseCoins(input: {
  focus?: unknown;
  limit?: unknown;
}): Promise<PreReleaseCoinWatchlistReport> {
  const runtime = resolveOpenAIRuntimeConfig();
  if (!hasOpenAIConfig(runtime)) {
    throw new Error("OPENAI_API_KEY is required for pre-release coin discovery.");
  }

  const focus = normalizeOptionalFocus(input.focus);
  const limit = normalizeWatchlistLimit(input.limit);
  const asOfDate = new Date().toISOString().slice(0, 10);
  const sources = await fetchPreReleaseWatchlistSources(focus, asOfDate);
  const normalizedSources: CoinResearchSource[] = sources.map((source) => ({
    provider: source.provider,
    title: source.title,
    url: source.url,
    snippet: source.snippet,
    publishedAt: source.publishedAt ?? null,
    scraped: source.scraped,
  }));
  const client = new OpenAI({ apiKey: runtime.openaiApiKey });
  const response = await createPreReleaseWatchlistResponse(
    client,
    runtime.openaiModel,
    { focus, limit, asOfDate, sources },
  );
  const parsed = extractStructuredOutput(response, PreReleaseWatchlistSchema);

  if (!parsed) {
    logOpenAIResponseDiagnostic("pre_release_watchlist_unstructured_response", response);
    const failureReason =
      extractResponseFailureReason(response)
      ?? "Pre-release coin watchlist synthesis did not return valid structured output.";
    throw new Error(failureReason);
  }

  const candidates: PreReleaseCoinCandidate[] = parsed.candidates
    .slice(0, limit)
    .map((candidate) => ({
      project: candidate.project.trim(),
      symbol: candidate.symbol?.trim() || null,
      stage: candidate.stage,
      whyItIsOnTheList: candidate.whyItIsOnTheList.trim(),
      statusNote: candidate.statusNote.trim(),
      keyCatalysts: candidate.keyCatalysts.map((item) => item.trim()).filter(Boolean).slice(0, 4),
      keyRisks: candidate.keyRisks.map((item) => item.trim()).filter(Boolean).slice(0, 4),
      sourceHighlights: buildCandidateSourceHighlights(
        candidate.project,
        candidate.supportingSourceUrls,
        normalizedSources,
      ),
    }))
    .filter((candidate) => candidate.project && candidate.sourceHighlights.length > 0);

  if (candidates.length === 0) {
    throw new Error("No watchlist candidates with citable supporting sources were produced.");
  }

  return {
    generatedAt: new Date().toISOString(),
    asOfDate,
    focus: focus || "All sectors",
    summary: parsed.summary.trim(),
    candidates,
    disclaimer: buildPreReleaseDisclaimer(asOfDate, normalizedSources.length),
  };
}
