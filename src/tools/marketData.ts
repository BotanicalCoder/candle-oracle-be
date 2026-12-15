/**
 * File Overview: src/tools/marketData.ts
 * What: Wraps external or derived market-data functionality behind typed adapter-style helpers.
 * Why: Hides provider-specific fetching and derived indicator details behind a stable interface.
 * How: Fetches or computes raw market inputs, then returns normalized results that services and agents can trust.
 */

import { config } from "../config";
import type { AssetMarket, Candle, HistoricalRange, MarketDataBundle, PriceContext, SourceNote, Timeframe } from "../types/analysis";
import { fetchIndicatorSnapshots } from "./indicators";
import { fetchLiquidityContext } from "./liquidity";
import { fetchNewsContext } from "./news";
import { fetchVolatilityContext } from "./volatility";

type ScenarioProfile = {
  scenarioTag: string;
  tickerOrPair: string;
  resolvedAsset: string;
  basePrice: number;
  change24hPct: number;
  volume24h: number;
  dataCompleteness: number;
  behavior: Record<Timeframe, ScenarioBehaviorEntry>;
  spreadBps: number;
  liquidityScore: number;
  slippageRisk: "low" | "moderate" | "high";
  orderBookQuality: "strong" | "mixed" | "weak";
  catalystSummary: string;
  catalystRisk: "none" | "low" | "moderate" | "high";
};

type ProviderPricePayload = {
  asset: string;
  tickerOrPair: string;
  lastPrice: number | null;
  change24hPct: number | null;
  volume24h: number | null;
  marketCap?: number | null;
  sourceNotes: SourceNote[];
};

type LiquidityProbe = {
  spreadBps: number | null;
  liquidityScore: number;
  slippageRisk: "low" | "moderate" | "high";
  orderBookQuality: "strong" | "mixed" | "weak";
  sourceNotes: SourceNote[];
};

export type MarketDataHistoryOptions = {
  minLookbackDays?: number;
  requestedRange?: HistoricalRange;
  startDate?: string | null;
  endDate?: string | null;
};

export interface MarketDataAdapter {
  fetchOHLCV(
    assetInput: string,
    timeframe: Timeframe,
    historyOptions?: MarketDataHistoryOptions,
    marketType?: AssetMarket
  ): Promise<Candle[]>;
  fetchCurrentPriceContext(assetInput: string, marketType?: AssetMarket): Promise<PriceContext>;
  fetchMarketDataBundle(
    assetInput: string,
    enableNewsContext: boolean,
    historyOptions?: MarketDataHistoryOptions,
    marketType?: AssetMarket
  ): Promise<MarketDataBundle>;
}

type ScenarioBehaviorEntry = {
  drift: number;
  volatility: number;
  volumeTrend: number;
  pattern: "trend-up" | "trend-down" | "range" | "breakout" | "breakdown" | "chop" | "overextended";
};

type CoreScenarioBehavior = {
  "15m": ScenarioBehaviorEntry;
  "1h": ScenarioBehaviorEntry;
  "4h": ScenarioBehaviorEntry;
  "1d": ScenarioBehaviorEntry;
};

function buildScenarioBehavior(
  behavior: CoreScenarioBehavior & Partial<Pick<Record<Timeframe, ScenarioBehaviorEntry>, "3d" | "1w" | "1M">>
): Record<Timeframe, ScenarioBehaviorEntry> {
  const threeDay = behavior["3d"] ?? {
    ...behavior["1d"],
    drift: Number((behavior["1d"].drift * 1.05).toFixed(2)),
    volatility: Number((behavior["1d"].volatility * 0.98).toFixed(2)),
    volumeTrend: Number((behavior["1d"].volumeTrend * 1.02).toFixed(2))
  };
  const weekly = behavior["1w"] ?? {
    ...threeDay,
    drift: Number((threeDay.drift * 1.05).toFixed(2)),
    volatility: Number((threeDay.volatility * 0.97).toFixed(2)),
    volumeTrend: Number((threeDay.volumeTrend * 1.03).toFixed(2))
  };
  const monthly = behavior["1M"] ?? {
    ...weekly,
    drift: Number((weekly.drift * 1.04).toFixed(2)),
    volatility: Number((weekly.volatility * 0.96).toFixed(2)),
    volumeTrend: Number((weekly.volumeTrend * 1.02).toFixed(2))
  };

  return {
    "15m": behavior["15m"],
    "1h": behavior["1h"],
    "4h": behavior["4h"],
    "1d": behavior["1d"],
    "3d": threeDay,
    "1w": weekly,
    "1M": monthly
  };
}

const TIMEFRAMES: Timeframe[] = ["15m", "1h", "4h", "1d", "3d", "1w", "1M"];
const LIVE_FETCH_TIMEFRAMES: readonly Timeframe[] = ["15m", "1h", "1d"];
const DEFAULT_CRYPTO_QUOTE_ASSET = "USDT";
const BINANCE_API_BASE = "https://api.binance.com";
const BINANCE_API_BASES = [BINANCE_API_BASE, "https://data-api.binance.vision"] as const;
const ALPHA_VANTAGE_API_BASE = "https://www.alphavantage.co/query";
const REQUEST_TIMEOUT_MS = 2500;
const AUTO_FALLBACK_DATA_COMPLETENESS = 58;
const MAX_CANDLES_PER_TIMEFRAME = 1000;
const DAY_IN_MS = 24 * 60 * 60 * 1000;
const SCENARIO_HINTS = ["TREND", "BREAKOUT", "CHOPPY", "RANGE", "LOWLIQ", "CONFLICT", "OVEREXT", "HTF", "INCOMPLETE", "BEAR", "SHORT"] as const;
const HISTORICAL_RANGE_TO_DAYS: Record<HistoricalRange, number> = {
  "30d": 30,
  "90d": 90,
  "180d": 180
};
const MIN_CANDLES_BY_TIMEFRAME: Record<Timeframe, number> = {
  "15m": 96,
  "1h": 168,
  "4h": 84,
  "1d": 120,
  "3d": 40,
  "1w": 26,
  "1M": 12
};
const MAX_CANDLES_BY_TIMEFRAME: Record<Timeframe, number> = {
  "15m": 192,
  "1h": 336,
  "4h": 168,
  "1d": 730,
  "3d": 244,
  "1w": 104,
  "1M": 36
};

export const DEFAULT_HISTORICAL_RANGE: HistoricalRange = config.defaultHistoricalRange;

type AlphaVantageForexQuoteResponse = {
  "Realtime Currency Exchange Rate"?: {
    "1. From_Currency Code"?: string;
    "3. To_Currency Code"?: string;
    "5. Exchange Rate"?: string;
    "8. Bid Price"?: string;
    "9. Ask Price"?: string;
  };
  Note?: string;
  Information?: string;
  "Error Message"?: string;
};

type AlphaVantageForexSeriesEntry = {
  "1. open"?: string;
  "2. high"?: string;
  "3. low"?: string;
  "4. close"?: string;
};

type AlphaVantageForexTimeSeriesResponse = {
  "Meta Data"?: Record<string, string>;
  "Time Series FX (15min)"?: Record<string, AlphaVantageForexSeriesEntry>;
  "Time Series FX (60min)"?: Record<string, AlphaVantageForexSeriesEntry>;
  "Time Series FX (Daily)"?: Record<string, AlphaVantageForexSeriesEntry>;
  "Time Series FX (Weekly)"?: Record<string, AlphaVantageForexSeriesEntry>;
  "Time Series FX (Monthly)"?: Record<string, AlphaVantageForexSeriesEntry>;
  Note?: string;
  Information?: string;
  "Error Message"?: string;
};

type BinanceExchangeInfoSymbol = {
  symbol?: string;
  baseAsset?: string;
  quoteAsset?: string;
};

type BinanceExchangeInfoResponse = {
  symbols?: BinanceExchangeInfoSymbol[];
};

type BinanceMarketSymbol = {
  symbol: string;
  baseAsset: string;
  quoteAsset: string;
};

export const ANALYSIS_HISTORY_OPTIONS: MarketDataHistoryOptions = Object.freeze({
  minLookbackDays: HISTORICAL_RANGE_TO_DAYS[DEFAULT_HISTORICAL_RANGE],
  requestedRange: DEFAULT_HISTORICAL_RANGE
});

export function createAnalysisHistoryOptions(
  range: HistoricalRange = DEFAULT_HISTORICAL_RANGE,
  startDate?: string | null,
  endDate?: string | null
): MarketDataHistoryOptions {
  const explicitRangeDays = resolveExplicitRangeDays(startDate ?? null, endDate ?? null);

  return {
    minLookbackDays: explicitRangeDays ?? HISTORICAL_RANGE_TO_DAYS[range],
    requestedRange: range,
    startDate: startDate ?? null,
    endDate: endDate ?? null
  };
}

function resolveExplicitRangeDays(startDate: string | null, endDate: string | null): number | null {
  if (!startDate && !endDate) {
    return null;
  }

  const start = Date.parse(`${startDate ?? endDate ?? new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);
  const end = Date.parse(`${endDate ?? new Date().toISOString().slice(0, 10)}T23:59:59.999Z`);

  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
    return null;
  }

  return Math.max(1, Math.ceil((end - start) / DAY_IN_MS) + 1);
}

function hashSeed(value: string): number {
  return Array.from(value).reduce((acc, char) => acc + char.charCodeAt(0), 17);
}

function stripPairDecorators(assetInput: string): string {
  return assetInput.toUpperCase().replace(/[^A-Z0-9/]/g, "");
}

function compactPairInput(assetInput: string): string {
  return stripPairDecorators(assetInput).replace("/", "");
}

function splitForexPair(assetInput: string): { base: string; quote: string } | null {
  const cleaned = stripPairDecorators(assetInput);
  let base = "";
  let quote = "";

  if (cleaned.includes("/")) {
    const parts = cleaned.split("/");
    if (parts.length !== 2) {
      return null;
    }

    [base, quote] = parts;
  } else {
    const compact = cleaned.replace("/", "");
    if (compact.length !== 6) {
      return null;
    }

    base = compact.slice(0, 3);
    quote = compact.slice(3, 6);
  }

  if (!/^[A-Z]{3}$/.test(base) || !/^[A-Z]{3}$/.test(quote)) {
    return null;
  }

  return { base, quote };
}

function normalizeBaseAsset(assetInput: string): string {
  const cleaned = stripPairDecorators(assetInput);

  if (cleaned.includes("/")) {
    return cleaned.split("/")[0] ?? cleaned;
  }

  if (cleaned.endsWith(DEFAULT_CRYPTO_QUOTE_ASSET) && cleaned.length > DEFAULT_CRYPTO_QUOTE_ASSET.length) {
    return cleaned.slice(0, -DEFAULT_CRYPTO_QUOTE_ASSET.length);
  }

  return cleaned;
}

function inferTickerOrPair(assetInput: string): string {
  const cleaned = stripPairDecorators(assetInput);

  if (cleaned.includes("/")) {
    return cleaned;
  }

  const compact = compactPairInput(cleaned);
  if (compact.length <= 5) {
    return `${compact}${DEFAULT_CRYPTO_QUOTE_ASSET}`;
  }

  return compact;
}

function parseExplicitMarketType(input: string | undefined): AssetMarket | null {
  if (input === "crypto" || input === "forex") {
    return input;
  }

  return null;
}

function resolveAssetMarket(assetInput: string, marketType?: AssetMarket): AssetMarket {
  return parseExplicitMarketType(marketType) ?? "crypto";
}

function normalizeForexPair(assetInput: string): { base: string; quote: string; pair: string; yahooSymbol: string } {
  const pair = splitForexPair(assetInput);

  if (!pair) {
    throw new Error(`Unsupported forex pair "${assetInput}". Expected a 6-letter symbol like EURUSD or EUR/USD.`);
  }

  return {
    base: pair.base,
    quote: pair.quote,
    pair: `${pair.base}/${pair.quote}`,
    yahooSymbol: `${pair.base}${pair.quote}=X`
  };
}

function timeframeToMilliseconds(timeframe: Timeframe): number {
  if (timeframe === "15m") {
    return 15 * 60 * 1000;
  }
  if (timeframe === "1h") {
    return 60 * 60 * 1000;
  }
  if (timeframe === "4h") {
    return 4 * 60 * 60 * 1000;
  }
  if (timeframe === "1d") {
    return DAY_IN_MS;
  }
  if (timeframe === "3d") {
    return 3 * DAY_IN_MS;
  }
  if (timeframe === "1w") {
    return 7 * DAY_IN_MS;
  }
  return 30 * DAY_IN_MS;
}

function resolveCandleCount(timeframe: Timeframe, historyOptions?: MarketDataHistoryOptions): number {
  const minCandles = MIN_CANDLES_BY_TIMEFRAME[timeframe];
  const maxCandles = Math.min(MAX_CANDLES_BY_TIMEFRAME[timeframe], MAX_CANDLES_PER_TIMEFRAME);
  const minLookbackDays = historyOptions?.minLookbackDays;
  if (typeof minLookbackDays !== "number" || !Number.isFinite(minLookbackDays) || minLookbackDays <= 0) {
    return maxCandles;
  }

  const candlesForLookback = Math.ceil((minLookbackDays * DAY_IN_MS) / timeframeToMilliseconds(timeframe));
  return clamp(candlesForLookback, minCandles, maxCandles);
}

function trimCandlesToHistoryWindow(candles: Candle[], historyOptions?: MarketDataHistoryOptions): Candle[] {
  if (candles.length === 0) {
    return candles;
  }

  const startDate = historyOptions?.startDate ?? null;
  const endDate = historyOptions?.endDate ?? null;
  if (!startDate && !endDate) {
    return candles;
  }

  const startTime = startDate ? Date.parse(`${startDate}T00:00:00.000Z`) : Number.NEGATIVE_INFINITY;
  const endTime = endDate ? Date.parse(`${endDate}T23:59:59.999Z`) : Number.POSITIVE_INFINITY;
  const filtered = candles.filter((candle) => {
    const timestamp = Date.parse(candle.timestamp);
    return timestamp >= startTime && timestamp <= endTime;
  });

  return filtered.length > 0 ? filtered : candles;
}

function buildCompleteTimeframeCandles(
  baseCandles: Pick<Record<Timeframe, Candle[]>, "15m" | "1h" | "1d">,
  historyOptions?: MarketDataHistoryOptions
): Record<Timeframe, Candle[]> {
  const fifteenMinute = trimCandlesToHistoryWindow(baseCandles["15m"], historyOptions).slice(-resolveCandleCount("15m", historyOptions));
  const oneHour = trimCandlesToHistoryWindow(baseCandles["1h"], historyOptions).slice(-resolveCandleCount("1h", historyOptions));
  const oneDay = trimCandlesToHistoryWindow(baseCandles["1d"], historyOptions).slice(-resolveCandleCount("1d", historyOptions));
  const fourHour = trimCandlesToHistoryWindow(aggregateCandles(oneHour, 4), historyOptions).slice(-resolveCandleCount("4h", historyOptions));
  const threeDay = trimCandlesToHistoryWindow(aggregateCandles(oneDay, 3), historyOptions).slice(-resolveCandleCount("3d", historyOptions));
  const weekly = trimCandlesToHistoryWindow(aggregateCandles(oneDay, 7), historyOptions).slice(-resolveCandleCount("1w", historyOptions));
  const monthly = trimCandlesToHistoryWindow(aggregateCandles(oneDay, 30), historyOptions).slice(-resolveCandleCount("1M", historyOptions));

  return {
    "15m": fifteenMinute.length > 0 ? fifteenMinute : baseCandles["15m"],
    "1h": oneHour.length > 0 ? oneHour : baseCandles["1h"],
    "4h": fourHour.length > 0 ? fourHour : oneHour,
    "1d": oneDay.length > 0 ? oneDay : baseCandles["1d"],
    "3d": threeDay.length > 0 ? threeDay : oneDay,
    "1w": weekly.length > 0 ? weekly : oneDay,
    "1M": monthly.length > 0 ? monthly : oneDay
  };
}

function inferScenario(assetInput: string): ScenarioProfile {
  const input = assetInput.toUpperCase();
  const base: ScenarioProfile = {
    scenarioTag: "default-trend",
    tickerOrPair: inferTickerOrPair(input),
    resolvedAsset: normalizeBaseAsset(input),
    basePrice: 42000,
    change24hPct: 2.8,
    volume24h: 950_000_000,
    dataCompleteness: 100,
    behavior: buildScenarioBehavior({
      "15m": { drift: 0.25, volatility: 1.1, volumeTrend: 0.2, pattern: "trend-up" },
      "1h": { drift: 0.35, volatility: 1.3, volumeTrend: 0.25, pattern: "trend-up" },
      "4h": { drift: 0.55, volatility: 1.5, volumeTrend: 0.35, pattern: "trend-up" },
      "1d": { drift: 0.6, volatility: 1.8, volumeTrend: 0.4, pattern: "trend-up" }
    }),
    spreadBps: 4,
    liquidityScore: 88,
    slippageRisk: "low",
    orderBookQuality: "strong",
    catalystSummary: "No major catalyst detected. Technicals are carrying the move.",
    catalystRisk: "low"
  };

  if (input.includes("BREAKOUT")) {
    return {
      ...base,
      scenarioTag: "clean-breakout",
      basePrice: 3100,
      change24hPct: 5.4,
      behavior: buildScenarioBehavior({
        "15m": { drift: 0.4, volatility: 1.3, volumeTrend: 0.4, pattern: "breakout" },
        "1h": { drift: 0.55, volatility: 1.5, volumeTrend: 0.5, pattern: "breakout" },
        "4h": { drift: 0.45, volatility: 1.7, volumeTrend: 0.55, pattern: "trend-up" },
        "1d": { drift: 0.35, volatility: 1.9, volumeTrend: 0.4, pattern: "trend-up" }
      })
    };
  }

  if (input.includes("CHOPPY") || input.includes("RANGE")) {
    return {
      ...base,
      scenarioTag: "choppy-range",
      basePrice: 1.24,
      change24hPct: 0.3,
      volume24h: 42_000_000,
      behavior: buildScenarioBehavior({
        "15m": { drift: 0.02, volatility: 1.6, volumeTrend: -0.15, pattern: "chop" },
        "1h": { drift: 0.01, volatility: 1.5, volumeTrend: -0.1, pattern: "range" },
        "4h": { drift: 0, volatility: 1.4, volumeTrend: -0.08, pattern: "range" },
        "1d": { drift: 0, volatility: 1.2, volumeTrend: -0.05, pattern: "range" }
      }),
      spreadBps: 14,
      liquidityScore: 60,
      slippageRisk: "moderate",
      orderBookQuality: "mixed",
      catalystSummary: "No clear catalyst. Market is rotational and indecisive.",
      catalystRisk: "none"
    };
  }

  if (input.includes("LOWLIQ")) {
    return {
      ...base,
      scenarioTag: "low-liquidity",
      basePrice: 0.084,
      change24hPct: 7.8,
      volume24h: 1_500_000,
      behavior: buildScenarioBehavior({
        "15m": { drift: 0.18, volatility: 2.8, volumeTrend: 0.2, pattern: "breakout" },
        "1h": { drift: 0.2, volatility: 2.6, volumeTrend: 0.18, pattern: "trend-up" },
        "4h": { drift: 0.24, volatility: 2.5, volumeTrend: 0.12, pattern: "trend-up" },
        "1d": { drift: 0.28, volatility: 2.4, volumeTrend: 0.08, pattern: "trend-up" }
      }),
      spreadBps: 75,
      liquidityScore: 28,
      slippageRisk: "high",
      orderBookQuality: "weak",
      catalystSummary: "Move looks sharp, but participation is thin and execution risk is elevated.",
      catalystRisk: "moderate"
    };
  }

  if (input.includes("CONFLICT")) {
    return {
      ...base,
      scenarioTag: "conflicting-timeframes",
      basePrice: 178,
      change24hPct: -1.2,
      behavior: buildScenarioBehavior({
        "15m": { drift: 0.35, volatility: 1.4, volumeTrend: 0.15, pattern: "trend-up" },
        "1h": { drift: 0.15, volatility: 1.5, volumeTrend: 0.1, pattern: "breakout" },
        "4h": { drift: -0.35, volatility: 1.8, volumeTrend: 0.05, pattern: "trend-down" },
        "1d": { drift: -0.45, volatility: 1.7, volumeTrend: -0.08, pattern: "trend-down" },
        "3d": { drift: -0.4, volatility: 1.75, volumeTrend: -0.07, pattern: "trend-down" },
        "1w": { drift: -0.3, volatility: 1.6, volumeTrend: -0.05, pattern: "trend-down" }
      }),
      spreadBps: 10,
      liquidityScore: 76,
      slippageRisk: "moderate",
      orderBookQuality: "mixed",
      catalystSummary: "Lower timeframe rebound is fighting a still-bearish higher timeframe structure.",
      catalystRisk: "low"
    };
  }

  if (input.includes("OVEREXT")) {
    return {
      ...base,
      scenarioTag: "overextended-breakout",
      basePrice: 128,
      change24hPct: 12.6,
      behavior: buildScenarioBehavior({
        "15m": { drift: 0.7, volatility: 2.2, volumeTrend: 0.05, pattern: "overextended" },
        "1h": { drift: 0.8, volatility: 2.1, volumeTrend: 0.02, pattern: "overextended" },
        "4h": { drift: 0.65, volatility: 2.0, volumeTrend: 0.08, pattern: "breakout" },
        "1d": { drift: 0.5, volatility: 1.9, volumeTrend: 0.12, pattern: "trend-up" },
        "1w": { drift: 0.42, volatility: 1.8, volumeTrend: 0.15, pattern: "trend-up" },
        "1M": { drift: 0.34, volatility: 1.65, volumeTrend: 0.18, pattern: "trend-up" }
      }),
      spreadBps: 8,
      liquidityScore: 81,
      slippageRisk: "moderate",
      orderBookQuality: "strong",
      catalystSummary: "Momentum remains positive, but price is stretched well above recent mean levels.",
      catalystRisk: "moderate"
    };
  }

  if (input.includes("HTF")) {
    return {
      ...base,
      scenarioTag: "htf-trend-poor-intraday-entry",
      basePrice: 2650,
      change24hPct: 1.1,
      behavior: buildScenarioBehavior({
        "15m": { drift: -0.08, volatility: 1.7, volumeTrend: -0.1, pattern: "range" },
        "1h": { drift: -0.05, volatility: 1.5, volumeTrend: -0.08, pattern: "chop" },
        "4h": { drift: 0.4, volatility: 1.4, volumeTrend: 0.18, pattern: "trend-up" },
        "1d": { drift: 0.55, volatility: 1.3, volumeTrend: 0.22, pattern: "trend-up" }
      }),
      spreadBps: 5,
      liquidityScore: 86,
      slippageRisk: "low",
      orderBookQuality: "strong",
      catalystSummary: "Higher timeframe trend is constructive, but lower timeframe entry quality is currently poor.",
      catalystRisk: "low"
    };
  }

  if (input.includes("INCOMPLETE")) {
    return {
      ...base,
      scenarioTag: "incomplete-data",
      basePrice: 14.2,
      change24hPct: 0.8,
      volume24h: 18_000_000,
      dataCompleteness: 58,
      behavior: buildScenarioBehavior({
        "15m": { drift: 0.05, volatility: 1.4, volumeTrend: -0.05, pattern: "range" },
        "1h": { drift: 0.08, volatility: 1.3, volumeTrend: -0.04, pattern: "range" },
        "4h": { drift: 0.12, volatility: 1.35, volumeTrend: 0.03, pattern: "trend-up" },
        "1d": { drift: 0.1, volatility: 1.4, volumeTrend: 0.05, pattern: "trend-up" }
      }),
      catalystSummary: "Tool coverage is partial, so any directional conclusion should carry reduced confidence.",
      catalystRisk: "low"
    };
  }

  if (input.includes("BEAR") || input.includes("SHORT")) {
    return {
      ...base,
      scenarioTag: "bear-trend",
      basePrice: 74,
      change24hPct: -4.4,
      behavior: buildScenarioBehavior({
        "15m": { drift: -0.22, volatility: 1.2, volumeTrend: 0.18, pattern: "trend-down" },
        "1h": { drift: -0.3, volatility: 1.4, volumeTrend: 0.24, pattern: "trend-down" },
        "4h": { drift: -0.42, volatility: 1.6, volumeTrend: 0.3, pattern: "trend-down" },
        "1d": { drift: -0.5, volatility: 1.8, volumeTrend: 0.35, pattern: "trend-down" },
        "1M": { drift: -0.62, volatility: 1.95, volumeTrend: 0.4, pattern: "trend-down" }
      }),
      catalystSummary: "Sellers are in control and rallies are being sold into resistance.",
      catalystRisk: "low"
    };
  }

  return base;
}

function isScenarioInput(assetInput: string): boolean {
  const normalized = assetInput.toUpperCase();
  return SCENARIO_HINTS.some((hint) => normalized.includes(hint));
}

function generateCandles(
  timeframe: Timeframe,
  profile: ScenarioProfile,
  count = MAX_CANDLES_PER_TIMEFRAME
): Candle[] {
  const behavior = profile.behavior[timeframe];
  const seed = hashSeed(`${profile.scenarioTag}-${timeframe}-${profile.tickerOrPair}`);
  const candles: Candle[] = [];
  let price = profile.basePrice * (
    timeframe === "15m"
      ? 0.99
      : timeframe === "1h"
        ? 1
      : timeframe === "4h"
        ? 1.02
        : timeframe === "1d"
          ? 1.05
          : timeframe === "3d"
            ? 1.06
            : timeframe === "1w"
              ? 1.08
              : 1.12
  );
  let volumeBase = profile.volume24h / count;
  const stepMs =
    timeframe === "15m"
      ? 15 * 60 * 1000
      : timeframe === "1h"
        ? 60 * 60 * 1000
        : timeframe === "4h"
          ? 4 * 60 * 60 * 1000
          : timeframe === "1d"
            ? 24 * 60 * 60 * 1000
            : timeframe === "3d"
              ? 3 * 24 * 60 * 60 * 1000
              : timeframe === "1w"
                ? 7 * 24 * 60 * 60 * 1000
                : 30 * 24 * 60 * 60 * 1000;

  for (let index = 0; index < count; index += 1) {
    const wave = Math.sin((index + seed) / 11) * behavior.volatility;
    const noise = Math.cos((index + seed) / 7) * (behavior.volatility * 0.4);
    const drift = behavior.drift;

    let deltaPct = drift + wave * 0.08 + noise * 0.03;

    if (behavior.pattern === "range") {
      deltaPct = Math.sin((index + seed) / 5) * 0.35;
    } else if (behavior.pattern === "chop") {
      deltaPct = Math.sin((index + seed) / 3) * 0.5 + Math.cos((index + seed) / 2) * 0.3;
    } else if (behavior.pattern === "breakout" && index > count - 40) {
      deltaPct += 0.6;
      volumeBase *= 1.003;
    } else if (behavior.pattern === "breakdown" && index > count - 40) {
      deltaPct -= 0.6;
      volumeBase *= 1.003;
    } else if (behavior.pattern === "overextended" && index > count - 25) {
      deltaPct += 0.9 - index / count * 0.12;
      volumeBase *= 0.999;
    }

    const open = price;
    const close = Math.max(0.0001, open * (1 + deltaPct / 100));
    const wickPct = Math.abs(wave) * 0.2 + behavior.volatility * 0.1;
    const high = Math.max(open, close) * (1 + wickPct / 100);
    const low = Math.min(open, close) * (1 - wickPct / 100);
    const volumeMultiplier =
      1 + behavior.volumeTrend * index / count + Math.max(-0.25, Math.min(0.6, Math.sin((index + seed) / 9) * 0.15));
    const volume = Math.max(100, volumeBase * volumeMultiplier);
    const timestamp = new Date(Date.now() - (count - index) * stepMs).toISOString();

    candles.push({
      timestamp,
      open: Number(open.toFixed(6)),
      high: Number(high.toFixed(6)),
      low: Number(low.toFixed(6)),
      close: Number(close.toFixed(6)),
      volume: Number(volume.toFixed(2))
    });

    price = close;
  }

  return candles;
}

async function requestJson<T>(input: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const headers = new Headers(init?.headers);
    if (!headers.has("Accept")) {
      headers.set("Accept", "application/json");
    }
    if (!headers.has("User-Agent")) {
      headers.set("User-Agent", "Mozilla/5.0");
    }

    const response = await fetch(input, {
      ...init,
      signal: controller.signal,
      headers
    });

    if (!response.ok) {
      const body = await response.text();
      const detail = body ? `${response.status} ${response.statusText}: ${body}` : `${response.status} ${response.statusText}`;
      throw new Error(detail);
    }

    return (await response.json()) as T;
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error(`Request timed out after ${REQUEST_TIMEOUT_MS}ms for ${input}.`);
    }
    throw error instanceof Error ? error : new Error("Unknown request error.");
  } finally {
    clearTimeout(timeout);
  }
}

async function requestBinanceJson<T>(path: string, init?: RequestInit): Promise<T> {
  let lastError: Error | null = null;

  for (const baseUrl of BINANCE_API_BASES) {
    try {
      return await requestJson<T>(`${baseUrl}${path}`, init);
    } catch (error) {
      lastError = error instanceof Error ? error : new Error("Unknown Binance API error.");

      if (isBinanceInvalidSymbolError(lastError)) {
        throw lastError;
      }
    }
  }

  throw lastError ?? new Error(`Unable to reach Binance endpoint for path ${path}.`);
}

function parseBinanceMarketSymbol(payload: BinanceExchangeInfoResponse, requestedSymbol: string): BinanceMarketSymbol {
  const entry = payload.symbols?.find((symbol) => symbol.symbol?.toUpperCase() === requestedSymbol.toUpperCase());
  const symbol = entry?.symbol?.toUpperCase();
  const baseAsset = entry?.baseAsset?.toUpperCase();
  const quoteAsset = entry?.quoteAsset?.toUpperCase();

  if (!symbol || !baseAsset || !quoteAsset) {
    throw new Error(`Binance exchangeInfo returned no base/quote metadata for ${requestedSymbol}.`);
  }

  return {
    symbol,
    baseAsset,
    quoteAsset
  };
}

async function requestAlphaVantageJson<T>(params: Record<string, string>): Promise<T> {
  const apiKey = config.alphaVantageApiKey.trim();

  if (!apiKey) {
    throw new Error("Alpha Vantage API key is not configured.");
  }

  const query = new URLSearchParams({
    ...params,
    apikey: apiKey
  });

  return requestJson<T>(`${ALPHA_VANTAGE_API_BASE}?${query.toString()}`);
}

function isBinanceInvalidSymbolError(error: Error): boolean {
  const message = error.message.toLowerCase();
  return message.includes("invalid symbol") || message.includes("\"code\":-1121") || message.includes("symbol is invalid");
}

function summarizeErrorMessage(error: Error, maxLength = 220): string {
  const compact = error.message.replace(/\s+/g, " ").trim();
  if (!compact) {
    return "Unknown live-provider error.";
  }
  if (compact.length <= maxLength) {
    return compact;
  }
  return `${compact.slice(0, maxLength - 3)}...`;
}

function assertAlphaVantageSuccess(payload: {
  Note?: string;
  Information?: string;
  "Error Message"?: string;
}, context: string): void {
  const message = payload["Error Message"] ?? payload.Note ?? payload.Information;

  if (typeof message === "string" && message.trim()) {
    throw new Error(`Alpha Vantage ${context} failed: ${message.trim()}`);
  }
}

function aggregateCandles(candles: Candle[], groupSize: number): Candle[] {
  if (groupSize <= 1 || candles.length === 0) {
    return candles;
  }

  const aggregated: Candle[] = [];
  const aligned = candles.slice(candles.length % groupSize);

  for (let index = 0; index < aligned.length; index += groupSize) {
    const chunk = aligned.slice(index, index + groupSize);
    if (chunk.length < groupSize) {
      continue;
    }

    aggregated.push({
      timestamp: chunk[0].timestamp,
      open: chunk[0].open,
      high: Math.max(...chunk.map((entry) => entry.high)),
      low: Math.min(...chunk.map((entry) => entry.low)),
      close: chunk.at(-1)?.close ?? chunk[0].close,
      volume: chunk.reduce((sum, entry) => sum + entry.volume, 0)
    });
  }

  return aggregated;
}

function parseAlphaVantageCandles(
  payload: AlphaVantageForexTimeSeriesResponse,
  timeframe: Timeframe,
  assetInput: string
): Candle[] {
  assertAlphaVantageSuccess(payload, `request for ${assetInput}`);

  const series =
    payload["Time Series FX (15min)"]
    ?? payload["Time Series FX (60min)"]
    ?? payload["Time Series FX (Daily)"]
    ?? payload["Time Series FX (Weekly)"]
    ?? payload["Time Series FX (Monthly)"];

  if (!series || typeof series !== "object") {
    throw new Error(`Alpha Vantage returned no usable ${timeframe} candles for ${assetInput}.`);
  }

  const candles = Object.entries(series)
    .map(([timestamp, entry]) => {
      const open = toNumber(entry["1. open"]);
      const high = toNumber(entry["2. high"]);
      const low = toNumber(entry["3. low"]);
      const close = toNumber(entry["4. close"]);

      if (open == null || high == null || low == null || close == null) {
        return null;
      }

      return {
        timestamp: new Date(timestamp).toISOString(),
        open,
        high,
        low,
        close,
        volume: 0
      } satisfies Candle;
    })
    .filter((entry): entry is Candle => entry !== null)
    .sort((left, right) => left.timestamp.localeCompare(right.timestamp));

  if (candles.length === 0) {
    throw new Error(`Alpha Vantage returned no usable ${timeframe} candles for ${assetInput}.`);
  }

  return candles;
}

function isRecoverableLiveDataError(error: Error): boolean {
  if (isBinanceInvalidSymbolError(error)) {
    return false;
  }

  const message = error.message.toLowerCase();

  const nonRecoverableHints = [
    "unable to resolve a binance trading pair",
    "unable to resolve coingecko asset id",
    "returned no market data",
    "returned no usd quote",
    "returned no rate"
  ];
  if (nonRecoverableHints.some((hint) => message.includes(hint))) {
    return false;
  }

  const recoverableHints = [
    "operation was aborted",
    "timed out",
    "timeout",
    "fetch failed",
    "network",
    "connection reset",
    "econnreset",
    "enotfound",
    "eai_again",
    "too many requests",
    "service unavailable",
    "bad gateway",
    "gateway timeout",
    "unable to reach binance endpoint",
    "binance may be unreachable or blocking requests",
    "alpha vantage",
    "429",
    "502",
    "503",
    "504"
  ];

  return recoverableHints.some((hint) => message.includes(hint));
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function toNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === "string") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
}

function mapBinanceInterval(timeframe: Timeframe): string {
  if (timeframe === "15m") {
    return "15m";
  }
  if (timeframe === "1h") {
    return "1h";
  }
  if (timeframe === "4h") {
    return "4h";
  }
  if (timeframe === "1d") {
    return "1d";
  }
  if (timeframe === "3d") {
    return "3d";
  }
  if (timeframe === "1w") {
    return "1w";
  }
  return "1M";
}

function mapAlphaVantageForexRequest(timeframe: Timeframe): {
  params: Record<string, string>;
  aggregateSize: number;
} {
  if (timeframe === "15m") {
    return {
      params: { function: "FX_INTRADAY", interval: "15min", outputsize: "full", datatype: "json" },
      aggregateSize: 1
    };
  }
  if (timeframe === "1h") {
    return {
      params: { function: "FX_INTRADAY", interval: "60min", outputsize: "full", datatype: "json" },
      aggregateSize: 1
    };
  }
  if (timeframe === "4h") {
    return {
      params: { function: "FX_INTRADAY", interval: "60min", outputsize: "full", datatype: "json" },
      aggregateSize: 4
    };
  }
  if (timeframe === "1d") {
    return {
      params: { function: "FX_DAILY", outputsize: "full", datatype: "json" },
      aggregateSize: 1
    };
  }
  if (timeframe === "3d") {
    return {
      params: { function: "FX_DAILY", outputsize: "full", datatype: "json" },
      aggregateSize: 3
    };
  }
  if (timeframe === "1w") {
    return {
      params: { function: "FX_WEEKLY", datatype: "json" },
      aggregateSize: 1
    };
  }

  return {
    params: { function: "FX_MONTHLY", datatype: "json" },
    aggregateSize: 1
  };
}

function computeForexLiquidityScore(spreadBps: number | null): number {
  if (spreadBps == null) {
    return 72;
  }
  if (spreadBps <= 2) {
    return 92;
  }
  if (spreadBps <= 5) {
    return 86;
  }
  if (spreadBps <= 10) {
    return 78;
  }
  if (spreadBps <= 20) {
    return 66;
  }

  return 52;
}

function providerNote(provider: string, detail: string, url?: string): SourceNote {
  const note: SourceNote = {
    provider,
    detail,
    timestamp: new Date().toISOString()
  };

  if (url) {
    note.url = url;
  }

  return note;
}

function computeLiquidityScore(volume24h: number | null, spreadBps: number | null): number {
  const volumeScore =
    volume24h == null
      ? 30
      : volume24h >= 5_000_000_000
        ? 96
        : volume24h >= 1_000_000_000
          ? 90
          : volume24h >= 250_000_000
            ? 82
            : volume24h >= 50_000_000
              ? 72
              : volume24h >= 10_000_000
                ? 60
                : volume24h >= 2_000_000
                  ? 46
                  : 28;
  const spreadPenalty = spreadBps == null ? 10 : clamp(spreadBps * 1.5, 0, 42);

  return clamp(Math.round(volumeScore - spreadPenalty), 10, 98);
}

function classifySlippage(liquidityScore: number, spreadBps: number | null): "low" | "moderate" | "high" {
  if (liquidityScore >= 80 && (spreadBps ?? 999) <= 10) {
    return "low";
  }
  if (liquidityScore >= 55 && (spreadBps ?? 999) <= 35) {
    return "moderate";
  }
  return "high";
}

function classifyOrderBook(liquidityScore: number, spreadBps: number | null): "strong" | "mixed" | "weak" {
  if (liquidityScore >= 80 && (spreadBps ?? 999) <= 10) {
    return "strong";
  }
  if (liquidityScore >= 55 && (spreadBps ?? 999) <= 35) {
    return "mixed";
  }
  return "weak";
}

function computeDataCompleteness(params: {
  candleSources: number;
  quoteSources: number;
  hasSpread: boolean;
  hasMarketCap: boolean;
}): number {
  const score =
    40
    + params.candleSources * 20
    + params.quoteSources * 15
    + (params.hasSpread ? 10 : 0)
    + (params.hasMarketCap ? 10 : 0);

  return clamp(score, 45, 100);
}

class ScenarioMarketDataAdapter implements MarketDataAdapter {
  async fetchOHLCV(
    assetInput: string,
    timeframe: Timeframe,
    historyOptions?: MarketDataHistoryOptions
  ): Promise<Candle[]> {
    return generateCandles(timeframe, inferScenario(assetInput), resolveCandleCount(timeframe, historyOptions));
  }

  async fetchCurrentPriceContext(assetInput: string, marketType?: AssetMarket): Promise<PriceContext> {
    const profile = inferScenario(assetInput);
    const resolvedMarket = resolveAssetMarket(assetInput, marketType);
    const forexPair = resolvedMarket === "forex" ? normalizeForexPair(assetInput) : null;
    const intradayCandles = generateCandles("15m", profile, resolveCandleCount("15m", ANALYSIS_HISTORY_OPTIONS));
    const lastPrice = intradayCandles.at(-1)?.close ?? profile.basePrice;
    const priorPrice = intradayCandles.at(-97)?.close ?? intradayCandles[0]?.close ?? lastPrice;
    const change24hPct = priorPrice === 0 ? profile.change24hPct : Number((((lastPrice - priorPrice) / priorPrice) * 100).toFixed(2));

    return {
      asset: forexPair?.base ?? profile.resolvedAsset,
      tickerOrPair: forexPair?.pair.replace("/", "") ?? profile.tickerOrPair,
      lastPrice,
      change24hPct,
      volume24h: profile.volume24h
    };
  }

  async fetchMarketDataBundle(
    assetInput: string,
    enableNewsContext: boolean,
    historyOptions?: MarketDataHistoryOptions,
    marketType?: AssetMarket
  ): Promise<MarketDataBundle> {
    const profile = inferScenario(assetInput);
    const resolvedMarket = resolveAssetMarket(assetInput, marketType);
    const forexPair = resolvedMarket === "forex" ? normalizeForexPair(assetInput) : null;
    const candles = buildCompleteTimeframeCandles({
      "15m": generateCandles("15m", profile, resolveCandleCount("15m", historyOptions)),
      "1h": generateCandles("1h", profile, resolveCandleCount("1h", historyOptions)),
      "1d": generateCandles("1d", profile, resolveCandleCount("1d", historyOptions))
    }, historyOptions);
    const indicators = fetchIndicatorSnapshots(candles);
    const liquidity = fetchLiquidityContext({
      liquidityScore: profile.liquidityScore,
      spreadBps: profile.spreadBps,
      slippageRisk: profile.slippageRisk,
      orderBookQuality: profile.orderBookQuality,
      candles
    });
    const volatility = fetchVolatilityContext(candles, indicators);
    const news = await fetchNewsContext({
      enabled: enableNewsContext,
      assetInput,
      marketType: resolvedMarket,
      tickerOrPair: forexPair?.pair.replace("/", "") ?? profile.tickerOrPair,
      fallbackSummary: profile.catalystSummary,
      fallbackRisk: profile.catalystRisk
    });
    const lastPrice = candles["15m"].at(-1)?.close ?? profile.basePrice;
    const priorPrice = candles["15m"].at(-97)?.close ?? candles["15m"][0]?.close ?? lastPrice;
    const change24hPct = priorPrice === 0 ? profile.change24hPct : Number((((lastPrice - priorPrice) / priorPrice) * 100).toFixed(2));

    return {
      assetInput,
      marketType: resolvedMarket,
      resolvedAsset: forexPair?.base ?? profile.resolvedAsset,
      tickerOrPair: forexPair?.pair.replace("/", "") ?? profile.tickerOrPair,
      sourceNotes: [
        providerNote(
          "scenario-adapter",
          `Generated deterministic ${profile.scenarioTag} market data for ${forexPair?.pair ?? profile.tickerOrPair} for evaluation or demo use.`
        )
      ],
      priceContext: {
        asset: forexPair?.base ?? profile.resolvedAsset,
        tickerOrPair: forexPair?.pair.replace("/", "") ?? profile.tickerOrPair,
        lastPrice,
        change24hPct,
        volume24h: profile.volume24h
      },
      candles,
      indicators,
      liquidity,
      volatility,
      news,
      dataCompleteness: profile.dataCompleteness,
      scenarioTag: profile.scenarioTag
    };
  }
}

class LiveCryptoMarketDataAdapter implements MarketDataAdapter {
  private binanceSymbolCache = new Map<string, BinanceMarketSymbol>();

  async fetchOHLCV(
    assetInput: string,
    timeframe: Timeframe,
    historyOptions?: MarketDataHistoryOptions
  ): Promise<Candle[]> {
    const { symbol } = await this.resolveBinanceMarket(assetInput);
    const interval = mapBinanceInterval(timeframe);
    const targetCandleCount = resolveCandleCount(timeframe, historyOptions);
    const entries: Array<[number, string, string, string, string, string]> = [];
    let endTime: number | null = null;

    while (entries.length < targetCandleCount) {
      const limit = Math.min(MAX_CANDLES_PER_TIMEFRAME, targetCandleCount - entries.length);
      const searchParams = new URLSearchParams({
        symbol,
        interval,
        limit: String(limit)
      });

      if (endTime !== null) {
        searchParams.set("endTime", String(endTime));
      }

      const payload = await requestBinanceJson<Array<[number, string, string, string, string, string]>>(
        `/api/v3/klines?${searchParams.toString()}`
      );

      if (!Array.isArray(payload) || payload.length === 0) {
        break;
      }

      entries.unshift(...payload);
      endTime = payload[0][0] - 1;

      if (payload.length < limit) {
        break;
      }
    }

    if (entries.length === 0) {
      throw new Error(`No OHLCV data returned for ${assetInput} on ${timeframe}.`);
    }

    return entries.slice(-targetCandleCount).map((entry) => ({
      timestamp: new Date(entry[0]).toISOString(),
      open: Number(entry[1]),
      high: Number(entry[2]),
      low: Number(entry[3]),
      close: Number(entry[4]),
      volume: Number(entry[5])
    }));
  }

  async fetchCurrentPriceContext(assetInput: string): Promise<PriceContext> {
    const quote = await this.fetchBinanceTickerQuote(assetInput);
    return {
      asset: quote.asset,
      tickerOrPair: quote.tickerOrPair,
      lastPrice: quote.lastPrice,
      change24hPct: quote.change24hPct,
      volume24h: quote.volume24h
    };
  }

  async fetchMarketDataBundle(
    assetInput: string,
    enableNewsContext: boolean,
    historyOptions?: MarketDataHistoryOptions
  ): Promise<MarketDataBundle> {
    const [quote, liquidityProbe, ...candleEntries] = await Promise.all([
      this.fetchBinanceTickerQuote(assetInput),
      this.fetchLiquidityProbe(assetInput),
      ...LIVE_FETCH_TIMEFRAMES.map(async (timeframe) => [timeframe, await this.fetchOHLCV(assetInput, timeframe, historyOptions)] as const)
    ]);
    const baseCandles = Object.fromEntries(candleEntries) as Pick<Record<Timeframe, Candle[]>, "15m" | "1h" | "1d">;
    const candles = buildCompleteTimeframeCandles(baseCandles, historyOptions);
    const indicators = fetchIndicatorSnapshots(candles);
    const liquidity = fetchLiquidityContext({
      liquidityScore: liquidityProbe.liquidityScore,
      spreadBps: liquidityProbe.spreadBps,
      slippageRisk: liquidityProbe.slippageRisk,
      orderBookQuality: liquidityProbe.orderBookQuality,
      candles
    });
    const volatility = fetchVolatilityContext(candles, indicators);
    const news = await fetchNewsContext({
      enabled: enableNewsContext,
      assetInput,
      marketType: "crypto",
      tickerOrPair: quote.tickerOrPair,
      fallbackSummary: "Live market data loaded from Binance; no dedicated news adapter is configured.",
      fallbackRisk: "low"
    });
    const dataCompleteness = computeDataCompleteness({
      candleSources: 1,
      quoteSources: quote.sourceNotes.length > 0 ? 1 : 0,
      hasSpread: liquidityProbe.spreadBps != null,
      hasMarketCap: quote.marketCap != null
    });

    return {
      assetInput,
      marketType: "crypto",
      resolvedAsset: quote.asset,
      tickerOrPair: quote.tickerOrPair,
      sourceNotes: [
        ...quote.sourceNotes,
        ...liquidityProbe.sourceNotes,
        providerNote(
          "binance",
          `Fetched live ${LIVE_FETCH_TIMEFRAMES.join(", ")} candles for ${quote.tickerOrPair} and derived 4h/3d/1w/1M locally for faster analysis.`,
          `${BINANCE_API_BASE}/api/v3/klines`
        )
      ],
      priceContext: {
        asset: quote.asset,
        tickerOrPair: quote.tickerOrPair,
        lastPrice: quote.lastPrice,
        change24hPct: quote.change24hPct,
        volume24h: quote.volume24h
      },
      candles,
      indicators,
      liquidity,
      volatility,
      news,
      dataCompleteness,
      scenarioTag: dataCompleteness < 70 ? "incomplete-data" : "live-market-data"
    };
  }

  private async resolveBinanceMarket(assetInput: string): Promise<BinanceMarketSymbol> {
    const cacheKey = compactPairInput(assetInput);
    const cached = this.binanceSymbolCache.get(cacheKey);
    if (cached) {
      return cached;
    }

    const direct = cacheKey;
    const candidates = Array.from(new Set([
      direct,
      `${direct}${DEFAULT_CRYPTO_QUOTE_ASSET}`
    ]));

    for (const candidate of candidates) {
      try {
        const payload = await requestBinanceJson<BinanceExchangeInfoResponse>(`/api/v3/exchangeInfo?symbol=${candidate}`);
        const symbol = parseBinanceMarketSymbol(payload, candidate);
        this.binanceSymbolCache.set(cacheKey, symbol);
        return symbol;
      } catch (error) {
        const resolvedError = error instanceof Error ? error : new Error("Unknown Binance symbol resolution error.");
        if (isBinanceInvalidSymbolError(resolvedError)) {
          continue;
        }

        throw new Error(
          `Unable to validate Binance trading pair for ${assetInput}. Binance may be unreachable or blocking requests. ${resolvedError.message}`
        );
      }
    }

    throw new Error(`Unable to resolve a Binance trading pair for ${assetInput}.`);
  }

  private async fetchLiquidityProbe(assetInput: string): Promise<LiquidityProbe> {
    const { symbol } = await this.resolveBinanceMarket(assetInput);
    const bookTicker = await requestBinanceJson<{ bidPrice?: string; askPrice?: string }>(
      `/api/v3/ticker/bookTicker?symbol=${symbol}`
    );
    const ticker24h = await requestBinanceJson<{ quoteVolume?: string }>(
      `/api/v3/ticker/24hr?symbol=${symbol}`
    );
    const bid = toNumber(bookTicker.bidPrice);
    const ask = toNumber(bookTicker.askPrice);
    const quoteVolume = toNumber(ticker24h.quoteVolume);
    const mid = bid != null && ask != null ? (bid + ask) / 2 : null;
    const spreadBps = bid != null && ask != null && mid != null && mid > 0
      ? Number((((ask - bid) / mid) * 10_000).toFixed(2))
      : null;
    const liquidityScore = computeLiquidityScore(quoteVolume, spreadBps);

    return {
      spreadBps,
      liquidityScore,
      slippageRisk: classifySlippage(liquidityScore, spreadBps),
      orderBookQuality: classifyOrderBook(liquidityScore, spreadBps),
      sourceNotes: [
        providerNote(
          "binance",
          `Used book ticker and 24h quote volume to estimate execution quality for ${symbol}.`,
          `${BINANCE_API_BASE}/api/v3/ticker/bookTicker`
        )
      ]
    };
  }

  private async fetchBinanceTickerQuote(assetInput: string): Promise<ProviderPricePayload> {
    const marketSymbol = await this.resolveBinanceMarket(assetInput);
    const { symbol } = marketSymbol;
    const payload = await requestBinanceJson<{
      lastPrice?: string;
      priceChangePercent?: string;
      quoteVolume?: string;
    }>(`/api/v3/ticker/24hr?symbol=${symbol}`);
    const lastPrice = toNumber(payload.lastPrice);

    if (lastPrice == null) {
      throw new Error(`Binance returned no lastPrice for ${symbol}.`);
    }

    return {
      asset: marketSymbol.baseAsset,
      tickerOrPair: symbol,
      lastPrice,
      change24hPct: toNumber(payload.priceChangePercent),
      volume24h: toNumber(payload.quoteVolume),
      marketCap: null,
      sourceNotes: [
        providerNote(
          "binance",
          `Latest 24h ticker quote loaded from Binance for ${symbol}.`,
          `${BINANCE_API_BASE}/api/v3/ticker/24hr`
        )
      ]
    };
  }
}

class AlphaVantageForexMarketDataAdapter implements MarketDataAdapter {
  async fetchOHLCV(
    assetInput: string,
    timeframe: Timeframe,
    historyOptions?: MarketDataHistoryOptions
  ): Promise<Candle[]> {
    const pair = normalizeForexPair(assetInput);
    const request = mapAlphaVantageForexRequest(timeframe);
    const payload = await requestAlphaVantageJson<AlphaVantageForexTimeSeriesResponse>({
      ...request.params,
      from_symbol: pair.base,
      to_symbol: pair.quote
    });
    const parsed = parseAlphaVantageCandles(payload, timeframe, pair.pair);
    const candles = request.aggregateSize > 1 ? aggregateCandles(parsed, request.aggregateSize) : parsed;
    const targetCount = Math.min(resolveCandleCount(timeframe, historyOptions), candles.length);

    if (targetCount === 0) {
      throw new Error(`No OHLCV data returned for ${pair.pair} on ${timeframe}.`);
    }

    return candles.slice(-targetCount);
  }

  async fetchCurrentPriceContext(assetInput: string): Promise<PriceContext> {
    const pair = normalizeForexPair(assetInput);
    const quote = await requestAlphaVantageJson<AlphaVantageForexQuoteResponse>({
      function: "CURRENCY_EXCHANGE_RATE",
      from_currency: pair.base,
      to_currency: pair.quote
    });
    assertAlphaVantageSuccess(quote, `quote request for ${pair.pair}`);
    const result = quote["Realtime Currency Exchange Rate"];
    const lastPrice = toNumber(result?.["5. Exchange Rate"]);

    if (lastPrice == null) {
      throw new Error(`Alpha Vantage returned no live price for ${pair.pair}.`);
    }

    const dailyCandles = await this.fetchOHLCV(assetInput, "1d", { minLookbackDays: 5 });
    const previousClose = dailyCandles.at(-2)?.close ?? null;
    const change24hPct = previousClose != null && previousClose > 0
      ? Number((((lastPrice - previousClose) / previousClose) * 100).toFixed(2))
      : null;

    return {
      asset: pair.base,
      tickerOrPair: pair.pair.replace("/", ""),
      lastPrice,
      change24hPct,
      volume24h: null
    };
  }

  async fetchMarketDataBundle(
    assetInput: string,
    enableNewsContext: boolean,
    historyOptions?: MarketDataHistoryOptions
  ): Promise<MarketDataBundle> {
    const pair = normalizeForexPair(assetInput);
    const [priceContext, quotePayload, ...candleEntries] = await Promise.all([
      this.fetchCurrentPriceContext(assetInput),
      requestAlphaVantageJson<AlphaVantageForexQuoteResponse>({
        function: "CURRENCY_EXCHANGE_RATE",
        from_currency: pair.base,
        to_currency: pair.quote
      }),
      ...LIVE_FETCH_TIMEFRAMES.map(async (timeframe) => [timeframe, await this.fetchOHLCV(assetInput, timeframe, historyOptions)] as const)
    ]);
    assertAlphaVantageSuccess(quotePayload, `quote request for ${pair.pair}`);
    const quote = quotePayload["Realtime Currency Exchange Rate"];
    const bid = toNumber(quote?.["8. Bid Price"]);
    const ask = toNumber(quote?.["9. Ask Price"]);
    const mid = bid != null && ask != null ? (bid + ask) / 2 : null;
    const spreadBps = bid != null && ask != null && mid != null && mid > 0
      ? Number((((ask - bid) / mid) * 10_000).toFixed(2))
      : null;
    const baseCandles = Object.fromEntries(candleEntries) as Pick<Record<Timeframe, Candle[]>, "15m" | "1h" | "1d">;
    const candles = buildCompleteTimeframeCandles(baseCandles, historyOptions);
    const indicators = fetchIndicatorSnapshots(candles);
    const liquidityScore = computeForexLiquidityScore(spreadBps);
    const liquidity = fetchLiquidityContext({
      liquidityScore,
      spreadBps,
      slippageRisk: classifySlippage(liquidityScore, spreadBps),
      orderBookQuality: classifyOrderBook(liquidityScore, spreadBps),
      candles
    });
    const volatility = fetchVolatilityContext(candles, indicators);
    const news = await fetchNewsContext({
      enabled: enableNewsContext,
      assetInput,
      marketType: "forex",
      tickerOrPair: pair.pair.replace("/", ""),
      fallbackSummary: "Live forex market data loaded from Alpha Vantage; no dedicated macro news adapter is configured.",
      fallbackRisk: "low"
    });
    const dataCompleteness = computeDataCompleteness({
      candleSources: 1,
      quoteSources: priceContext.lastPrice != null ? 1 : 0,
      hasSpread: spreadBps != null,
      hasMarketCap: false
    });

    return {
      assetInput,
      marketType: "forex",
      resolvedAsset: pair.base,
      tickerOrPair: pair.pair.replace("/", ""),
      sourceNotes: [
        providerNote(
          "alpha-vantage",
          `Fetched live forex quote plus ${LIVE_FETCH_TIMEFRAMES.join(", ")} candles for ${pair.pair}, then derived 4h/3d/1w/1M locally.`,
          `${ALPHA_VANTAGE_API_BASE}?function=CURRENCY_EXCHANGE_RATE&from_currency=${pair.base}&to_currency=${pair.quote}`
        )
      ],
      priceContext,
      candles,
      indicators,
      liquidity,
      volatility,
      news,
      dataCompleteness,
      scenarioTag: dataCompleteness < 70 ? "incomplete-data" : "live-market-data"
    };
  }
}

class LiveForexMarketDataAdapter extends AlphaVantageForexMarketDataAdapter {}

class LiveMarketDataAdapter implements MarketDataAdapter {
  constructor(
    private readonly cryptoAdapter: MarketDataAdapter,
    private readonly forexAdapter: MarketDataAdapter
  ) {}

  async fetchOHLCV(
    assetInput: string,
    timeframe: Timeframe,
    historyOptions?: MarketDataHistoryOptions,
    marketType?: AssetMarket
  ): Promise<Candle[]> {
    const adapter = resolveAssetMarket(assetInput, marketType) === "forex" ? this.forexAdapter : this.cryptoAdapter;
    return adapter.fetchOHLCV(assetInput, timeframe, historyOptions, marketType);
  }

  async fetchCurrentPriceContext(assetInput: string, marketType?: AssetMarket): Promise<PriceContext> {
    const adapter = resolveAssetMarket(assetInput, marketType) === "forex" ? this.forexAdapter : this.cryptoAdapter;
    return adapter.fetchCurrentPriceContext(assetInput, marketType);
  }

  async fetchMarketDataBundle(
    assetInput: string,
    enableNewsContext: boolean,
    historyOptions?: MarketDataHistoryOptions,
    marketType?: AssetMarket
  ): Promise<MarketDataBundle> {
    const adapter = resolveAssetMarket(assetInput, marketType) === "forex" ? this.forexAdapter : this.cryptoAdapter;
    return adapter.fetchMarketDataBundle(assetInput, enableNewsContext, historyOptions, marketType);
  }
}

class AutoMarketDataAdapter implements MarketDataAdapter {
  constructor(
    private readonly liveAdapter: MarketDataAdapter,
    private readonly scenarioAdapter: MarketDataAdapter
  ) {}

  async fetchOHLCV(
    assetInput: string,
    timeframe: Timeframe,
    historyOptions?: MarketDataHistoryOptions,
    marketType?: AssetMarket
  ): Promise<Candle[]> {
    if (isScenarioInput(assetInput)) {
      return this.scenarioAdapter.fetchOHLCV(assetInput, timeframe, historyOptions, marketType);
    }

    try {
      return await this.liveAdapter.fetchOHLCV(assetInput, timeframe, historyOptions, marketType);
    } catch (error) {
      const resolvedError = error instanceof Error ? error : new Error("Unknown live OHLCV error.");
      if (!isRecoverableLiveDataError(resolvedError)) {
        throw resolvedError;
      }
      return this.scenarioAdapter.fetchOHLCV(assetInput, timeframe, historyOptions, marketType);
    }
  }

  async fetchCurrentPriceContext(assetInput: string, marketType?: AssetMarket): Promise<PriceContext> {
    if (isScenarioInput(assetInput)) {
      return this.scenarioAdapter.fetchCurrentPriceContext(assetInput, marketType);
    }

    try {
      return await this.liveAdapter.fetchCurrentPriceContext(assetInput, marketType);
    } catch (error) {
      const resolvedError = error instanceof Error ? error : new Error("Unknown live quote error.");
      if (!isRecoverableLiveDataError(resolvedError)) {
        throw resolvedError;
      }
      return this.scenarioAdapter.fetchCurrentPriceContext(assetInput, marketType);
    }
  }

  async fetchMarketDataBundle(
    assetInput: string,
    enableNewsContext: boolean,
    historyOptions?: MarketDataHistoryOptions,
    marketType?: AssetMarket
  ): Promise<MarketDataBundle> {
    if (isScenarioInput(assetInput)) {
      return this.scenarioAdapter.fetchMarketDataBundle(assetInput, enableNewsContext, historyOptions, marketType);
    }

    try {
      return await this.liveAdapter.fetchMarketDataBundle(assetInput, enableNewsContext, historyOptions, marketType);
    } catch (error) {
      const resolvedError = error instanceof Error ? error : new Error("Unknown live market data error.");
      if (!isRecoverableLiveDataError(resolvedError)) {
        throw resolvedError;
      }
      return this.buildFallbackBundle(assetInput, enableNewsContext, resolvedError, historyOptions, marketType);
    }
  }

  private async buildFallbackBundle(
    assetInput: string,
    enableNewsContext: boolean,
    liveError: Error,
    historyOptions?: MarketDataHistoryOptions,
    marketType?: AssetMarket
  ): Promise<MarketDataBundle> {
    const fallbackBundle = await this.scenarioAdapter.fetchMarketDataBundle(assetInput, enableNewsContext, historyOptions, marketType);
    const reason = summarizeErrorMessage(liveError);

    return {
      ...fallbackBundle,
      scenarioTag: "incomplete-data",
      dataCompleteness: Math.min(fallbackBundle.dataCompleteness, AUTO_FALLBACK_DATA_COMPLETENESS),
      sourceNotes: [
        providerNote(
          "auto-fallback",
          `Live providers were unreachable (${reason}). Returned deterministic fallback data with reduced confidence.`
        ),
        ...fallbackBundle.sourceNotes
      ]
    };
  }
}

const liveMarketDataAdapter = new LiveMarketDataAdapter(
  new LiveCryptoMarketDataAdapter(),
  new LiveForexMarketDataAdapter()
);

export const marketDataAdapter = new AutoMarketDataAdapter(
  liveMarketDataAdapter,
  new ScenarioMarketDataAdapter()
);
