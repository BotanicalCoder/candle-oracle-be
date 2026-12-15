/**
 * File Overview: src/tools/news.ts
 * What: Retrieves web-backed news context for an asset using OpenAI Responses web search and follow-up research synthesis.
 * Why: Gives the analysis pipeline current event context without relying on placeholder summaries.
 * How: Runs a required web search, gathers citable evidence from returned sources, and synthesizes a research-backed summary before conclusions are used downstream.
 */

import OpenAI from 'openai';
import type { ResponseCreateParamsNonStreaming } from 'openai/resources/responses/responses';
import { z } from 'zod';

import {
  featureFlags,
  hasOpenAIConfig,
  resolveOpenAIRuntimeConfig,
} from '../config';
import type {
  AssetMarket,
  NewsContext,
  SourceNote,
} from '../types/analysis';
import {
  extractResponseFailureReason,
  extractStructuredOutput,
  extractWebSearchSources,
  logOpenAIResponseDiagnostic,
  type OpenAIWebSource,
} from '../agents/openAIResponses';

const MAX_NEWS_SOURCES = 5;
const MAX_RESEARCHED_SOURCES = 4;
const MAX_NEWS_ATTEMPTS = 3;
const FETCH_TIMEOUT_MS = 7000;
const MAX_SOURCE_TEXT_LENGTH = 2400;
const PREFERRED_FOREX_NEWS_DOMAIN = 'forexfactory.com';
const PREFERRED_CRYPTO_NEWS_SOURCES = 'Binance News and Binance Research';

const NewsResearchSchema = z.object({
  executiveSummary: z.string(),
  catalystRisk: z.enum(['none', 'low', 'moderate', 'high']),
  directionalBias: z.enum(['bullish', 'bearish', 'mixed', 'neutral']),
  confidence: z.enum(['low', 'moderate', 'high']),
  keyCatalysts: z.array(z.string()).max(4),
  keyRisks: z.array(z.string()).max(4),
  conclusion: z.string(),
});

const NewsResearchJsonSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    executiveSummary: { type: 'string' },
    catalystRisk: {
      type: 'string',
      enum: ['none', 'low', 'moderate', 'high'],
    },
    directionalBias: {
      type: 'string',
      enum: ['bullish', 'bearish', 'mixed', 'neutral'],
    },
    confidence: {
      type: 'string',
      enum: ['low', 'moderate', 'high'],
    },
    keyCatalysts: {
      type: 'array',
      maxItems: 4,
      items: { type: 'string' },
    },
    keyRisks: {
      type: 'array',
      maxItems: 4,
      items: { type: 'string' },
    },
    conclusion: { type: 'string' },
  },
  required: [
    'executiveSummary',
    'catalystRisk',
    'directionalBias',
    'confidence',
    'keyCatalysts',
    'keyRisks',
    'conclusion',
  ],
} as const;

type NewsFallbackInput = {
  enabled: boolean;
  summary: string;
  catalystRisk: 'none' | 'low' | 'moderate' | 'high';
  provider: string;
};

type NewsFetchInput = {
  enabled: boolean;
  assetInput: string;
  marketType: AssetMarket;
  tickerOrPair: string;
  fallbackSummary: string;
  fallbackRisk: 'none' | 'low' | 'moderate' | 'high';
};

type ResearchedNewsSource = OpenAIWebSource & {
  provider: string;
  scraped: boolean;
  excerpt: string;
};

function buildDisabledNewsContext(): NewsContext {
  return {
    enabled: false,
    summary:
      'News context disabled. Analysis relies on market structure and tool-based market data only.',
    catalystRisk: 'none',
    sourceNotes: [],
  };
}

function buildFallbackNewsContext(input: NewsFallbackInput): NewsContext {
  return {
    enabled: input.enabled,
    summary: input.summary,
    catalystRisk: input.catalystRisk,
    sourceNotes: [
      {
        provider: input.provider,
        detail: input.summary,
        timestamp: new Date().toISOString(),
      },
    ],
  };
}

function sanitizeHeadline(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function detectProvider(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return 'web';
  }
}

function cleanText(value: string): string {
  return value
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#39;/g, '\'')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

function clampText(value: string, maxLength: number): string {
  if (value.length <= maxLength) {
    return value;
  }

  return `${value.slice(0, maxLength - 1).trimEnd()}...`;
}

function buildNewsSearchPrompt(input: NewsFetchInput): string {
  const instructions = [
    `Run a web search for recent, materially relevant market news about ${input.assetInput}.`,
    `Market type: ${input.marketType}.`,
    `Resolved pair or ticker: ${input.tickerOrPair}.`,
    'Prioritize recent items that could plausibly affect price, liquidity, regulation, listings, macro policy, or protocol fundamentals.',
    'Ignore price-only recap pages and low-signal rumor posts.',
  ];

  if (input.marketType === 'forex') {
    instructions.push(
      `For forex news and calendar context, prefer ${PREFERRED_FOREX_NEWS_DOMAIN} when it has recent, materially relevant results.`,
      `Do not limit the search to ${PREFERRED_FOREX_NEWS_DOMAIN}; include other reputable cited sources when they add useful context.`,
    );
  }

  if (input.marketType === 'crypto') {
    instructions.push(
      `For crypto news and research context, prefer ${PREFERRED_CRYPTO_NEWS_SOURCES} when they have recent, materially relevant results.`,
      `Do not limit the search to Binance sources; include other reputable cited sources when they add useful context.`,
    );
  }

  instructions.push('Use the web search tool and return a terse cited answer.');

  return instructions.join('\n');
}

function detectCatalystRisk(
  headlines: string[],
): 'none' | 'low' | 'moderate' | 'high' {
  if (headlines.length === 0) {
    return 'none';
  }

  const combined = headlines.join(' ').toLowerCase();
  const severeSignals = [
    'sec',
    'lawsuit',
    'hack',
    'exploit',
    'breach',
    'etf',
    'delist',
    'bankruptcy',
    'liquidation',
    'tariff',
    'cpi',
    'fed',
    'fomc',
    'rate cut',
    'rate hike',
  ];
  const moderateSignals = [
    'partnership',
    'integration',
    'upgrade',
    'mainnet',
    'token unlock',
    'staking',
    'airdrop',
    'listing',
    'launch',
    'guidance',
  ];

  const severeMatches = severeSignals.filter((token) =>
    combined.includes(token),
  ).length;
  const moderateMatches = moderateSignals.filter((token) =>
    combined.includes(token),
  ).length;

  if (severeMatches >= 2 || (severeMatches >= 1 && headlines.length >= 3)) {
    return 'high';
  }

  if (severeMatches >= 1 || moderateMatches >= 2) {
    return 'moderate';
  }

  return 'low';
}

function buildSummary(
  tickerOrPair: string,
  sources: OpenAIWebSource[],
): string {
  if (sources.length === 0) {
    return `Web search did not return clearly citable recent sources for ${tickerOrPair}, so the analysis falls back to price, liquidity, and volatility inputs.`;
  }

  const headlines = sources
    .slice(0, 3)
    .map((source) => sanitizeHeadline(source.title));

  return `Web search found ${sources.length} recent cited sources for ${tickerOrPair}. Key headlines: ${headlines.join(' | ')}.`;
}

function buildSourceNotes(sources: ResearchedNewsSource[]): SourceNote[] {
  const timestamp = new Date().toISOString();

  return sources.map((source) => ({
    provider: source.provider,
    detail: source.scraped
      ? `${sanitizeHeadline(source.title)} (researched)`
      : `${sanitizeHeadline(source.title)} (search result)`,
    url: source.url,
    timestamp,
  }));
}

function isPreferredForexNewsSource(source: OpenAIWebSource): boolean {
  try {
    const hostname = new URL(source.url).hostname.toLowerCase();

    return (
      hostname === PREFERRED_FOREX_NEWS_DOMAIN ||
      hostname.endsWith(`.${PREFERRED_FOREX_NEWS_DOMAIN}`)
    );
  } catch {
    return false;
  }
}

function isPreferredCryptoNewsSource(source: OpenAIWebSource): boolean {
  try {
    const url = new URL(source.url);
    const hostname = url.hostname.toLowerCase();
    const pathname = url.pathname.toLowerCase();
    const isBinanceHost =
      hostname === 'binance.com' || hostname.endsWith('.binance.com');
    const isBinanceResearchHost = hostname === 'research.binance.com';
    const isBinanceNewsPath = pathname.includes('/news');
    const isBinanceResearchPath = pathname.includes('/research');

    return (
      isBinanceResearchHost ||
      (isBinanceHost && (isBinanceNewsPath || isBinanceResearchPath))
    );
  } catch {
    return false;
  }
}

function getNewsSourcePriority(
  input: NewsFetchInput,
  source: OpenAIWebSource,
): number {
  if (input.marketType === 'forex') {
    return isPreferredForexNewsSource(source) ? 1 : 0;
  }

  if (input.marketType === 'crypto') {
    return isPreferredCryptoNewsSource(source) ? 1 : 0;
  }

  return 0;
}

function prioritizeNewsSources(
  input: NewsFetchInput,
  sources: OpenAIWebSource[],
): OpenAIWebSource[] {
  return [...sources].sort((left, right) => {
    const leftPriority = getNewsSourcePriority(input, left);
    const rightPriority = getNewsSourcePriority(input, right);

    if (leftPriority === rightPriority) {
      return 0;
    }

    return rightPriority - leftPriority;
  });
}

async function runNewsSearch(
  client: OpenAI,
  input: NewsFetchInput,
  model: string,
): Promise<OpenAIWebSource[]> {
  const request: ResponseCreateParamsNonStreaming = {
    model,
    service_tier: 'flex',
    reasoning: { effort: 'low' },
    tools: [
      {
        type: 'web_search_preview',
        search_context_size: 'low',
      },
    ],
    tool_choice: 'required',
    input: [
      {
        role: 'system',
        content:
          'Use web search to retrieve recent sources. Do not invent or paraphrase uncited sources.',
      },
      {
        role: 'user',
        content: buildNewsSearchPrompt(input),
      },
    ],
  };

  const response = await client.responses.create(request);

  const citableSources = extractWebSearchSources(response).filter((source) =>
    /^https?:\/\//i.test(source.url),
  );
  const sources = prioritizeNewsSources(input, citableSources).slice(
    0,
    MAX_NEWS_SOURCES,
  );

  if (sources.length === 0) {
    logOpenAIResponseDiagnostic('news_search_no_sources', response);
    const failureReason = extractResponseFailureReason(response);
    throw new Error(
      failureReason ??
        'the web search response did not contain citable sources',
    );
  }

  return sources;
}

async function scrapeNewsSource(
  source: OpenAIWebSource,
): Promise<ResearchedNewsSource> {
  const controller = new AbortController();
  const timeout = setTimeout(() => {
    controller.abort();
  }, FETCH_TIMEOUT_MS);

  try {
    const response = await fetch(source.url, {
      signal: controller.signal,
      headers: {
        'user-agent': 'candle-oracle-news-research',
      },
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const html = await response.text();
    const cleaned = clampText(cleanText(html), MAX_SOURCE_TEXT_LENGTH);

    return {
      ...source,
      provider: detectProvider(source.url),
      scraped: cleaned.length > 0,
      excerpt: cleaned || sanitizeHeadline(source.title),
    };
  } catch {
    return {
      ...source,
      provider: detectProvider(source.url),
      scraped: false,
      excerpt: sanitizeHeadline(source.title),
    };
  } finally {
    clearTimeout(timeout);
  }
}

function buildResearchPrompt(
  input: NewsFetchInput,
  sources: ResearchedNewsSource[],
): string {
  const evidence = sources
    .map((source, index) => [
      `${index + 1}. ${source.title}`,
      `URL: ${source.url}`,
      `Provider: ${source.provider}`,
      `Scraped: ${source.scraped ? 'yes' : 'no'}`,
      `Evidence: ${source.excerpt}`,
    ].join('\n'))
    .join('\n\n');

  return [
    `You are performing a market news deep-research review for ${input.assetInput} (${input.tickerOrPair}) in the ${input.marketType} market.`,
    'Review the evidence first before reaching any conclusion.',
    'Only use the cited evidence bundle below. Do not invent facts or sources.',
    'Separate what appears directly supported from what is only inferred.',
    'Be conservative about directional claims when evidence is mixed, thin, or stale.',
    'Treat listings, regulation, macro policy, liquidity changes, hacks, exploits, protocol launches, major partnerships, and official project updates as high-signal when documented.',
    'Evidence bundle:',
    evidence,
  ].join('\n\n');
}

function formatResearchSummary(
  tickerOrPair: string,
  sources: ResearchedNewsSource[],
  research: z.infer<typeof NewsResearchSchema>,
): string {
  const catalysts = research.keyCatalysts
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 3);
  const risks = research.keyRisks
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 2);

  const parts = [
    `Deep research reviewed ${sources.length} cited sources for ${tickerOrPair}.`,
    research.executiveSummary.trim(),
    `Bias: ${research.directionalBias}; confidence: ${research.confidence}; catalyst risk: ${research.catalystRisk}.`,
  ];

  if (catalysts.length > 0) {
    parts.push(`Catalysts: ${catalysts.join(' | ')}.`);
  }

  if (risks.length > 0) {
    parts.push(`Risks: ${risks.join(' | ')}.`);
  }

  parts.push(`Conclusion: ${research.conclusion.trim()}`);

  return parts.join(' ');
}

async function synthesizeNewsResearch(
  client: OpenAI,
  input: NewsFetchInput,
  model: string,
  sources: ResearchedNewsSource[],
): Promise<z.infer<typeof NewsResearchSchema>> {
  const response = await client.responses.create({
    model,
    service_tier: 'flex',
    reasoning: { effort: 'medium' },
    max_output_tokens: 1400,
    input: [
      {
        role: 'system',
        content:
          'Produce structured market-news research. Ground every conclusion in the supplied evidence and explicitly stay conservative under uncertainty.',
      },
      {
        role: 'user',
        content: buildResearchPrompt(input, sources),
      },
    ],
    text: {
      format: {
        type: 'json_schema',
        name: 'news_research_summary',
        strict: true,
        schema: NewsResearchJsonSchema,
      },
    },
  });

  const parsed = extractStructuredOutput(response, NewsResearchSchema);
  if (!parsed) {
    logOpenAIResponseDiagnostic('news_research_unstructured_response', response);
    throw new Error(
      extractResponseFailureReason(response)
        ?? 'news research synthesis did not return valid structured output',
    );
  }

  return parsed;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function runNewsSearchWithBackoff(
  client: OpenAI,
  input: NewsFetchInput,
  model: string,
): Promise<OpenAIWebSource[]> {
  let lastError: unknown = null;
  const attempts = featureFlags.isReliabilityBackoffEnabled()
    ? MAX_NEWS_ATTEMPTS
    : 1;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await runNewsSearch(client, input, model);
    } catch (error) {
      lastError = error;
      if (attempt < attempts) {
        await delay(250 * attempt);
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error('news search failed');
}

export async function fetchNewsContext(
  input: NewsFetchInput,
): Promise<NewsContext> {
  if (!input.enabled) {
    return buildDisabledNewsContext();
  }

  const runtime = resolveOpenAIRuntimeConfig();
  const client = hasOpenAIConfig(runtime)
    ? new OpenAI({ apiKey: runtime.openaiApiKey })
    : null;

  if (!client || !runtime.useOpenAIWebSearchNews) {
    return buildFallbackNewsContext({
      enabled: true,
      summary: input.fallbackSummary,
      catalystRisk: input.fallbackRisk,
      provider: 'news-fallback',
    });
  }

  try {
    const sources = await runNewsSearchWithBackoff(
      client,
      input,
      runtime.openaiNewsModel,
    );
    const researchedSources = await Promise.all(
      sources
        .slice(0, MAX_RESEARCHED_SOURCES)
        .map((source) => scrapeNewsSource(source)),
    );
    const headlines = researchedSources.map((source) => source.title);

    try {
      const research = await synthesizeNewsResearch(
        client,
        input,
        runtime.openaiModel,
        researchedSources,
      );

      return {
        enabled: true,
        summary: formatResearchSummary(
          input.tickerOrPair,
          researchedSources,
          research,
        ),
        catalystRisk: research.catalystRisk,
        sourceNotes: buildSourceNotes(researchedSources),
      };
    } catch {
      return {
        enabled: true,
        summary: buildSummary(input.tickerOrPair, researchedSources),
        catalystRisk: detectCatalystRisk(headlines),
        sourceNotes: buildSourceNotes(researchedSources),
      };
    }

  } catch (error) {
    const reason =
      error instanceof Error && error.message.trim()
        ? error.message.trim()
        : 'unknown OpenAI web search error';

    return buildFallbackNewsContext({
      enabled: true,
      summary: `${input.fallbackSummary} OpenAI web search did not complete successfully: ${reason}.`,
      catalystRisk: input.fallbackRisk,
      provider: 'news-fallback',
    });
  }
}
