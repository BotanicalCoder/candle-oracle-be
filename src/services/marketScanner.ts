/**
 * File Overview: src/services/marketScanner.ts
 * What: Provides reusable domain logic used by the backend and agent workflows.
 * Why: Keeps business rules and persistence details out of routes, tools, and orchestration code.
 * How: Exposes typed helpers that compose calculations, storage, formatting, and workflow-specific rules around one service concern.
 */

import { mkdir } from "node:fs/promises";
import path from "node:path";

import type { ListingSource, PriceConversions, ScanCandidate, ScanStrategy } from "../types/trade";

import { config } from "../config";
import { writeTextAtomic } from "./atomicFile";
import { logger } from "../utils/logger";

const BINANCE_API_BASES = ["https://api.binance.com", "https://data-api.binance.vision"] as const;
const BINANCE_CMS_ARTICLE_API_BASE = "https://www.binance.com/bapi/composite/v1/public/cms/article";
const COINGECKO_API_BASE = "https://api.coingecko.com/api/v3";
const BINANCE_RESPONSE_SNAPSHOT_DIR = path.resolve(process.cwd(), "data/binance-responses");
const REQUEST_TIMEOUT_MS = 8000;
const REQUEST_HEADERS: Record<string, string> = {
  Accept: "application/json",
  // Binance CMS endpoints may return challenge responses without a user agent.
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36"
};
const MIN_HOT_QUOTE_VOLUME_USD = 5_000_000;
const COINGECKO_HOTTEST_PER_PAGE = 250;
const ANNOUNCEMENT_PAGE_SIZE = 30;
const NEWEST_LOOKBACK_DAYS = 30;
const NEW_LISTING_CATALOG_ID = 48;
const MEGADROP_CATALOG_ID = 282;
const ALPHA_LISTING_CATALOG_IDS = [291, 303, 360, 361, 362] as const;
const ALPHA_LISTING_CATALOG_ID_SET = new Set<number>(ALPHA_LISTING_CATALOG_IDS);
const COMMON_LISTING_STOP_WORDS = new Set([
  "BINANCE",
  "WILL",
  "LIST",
  "ADD",
  "ON",
  "EARN",
  "BUY",
  "CRYPTO",
  "CONVERT",
  "VIP",
  "LOAN",
  "MARGIN",
  "FUTURES",
  "WITH",
  "AND",
  "THE",
  "NEW",
  "NOTICE",
  "PAIRS",
  "TRADING",
  "SERVICES",
  "SEED",
  "TAG",
  "APPLIED",
  "INTRODUCING",
  "HODLER",
  "AIRDROPS",
  "USD",
  "USDT",
  "USDC",
  "FDUSD",
  "BUSD",
  "M",
  "COIN",
  "PRE",
  "MARKET",
  "SPOT"
]);
const STABLE_BASE_ASSETS = new Set([
  "USDT",
  "USDC",
  "FDUSD",
  "DAI",
  "TUSD",
  "USDP",
  "BUSD",
  "USDE",
  "USDD",
  "USD1",
  "PYUSD",
  "FRAX",
  "GUSD"
]);
const FALLBACK_BY_STRATEGY: Record<ScanStrategy, readonly string[]> = {
  volume: ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "DOGEUSDT"],
  newest: ["ENAUSDT", "WUSDT", "TAOUSDT", "ORDIUSDT", "SEIUSDT", "SUIUSDT"],
  hottest: ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "DOGEUSDT"]
};
type BinanceTicker = {
  symbol?: string;
  quoteVolume?: string;
  lastPrice?: string;
  priceChangePercent?: string;
};

type BinanceExchangeInfo = {
  symbols?: BinanceExchangeSymbol[];
};

type BinanceExchangeSymbol = {
  symbol?: string;
  quoteAsset?: string;
  status?: string;
  isSpotTradingAllowed?: boolean;
  onboardDate?: number | string;
};

type BinanceCatalogArticle = {
  id?: number | string;
  code?: string;
  title?: string;
  releaseDate?: number | string;
};

type BinanceCatalog = {
  catalogId?: number | string;
  articles?: BinanceCatalogArticle[];
};

type BinanceCatalogListResponse = {
  data?: {
    articles?: BinanceCatalogArticle[];
    catalogs?: BinanceCatalog[];
  };
};

type NewestAnnouncementFeed = {
  catalogId: number;
  listingSource: ListingSource;
  articles: BinanceCatalogArticle[];
};

type CoinGeckoMarket = {
  symbol?: string;
  market_cap?: number | string | null;
  price_change_percentage_24h?: number | string | null;
  price_change_percentage_24h_in_currency?: number | string | null;
};

type TickerRow = {
  pair: string;
  quoteVolumeUsd: number;
  lastPrice: number;
  change24hPct: number;
};

type ConversionRateContext = {
  btcUsd: number;
  ethUsd: number;
  bnbUsd: number;
  eurUsd: number;
};

function isLeveragedToken(symbol: string): boolean {
  if (!symbol.endsWith("USDT")) {
    return false;
  }

  const base = symbol.slice(0, -4);
  const suffixes = ["UP", "DOWN", "BULL", "BEAR"];

  // Binance leveraged tickers usually append one of these suffixes to a base asset
  // (for example BTCUPUSDT), while one-letter prefixes like JUP should remain tradable.
  return suffixes.some((suffix) => {
    if (!base.endsWith(suffix)) {
      return false;
    }
    const prefixLength = base.length - suffix.length;
    return prefixLength >= 2;
  });
}

function isLikelyStablecoinBasePair(symbol: string, lastPrice: number, change24hPct: number): boolean {
  if (!symbol.endsWith("USDT")) {
    return false;
  }

  const base = symbol.slice(0, -4);
  if (STABLE_BASE_ASSETS.has(base)) {
    return true;
  }

  if (/^USD[0-9A-Z]{0,6}$/.test(base) || /USD$/.test(base)) {
    return true;
  }

  return lastPrice >= 0.97 && lastPrice <= 1.03 && Math.abs(change24hPct) <= 2.5;
}

function toOptionalNumber(input: unknown): number | null {
  if (typeof input === "number") {
    return Number.isFinite(input) ? input : null;
  }

  if (typeof input === "string" && input.trim()) {
    const parsed = Number(input);
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
}

function toNumber(input: unknown): number {
  return toOptionalNumber(input) ?? 0;
}

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function toSafeFileSegment(value: string): string {
  const normalized = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return normalized || "binance-response";
}

async function saveBinanceResponseSnapshot(
  endpoint: string,
  url: string,
  response: Response,
  body: string,
  reason: string
): Promise<string> {
  await mkdir(BINANCE_RESPONSE_SNAPSHOT_DIR, { recursive: true });

  const timestamp = new Date().toISOString().replace(/[.:]/g, "-");
  const filePath = path.join(BINANCE_RESPONSE_SNAPSHOT_DIR, `${timestamp}-${toSafeFileSegment(endpoint)}.json`);
  const snapshot = {
    savedAt: new Date().toISOString(),
    endpoint,
    url,
    reason,
    status: response.status,
    statusText: response.statusText,
    headers: Object.fromEntries(response.headers.entries()),
    body
  };

  await writeTextAtomic(filePath, `${JSON.stringify(snapshot, null, 2)}\n`);
  return filePath;
}

function normalizeAssetSymbol(input: string | undefined): string {
  return (input ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function toCoinGecko24hChange(entry: CoinGeckoMarket): number {
  const preferred = toOptionalNumber(entry.price_change_percentage_24h_in_currency);
  if (preferred !== null) {
    return preferred;
  }

  return toOptionalNumber(entry.price_change_percentage_24h) ?? 0;
}

function marketCapScore(marketCapUsd: number): number {
  return Number((marketCapUsd / 1_000_000_000).toFixed(2));
}

function computeRankScore(quoteVolumeUsd: number, change24hPct: number): number {
  const volumeScore = Math.log10(Math.max(1, quoteVolumeUsd));
  const momentumPenalty = Math.min(5, Math.abs(change24hPct) * 0.05);
  return Number((volumeScore - momentumPenalty).toFixed(4));
}

function computeNewestRankScore(onboardTimestamp: number, quoteVolumeUsd: number): number {
  const ageHours = Math.max(0, (Date.now() - onboardTimestamp) / 3_600_000);
  const recencyScore = 1000 / (1 + ageHours);
  const liquidityScore = Math.log10(Math.max(1, quoteVolumeUsd));
  return Number((recencyScore + liquidityScore).toFixed(4));
}

async function fetchWithTimeout(url: string): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    return await fetch(url, {
      headers: REQUEST_HEADERS,
      signal: controller.signal
    });
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchBinanceJson(url: string, endpoint: string): Promise<unknown> {
  const response = await fetchWithTimeout(url);
  const payload = await response.text();

  if (!response.ok) {
    const savedPath = await saveBinanceResponseSnapshot(
      endpoint,
      url,
      response,
      payload,
      `HTTP ${response.status} ${response.statusText}`.trim()
    );
    throw new Error(`Binance ${endpoint} request failed with ${response.status}. Response saved to ${savedPath}.`);
  }

  if (!payload.trim()) {
    const savedPath = await saveBinanceResponseSnapshot(endpoint, url, response, payload, "Empty response body.");
    throw new Error(`Binance ${endpoint} request returned an empty response. Response saved to ${savedPath}.`);
  }

  try {
    return JSON.parse(payload) as unknown;
  } catch (error) {
    const savedPath = await saveBinanceResponseSnapshot(
      endpoint,
      url,
      response,
      payload,
      `Invalid JSON payload: ${toErrorMessage(error)}`
    );
    throw new Error(`Binance ${endpoint} returned invalid JSON. Response saved to ${savedPath}.`);
  }
}

async function fetchBinanceApiJson(pathname: string, endpoint: string): Promise<unknown> {
  let lastError: Error | null = null;

  for (const baseUrl of BINANCE_API_BASES) {
    try {
      return await fetchBinanceJson(`${baseUrl}${pathname}`, endpoint);
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
    }
  }

  throw lastError ?? new Error(`Binance ${endpoint} request failed for path ${pathname}.`);
}

async function fetchBinanceTickers(): Promise<BinanceTicker[]> {
  const parsed = await fetchBinanceApiJson("/api/v3/ticker/24hr", "ticker-24hr");
  if (!Array.isArray(parsed)) {
    throw new Error("Binance ticker payload was not an array.");
  }

  return parsed as BinanceTicker[];
}

async function fetchBinanceExchangeInfo(): Promise<BinanceExchangeInfo> {
  const parsed = await fetchBinanceApiJson("/api/v3/exchangeInfo", "exchange-info");
  if (parsed === null || typeof parsed !== "object") {
    throw new Error("Binance exchangeInfo payload was not an object.");
  }

  return parsed as BinanceExchangeInfo;
}

function buildBinanceCatalogListUrl(catalogId: number): string {
  const params = new URLSearchParams({
    pageNo: "1",
    pageSize: String(ANNOUNCEMENT_PAGE_SIZE),
    catalogId: String(catalogId)
  });

  return `${BINANCE_CMS_ARTICLE_API_BASE}/catalog/list/query?${params.toString()}`;
}

async function fetchBinanceCatalogArticles(catalogId: number): Promise<BinanceCatalogArticle[]> {
  const url = buildBinanceCatalogListUrl(catalogId);
  const parsed = (await fetchBinanceJson(url, `catalog-${catalogId}`)) as BinanceCatalogListResponse;

  if (Array.isArray(parsed.data?.articles)) {
    return parsed.data.articles;
  }

  const firstCatalog = parsed.data?.catalogs?.[0];
  if (Array.isArray(firstCatalog?.articles)) {
    return firstCatalog.articles;
  }

  throw new Error(`Binance catalog payload was missing articles for catalog ${catalogId}.`);
}

function buildCoinGeckoTopGainersUrl(): string {
  const params = new URLSearchParams({
    vs_currency: "usd",
    order: "market_cap_desc",
    per_page: String(COINGECKO_HOTTEST_PER_PAGE),
    page: "1",
    sparkline: "false",
    price_change_percentage: "24h"
  });

  return `${COINGECKO_API_BASE}/coins/markets?${params.toString()}`;
}

async function fetchCoinGeckoTopGainersByMarketCap(): Promise<CoinGeckoMarket[]> {
  const response = await fetchWithTimeout(buildCoinGeckoTopGainersUrl());

  if (!response.ok) {
    throw new Error(`CoinGecko top gainers request failed with ${response.status}.`);
  }

  const parsed = (await response.json()) as unknown;
  if (!Array.isArray(parsed)) {
    return [];
  }

  return parsed as CoinGeckoMarket[];
}

function toTimestamp(value: number | string | undefined): number {
  if (typeof value === "number") {
    return Number.isFinite(value) && value > 0 ? value : 0;
  }

  if (typeof value === "string" && value.trim()) {
    const asNumber = Number(value);
    if (Number.isFinite(asNumber) && asNumber > 0) {
      return asNumber;
    }

    const parsedDate = Date.parse(value);
    return Number.isFinite(parsedDate) && parsedDate > 0 ? parsedDate : 0;
  }

  return 0;
}

function extractDateTimestampFromTitle(title: string): number {
  const match = title.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (!match) {
    return 0;
  }

  const parsed = Date.parse(`${match[1]}T00:00:00Z`);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function getNewestLookbackStart(now = Date.now()): number {
  return now - NEWEST_LOOKBACK_DAYS * 24 * 60 * 60 * 1000;
}

function listingSourceFromCatalogId(catalogId: number): ListingSource {
  if (catalogId === MEGADROP_CATALOG_ID) {
    return "binance_megadrop_listing";
  }

  if (ALPHA_LISTING_CATALOG_ID_SET.has(catalogId)) {
    return "binance_alpha_listing";
  }

  return "binance_new_listing_announcement";
}

async function fetchNewestAnnouncementFeeds(): Promise<NewestAnnouncementFeed[]> {
  const catalogIds = [NEW_LISTING_CATALOG_ID, MEGADROP_CATALOG_ID, ...ALPHA_LISTING_CATALOG_IDS];
  return Promise.all(
    catalogIds.map(async (catalogId) => ({
      catalogId,
      listingSource: listingSourceFromCatalogId(catalogId),
      articles: await fetchBinanceCatalogArticles(catalogId)
    }))
  );
}

function isListingAnnouncementTitle(title: string): boolean {
  const include =
    /\bwill list\b/i.test(title) ||
    /\bwill add\b/i.test(title) ||
    /\balpha will list\b/i.test(title) ||
    /\bmegadrop\b/i.test(title) ||
    /introducing .*binance (megadrop|alpha|hodler airdrops)/i.test(title);

  if (!include) {
    return false;
  }

  return !(
    /\bwill delist\b/i.test(title) ||
    /\bwill remove\b/i.test(title) ||
    /\bremoval\b/i.test(title) ||
    /\bdelist\b/i.test(title) ||
    /\bpostponed\b/i.test(title) ||
    /\bfutures will launch\b/i.test(title) ||
    /\bperpetual\b/i.test(title) ||
    /\bfaq\b/i.test(title) ||
    /\bfrequently asked questions\b/i.test(title) ||
    /\bwhat is\b/i.test(title) ||
    /\bhow to\b/i.test(title) ||
    /\btask points campaign\b/i.test(title)
  );
}

function extractSymbolsFromTitle(title: string): string[] {
  const normalizedTitle = title.toUpperCase();
  const symbols = new Set<string>();

  for (const match of normalizedTitle.matchAll(/\(([A-Z0-9]{2,20})\)/g)) {
    symbols.add(match[1]);
  }

  for (const match of normalizedTitle.matchAll(/\b([A-Z0-9]{2,20})USDT\b/g)) {
    symbols.add(match[1]);
  }

  if (symbols.size === 0) {
    for (const match of normalizedTitle.matchAll(/\b([A-Z0-9]{2,12})\b/g)) {
      const token = match[1];
      if (COMMON_LISTING_STOP_WORDS.has(token)) {
        continue;
      }
      symbols.add(token);
    }
  }

  return Array.from(symbols)
    .map((symbol) => symbol.trim())
    .filter((symbol) => symbol.length >= 2 && symbol.length <= 12)
    .filter((symbol) => !/^USD[0-9A-Z]*$/.test(symbol));
}

function buildTickerLastPriceBySymbol(tickers: BinanceTicker[]): Map<string, number> {
  const prices = new Map<string, number>();

  for (const ticker of tickers) {
    const symbol = (ticker.symbol ?? "").toUpperCase();
    if (!symbol) {
      continue;
    }
    prices.set(symbol, toNumber(ticker.lastPrice));
  }

  return prices;
}

function buildConversionRateContext(tickers: BinanceTicker[]): ConversionRateContext {
  const prices = buildTickerLastPriceBySymbol(tickers);

  return {
    btcUsd: prices.get("BTCUSDT") ?? 0,
    ethUsd: prices.get("ETHUSDT") ?? 0,
    bnbUsd: prices.get("BNBUSDT") ?? 0,
    eurUsd: prices.get("EURUSDT") ?? 0
  };
}

function roundTo(value: number, digits: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Number(value.toFixed(digits));
}

function toPriceConversions(lastPriceUsd: number, rates: ConversionRateContext): PriceConversions {
  const conversions: PriceConversions = {
    usd: roundTo(lastPriceUsd, 10)
  };

  if (rates.btcUsd > 0) {
    conversions.btc = roundTo(lastPriceUsd / rates.btcUsd, 12);
  }
  if (rates.ethUsd > 0) {
    conversions.eth = roundTo(lastPriceUsd / rates.ethUsd, 12);
  }
  if (rates.bnbUsd > 0) {
    conversions.bnb = roundTo(lastPriceUsd / rates.bnbUsd, 12);
  }
  if (rates.eurUsd > 0) {
    conversions.eur = roundTo(lastPriceUsd / rates.eurUsd, 10);
  }

  return conversions;
}

function normalizeLimit(limit: number): number {
  return Math.max(1, Math.min(50, Math.floor(limit)));
}

function toTickerRows(tickers: BinanceTicker[]): TickerRow[] {
  return tickers
    .map((ticker) => ({
      pair: (ticker.symbol ?? "").toUpperCase(),
      quoteVolumeUsd: toNumber(ticker.quoteVolume),
      lastPrice: toNumber(ticker.lastPrice),
      change24hPct: toNumber(ticker.priceChangePercent)
    }))
    .filter((ticker) => ticker.pair.endsWith("USDT"))
    .filter((ticker) => !isLeveragedToken(ticker.pair))
    .filter((ticker) => !isLikelyStablecoinBasePair(ticker.pair, ticker.lastPrice, ticker.change24hPct));
}

function buildFallback(limit: number, strategy: ScanStrategy): ScanCandidate[] {
  return FALLBACK_BY_STRATEGY[strategy].slice(0, limit).map((pair, index) => ({
    pair,
    quoteVolumeUsd: 0,
    lastPrice: 0,
    change24hPct: 0,
    rankScore: Number((100 - index).toFixed(2)),
    strategy,
    source: "fallback"
  }));
}

function scanByVolume(rows: TickerRow[], limit: number): ScanCandidate[] {
  return rows
    .filter((ticker) => ticker.quoteVolumeUsd > 0)
    .map((ticker) => ({
      ...ticker,
      rankScore: computeRankScore(ticker.quoteVolumeUsd, ticker.change24hPct),
      strategy: "volume" as const,
      source: "binance" as const
    }))
    .sort((left, right) => right.quoteVolumeUsd - left.quoteVolumeUsd)
    .slice(0, limit);
}

function scanByHottest(
  rows: TickerRow[],
  topMarketCapGainers: CoinGeckoMarket[],
  limit: number
): ScanCandidate[] {
  const tickerByPair = new Map(rows.map((row) => [row.pair, row]));
  const seenPairs = new Set<string>();
  const ranked: ScanCandidate[] = [];

  const eligibleByMarketCap = topMarketCapGainers
    .map((coin) => ({
      symbol: normalizeAssetSymbol(coin.symbol),
      marketCapUsd: toOptionalNumber(coin.market_cap) ?? 0,
      change24hPct: toCoinGecko24hChange(coin)
    }))
    .filter((coin) => coin.symbol.length > 0)
    .filter((coin) => coin.marketCapUsd > 0)
    .filter((coin) => coin.change24hPct > 0)
    .sort((left, right) => right.marketCapUsd - left.marketCapUsd);

  for (const coin of eligibleByMarketCap) {
    if (ranked.length >= limit) {
      break;
    }

    const pair = `${coin.symbol}USDT`;
    const ticker = tickerByPair.get(pair);
    if (!ticker || seenPairs.has(pair) || ticker.quoteVolumeUsd < MIN_HOT_QUOTE_VOLUME_USD) {
      continue;
    }

    seenPairs.add(pair);
    ranked.push({
      pair,
      quoteVolumeUsd: ticker.quoteVolumeUsd,
      lastPrice: ticker.lastPrice,
      change24hPct: coin.change24hPct,
      rankScore: marketCapScore(coin.marketCapUsd),
      strategy: "hottest",
      source: "binance"
    });
  }

  return ranked;
}

function toOnboardTimestamp(onboardDate: number | string | undefined): number {
  return toTimestamp(onboardDate);
}

function listedAtTimestamp(candidate: ScanCandidate): number {
  return toTimestamp(candidate.listedAt);
}

function choosePreferredNewestCandidate(
  current: ScanCandidate | undefined,
  incoming: ScanCandidate
): ScanCandidate {
  if (!current) {
    return incoming;
  }

  const currentTs = listedAtTimestamp(current);
  const incomingTs = listedAtTimestamp(incoming);
  if (incomingTs !== currentTs) {
    return incomingTs > currentTs ? incoming : current;
  }

  if (incoming.quoteVolumeUsd !== current.quoteVolumeUsd) {
    return incoming.quoteVolumeUsd > current.quoteVolumeUsd ? incoming : current;
  }

  return incoming.rankScore > current.rankScore ? incoming : current;
}

function scanByNewest(
  rows: TickerRow[],
  exchangeInfo: BinanceExchangeInfo,
  announcementFeeds: NewestAnnouncementFeed[],
  conversionRates: ConversionRateContext,
  limit: number
): ScanCandidate[] {
  const tickerByPair = new Map(rows.map((row) => [row.pair, row]));
  const now = Date.now();
  const lookbackStart = getNewestLookbackStart(now);
  const candidates: ScanCandidate[] = [];

  const exchangeInfoCandidates = (exchangeInfo.symbols ?? [])
    .map((symbol) => {
      const pair = (symbol.symbol ?? "").toUpperCase();
      const ticker = tickerByPair.get(pair);
      return {
        pair,
        quoteAsset: (symbol.quoteAsset ?? "").toUpperCase(),
        status: (symbol.status ?? "").toUpperCase(),
        isSpotTradingAllowed: symbol.isSpotTradingAllowed !== false,
        onboardTimestamp: toOnboardTimestamp(symbol.onboardDate),
        quoteVolumeUsd: ticker?.quoteVolumeUsd ?? 0,
        lastPrice: ticker?.lastPrice ?? 0,
        change24hPct: ticker?.change24hPct ?? 0
      };
    })
    .filter((symbol) => symbol.pair.endsWith("USDT"))
    .filter((symbol) => symbol.quoteAsset === "USDT")
    .filter((symbol) => symbol.status === "TRADING")
    .filter((symbol) => symbol.isSpotTradingAllowed)
    .filter((symbol) => !isLeveragedToken(symbol.pair))
    .filter((symbol) => !isLikelyStablecoinBasePair(symbol.pair, symbol.lastPrice, symbol.change24hPct))
    .filter((symbol) => symbol.onboardTimestamp > 0)
    .filter((symbol) => symbol.onboardTimestamp <= now)
    .map((symbol) => ({
      pair: symbol.pair,
      quoteVolumeUsd: symbol.quoteVolumeUsd,
      lastPrice: symbol.lastPrice,
      change24hPct: symbol.change24hPct,
      rankScore: computeNewestRankScore(symbol.onboardTimestamp, symbol.quoteVolumeUsd),
      strategy: "newest" as const,
      listedAt: new Date(symbol.onboardTimestamp).toISOString(),
      listingSource: "binance_exchange_info" as const,
      priceConversions: toPriceConversions(symbol.lastPrice, conversionRates),
      source: "binance" as const
    }));

  candidates.push(...exchangeInfoCandidates);

  for (const feed of announcementFeeds) {
    for (let index = 0; index < feed.articles.length; index += 1) {
      const article = feed.articles[index];
      const title = (article.title ?? "").trim();
      const releaseTimestamp = toTimestamp(article.releaseDate);
      const titleDateTimestamp = extractDateTimestampFromTitle(title);
      // Some catalog endpoints omit releaseDate; preserve feed order with a synthetic recency timestamp.
      const syntheticTimestamp = now - index * 60_000;
      const listedTimestamp = releaseTimestamp || titleDateTimestamp || syntheticTimestamp;
      if (!title || listedTimestamp <= 0) {
        continue;
      }
      if (listedTimestamp < lookbackStart || listedTimestamp > now) {
        continue;
      }
      if (!isListingAnnouncementTitle(title)) {
        continue;
      }

      const symbols = extractSymbolsFromTitle(title);
      for (const symbol of symbols) {
        const pair = `${symbol}USDT`;
        const ticker = tickerByPair.get(pair);
        if (!ticker) {
          continue;
        }
        if (isLeveragedToken(pair)) {
          continue;
        }
        if (isLikelyStablecoinBasePair(pair, ticker.lastPrice, ticker.change24hPct)) {
          continue;
        }

        candidates.push({
          pair,
          quoteVolumeUsd: ticker.quoteVolumeUsd,
          lastPrice: ticker.lastPrice,
          change24hPct: ticker.change24hPct,
          rankScore: computeNewestRankScore(listedTimestamp, ticker.quoteVolumeUsd),
          strategy: "newest",
          listedAt: new Date(listedTimestamp).toISOString(),
          listingSource: feed.listingSource,
          listingTitle: title,
          priceConversions: toPriceConversions(ticker.lastPrice, conversionRates),
          source: "binance"
        });
      }
    }
  }

  const bestCandidateByPair = new Map<string, ScanCandidate>();
  for (const candidate of candidates) {
    const current = bestCandidateByPair.get(candidate.pair);
    bestCandidateByPair.set(candidate.pair, choosePreferredNewestCandidate(current, candidate));
  }

  const ranked = Array.from(bestCandidateByPair.values())
    .sort((left, right) => {
      const rightListedTs = listedAtTimestamp(right);
      const leftListedTs = listedAtTimestamp(left);
      if (rightListedTs !== leftListedTs) {
        return rightListedTs - leftListedTs;
      }
      return right.quoteVolumeUsd - left.quoteVolumeUsd;
    })
    .slice(0, limit);

  return ranked;
}

export async function scanPairsByStrategy(strategy: ScanStrategy, limit = 10): Promise<ScanCandidate[]> {
  const normalizedLimit = normalizeLimit(limit);
  try {
    const [tickers, exchangeInfo, topMarketCapGainers, announcementFeeds] = await Promise.all([
      fetchBinanceTickers(),
      strategy === "newest" ? fetchBinanceExchangeInfo() : Promise.resolve({}),
      strategy === "hottest"
        ? fetchCoinGeckoTopGainersByMarketCap()
        : Promise.resolve<CoinGeckoMarket[]>([]),
      strategy === "newest" ? fetchNewestAnnouncementFeeds() : Promise.resolve<NewestAnnouncementFeed[]>([])
    ]);
    const rows = toTickerRows(tickers);
    const conversionRates = buildConversionRateContext(tickers);

    const candidates =
      strategy === "newest"
        ? scanByNewest(rows, exchangeInfo, announcementFeeds, conversionRates, normalizedLimit)
        : strategy === "hottest"
          ? scanByHottest(rows, topMarketCapGainers, normalizedLimit)
          : scanByVolume(rows, normalizedLimit);

    if (candidates.length > 0) {
      return candidates;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn(`Market scanner fell back to deterministic candidates for ${strategy}: ${message}`);
  }

  return buildFallback(normalizedLimit, strategy);
}

export async function scanHighVolumePairs(limit = 10): Promise<ScanCandidate[]> {
  return scanPairsByStrategy("volume", limit);
}
