/**
 * File Overview: src/config.ts
 * Purpose: Loads environment configuration and exposes normalized runtime settings.
 */

import fs from 'node:fs';
import path from 'node:path';

import dotenv from 'dotenv';
import type { HistoricalRange } from './types/analysis';
import {
  DEFAULT_ROBUSTNESS_FLAGS,
  createFeatureFlagService,
} from './services/featureFlags';

function isProductionEnv(): boolean {
  if (process.env.NODE_ENV === 'production') {
    return true;
  }

  const envFlagIndex = process.argv.indexOf('--env');
  return envFlagIndex >= 0 && process.argv[envFlagIndex + 1] === 'production';
}

function getPreferredEnvPaths(): string[] {
  const currentDirectory = process.cwd();
  const cwd = path.basename(currentDirectory) === 'api'
    && path.basename(path.dirname(currentDirectory)) === 'apps'
    ? path.resolve(currentDirectory, '../..')
    : currentDirectory;
  const baseEnvPath = path.resolve(cwd, '.env');
  const productionEnvPath = path.resolve(cwd, '.env.production');

  return isProductionEnv()
    ? [baseEnvPath, productionEnvPath]
    : [baseEnvPath];
}

function loadEnvIntoProcess(): void {
  for (const envPath of getPreferredEnvPaths()) {
    dotenv.config({
      path: envPath,
      override: true,
    });
  }
}

loadEnvIntoProcess();

export type OpenAIRuntimeConfig = {
  openaiApiKey: string;
  openaiModel: string;
  openaiNewsModel: string;
  useOpenAISynthesis: boolean;
  useOpenAIConfirmation: boolean;
  useOpenAIWebSearchNews: boolean;
};

function readDotEnvFile(): Record<string, string> {
  const mergedEnv: Record<string, string> = {};

  for (const envPath of getPreferredEnvPaths()) {
    try {
      Object.assign(mergedEnv, dotenv.parse(fs.readFileSync(envPath)));
    } catch {
      continue;
    }
  }

  return mergedEnv;
}

export function getOpenAIRuntimeConfig(): OpenAIRuntimeConfig {
  const dotEnv = readDotEnvFile();
  const openaiApiKey = (dotEnv.OPENAI_API_KEY ?? process.env.OPENAI_API_KEY ?? '').trim();
  const openaiModel = (dotEnv.OPENAI_MODEL ?? process.env.OPENAI_MODEL ?? 'gpt-6-luna').trim()
    || 'gpt-6-luna';
  const openaiNewsModel = (dotEnv.OPENAI_NEWS_MODEL ?? process.env.OPENAI_NEWS_MODEL ?? openaiModel).trim()
    || openaiModel;
  const useOpenAISynthesis = (dotEnv.USE_OPENAI_SYNTHESIS ?? process.env.USE_OPENAI_SYNTHESIS) !== 'false';
  const useOpenAIConfirmation =
    (dotEnv.USE_OPENAI_CONFIRMATION ?? process.env.USE_OPENAI_CONFIRMATION) !== 'false';
  const useOpenAIWebSearchNews =
    (dotEnv.USE_OPENAI_WEB_SEARCH_NEWS ?? process.env.USE_OPENAI_WEB_SEARCH_NEWS) !== 'false';

  return {
    openaiApiKey,
    openaiModel,
    openaiNewsModel,
    useOpenAISynthesis,
    useOpenAIConfirmation,
    useOpenAIWebSearchNews,
  };
}

export function resolveOpenAIRuntimeConfig(
  overrides: Partial<OpenAIRuntimeConfig> = {},
): OpenAIRuntimeConfig {
  const base = getOpenAIRuntimeConfig();

  return {
    openaiApiKey: (overrides.openaiApiKey ?? base.openaiApiKey).trim(),
    openaiModel: (overrides.openaiModel ?? base.openaiModel).trim() || 'gpt-6-luna',
    openaiNewsModel: (overrides.openaiNewsModel ?? base.openaiNewsModel).trim()
      || (overrides.openaiModel ?? base.openaiModel).trim()
      || 'gpt-6-luna',
    useOpenAISynthesis: overrides.useOpenAISynthesis ?? base.useOpenAISynthesis,
    useOpenAIConfirmation: overrides.useOpenAIConfirmation ?? base.useOpenAIConfirmation,
    useOpenAIWebSearchNews: overrides.useOpenAIWebSearchNews ?? base.useOpenAIWebSearchNews,
  };
}

export type ExchangeProvider = 'binance' | 'bybit';
export type ExchangeRuntimeConfig = {
  provider: ExchangeProvider;
  baseUrl: string;
  apiKey: string;
  apiSecret: string;
  recvWindowMs: number;
};

function parsePositiveNumber(
  value: string | undefined,
  fallback: number,
): number {
  if (!value) {
    return fallback;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parsePositiveInteger(
  value: string | undefined,
  fallback: number,
): number {
  if (!value) {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseBoolean(
  value: string | undefined,
  fallback: boolean,
): boolean {
  if (value == null || value === "") {
    return fallback;
  }

  if (value === "true") {
    return true;
  }

  if (value === "false") {
    return false;
  }

  return fallback;
}

function parseScanStrategy(
  value: string | undefined,
): 'volume' | 'newest' | 'hottest' {
  if (value === 'newest' || value === 'hottest') {
    return value;
  }
  return 'volume';
}

function parseHistoricalRange(
  value: string | undefined,
  fallback: HistoricalRange,
): HistoricalRange {
  if (
    value === '30d'
    || value === '90d'
    || value === '180d'
  ) {
    return value;
  }

  return fallback;
}

export function parseExchangeProvider(value: string | undefined): ExchangeProvider {
  return value === 'bybit' ? 'bybit' : 'binance';
}

function firstDefined(...values: Array<string | undefined>): string | undefined {
  return values.find((value) => typeof value === 'string' && value.length > 0);
}

function firstBinanceDemoFuturesBaseUrl(): string | undefined {
  return firstDefined(
    process.env.BINANCE_FUTURES_TESTNET_BASE_URL,
    process.env.DEMO_FUTURES_EXCHANGE_BASE_URL,
  );
}

function firstBinanceDemoFuturesApiKey(): string | undefined {
  return firstDefined(
    process.env.BINANCE_FUTURES_TESTNET_API_KEY,
    process.env.DEMO_FUTURES_EXCHANGE_API_KEY,
  );
}

function firstBinanceDemoFuturesApiSecret(): string | undefined {
  return firstDefined(
    process.env.BINANCE_FUTURES_TESTNET_API_SECRET,
    process.env.DEMO_FUTURES_EXCHANGE_API_SECRET,
  );
}

function defaultBaseUrl(
  provider: ExchangeProvider,
  mode: 'demo' | 'live',
  market: 'spot' | 'futures',
): string {
  if (provider === 'bybit') {
    return mode === 'demo' ? 'https://api-testnet.bybit.com' : 'https://api.bybit.com';
  }

  if (mode === 'demo') {
    return market === 'futures'
      ? 'https://testnet.binancefuture.com'
      : 'https://testnet.binance.vision';
  }

  return market === 'futures' ? 'https://fapi.binance.com' : 'https://api.binance.com';
}

function resolveProviderCredentials(
  provider: ExchangeProvider,
  mode: 'demo' | 'live',
  market: 'spot' | 'futures',
): {
  baseUrl: string | undefined;
  apiKey: string | undefined;
  apiSecret: string | undefined;
  recvWindowMs: number;
} {
  if (mode === 'demo') {
    if (market === 'futures') {
      if (provider === 'bybit') {
        return {
          baseUrl: firstDefined(
            process.env.BYBIT_FUTURES_TESTNET_BASE_URL,
            process.env.BYBIT_TESTNET_BASE_URL,
            process.env.BYBIT_BASE_URL,
            process.env.DEMO_FUTURES_EXCHANGE_BASE_URL,
            process.env.DEMO_EXCHANGE_BASE_URL,
          ),
          apiKey: firstDefined(
            process.env.BYBIT_FUTURES_TESTNET_API_KEY,
            process.env.BYBIT_TESTNET_API_KEY,
            process.env.BYBIT_API_KEY,
            process.env.DEMO_FUTURES_EXCHANGE_API_KEY,
            process.env.DEMO_EXCHANGE_API_KEY,
          ),
          apiSecret: firstDefined(
            process.env.BYBIT_FUTURES_TESTNET_API_SECRET,
            process.env.BYBIT_TESTNET_API_SECRET,
            process.env.BYBIT_API_SECRET,
            process.env.DEMO_FUTURES_EXCHANGE_API_SECRET,
            process.env.DEMO_EXCHANGE_API_SECRET,
          ),
          recvWindowMs: parsePositiveInteger(
            process.env.DEMO_FUTURES_EXCHANGE_RECV_WINDOW_MS ??
              process.env.DEMO_EXCHANGE_RECV_WINDOW_MS,
            5000,
          ),
        };
      }

      return {
        baseUrl: firstBinanceDemoFuturesBaseUrl(),
        apiKey: firstBinanceDemoFuturesApiKey(),
        apiSecret: firstBinanceDemoFuturesApiSecret(),
        recvWindowMs: parsePositiveInteger(
          process.env.DEMO_FUTURES_EXCHANGE_RECV_WINDOW_MS ??
            process.env.DEMO_EXCHANGE_RECV_WINDOW_MS,
          5000,
        ),
      };
    }

    if (provider === 'bybit') {
      return {
        baseUrl: firstDefined(
          process.env.BYBIT_TESTNET_BASE_URL,
          process.env.BYBIT_BASE_URL,
          process.env.DEMO_EXCHANGE_BASE_URL,
        ),
        apiKey: firstDefined(
          process.env.BYBIT_TESTNET_API_KEY,
          process.env.BYBIT_API_KEY,
          process.env.DEMO_EXCHANGE_API_KEY,
        ),
        apiSecret: firstDefined(
          process.env.BYBIT_TESTNET_API_SECRET,
          process.env.BYBIT_API_SECRET,
          process.env.DEMO_EXCHANGE_API_SECRET,
        ),
        recvWindowMs: parsePositiveInteger(
          process.env.DEMO_EXCHANGE_RECV_WINDOW_MS,
          5000,
        ),
      };
    }

    return {
      baseUrl: firstDefined(
        process.env.BINANCE_TESTNET_BASE_URL,
        process.env.DEMO_EXCHANGE_BASE_URL,
      ),
      apiKey: firstDefined(
        process.env.BINANCE_TESTNET_API_KEY,
        process.env.DEMO_EXCHANGE_API_KEY,
      ),
      apiSecret: firstDefined(
        process.env.BINANCE_TESTNET_API_SECRET,
        process.env.DEMO_EXCHANGE_API_SECRET,
      ),
      recvWindowMs: parsePositiveInteger(
        process.env.DEMO_EXCHANGE_RECV_WINDOW_MS,
        5000,
      ),
    };
  }

  if (market === 'futures') {
    if (provider === 'bybit') {
      return {
        baseUrl: firstDefined(
          process.env.BYBIT_FUTURES_BASE_URL,
          process.env.BYBIT_BASE_URL,
          process.env.LIVE_FUTURES_EXCHANGE_BASE_URL,
          process.env.LIVE_EXCHANGE_BASE_URL,
        ),
        apiKey: firstDefined(
          process.env.BYBIT_FUTURES_API_KEY,
          process.env.BYBIT_API_KEY,
          process.env.LIVE_FUTURES_EXCHANGE_API_KEY,
          process.env.LIVE_EXCHANGE_API_KEY,
        ),
        apiSecret: firstDefined(
          process.env.BYBIT_FUTURES_API_SECRET,
          process.env.BYBIT_API_SECRET,
          process.env.LIVE_FUTURES_EXCHANGE_API_SECRET,
          process.env.LIVE_EXCHANGE_API_SECRET,
        ),
        recvWindowMs: parsePositiveInteger(
          process.env.LIVE_FUTURES_EXCHANGE_RECV_WINDOW_MS ??
            process.env.LIVE_EXCHANGE_RECV_WINDOW_MS,
          5000,
        ),
      };
    }

    return {
      baseUrl: firstDefined(
        process.env.BINANCE_FUTURES_BASE_URL,
        process.env.LIVE_FUTURES_EXCHANGE_BASE_URL,
        process.env.LIVE_EXCHANGE_BASE_URL,
      ),
      apiKey: firstDefined(
        process.env.BINANCE_FUTURES_API_KEY,
        process.env.BINANCE_API_KEY,
        process.env.LIVE_FUTURES_EXCHANGE_API_KEY,
        process.env.LIVE_EXCHANGE_API_KEY,
      ),
      apiSecret: firstDefined(
        process.env.BINANCE_FUTURES_API_SECRET,
        process.env.BINANCE_API_SECRET,
        process.env.LIVE_FUTURES_EXCHANGE_API_SECRET,
        process.env.LIVE_EXCHANGE_API_SECRET,
      ),
      recvWindowMs: parsePositiveInteger(
        process.env.LIVE_FUTURES_EXCHANGE_RECV_WINDOW_MS ??
          process.env.LIVE_EXCHANGE_RECV_WINDOW_MS,
        5000,
      ),
    };
  }

  if (provider === 'bybit') {
    return {
      baseUrl: firstDefined(
        process.env.BYBIT_BASE_URL,
        process.env.LIVE_EXCHANGE_BASE_URL,
      ),
      apiKey: firstDefined(
        process.env.BYBIT_API_KEY,
        process.env.LIVE_EXCHANGE_API_KEY,
      ),
      apiSecret: firstDefined(
        process.env.BYBIT_API_SECRET,
        process.env.LIVE_EXCHANGE_API_SECRET,
      ),
      recvWindowMs: parsePositiveInteger(
        process.env.LIVE_EXCHANGE_RECV_WINDOW_MS,
        5000,
      ),
    };
  }

  return {
    baseUrl: firstDefined(
      process.env.BINANCE_BASE_URL,
      process.env.LIVE_EXCHANGE_BASE_URL,
    ),
    apiKey: firstDefined(
      process.env.BINANCE_API_KEY,
      process.env.LIVE_EXCHANGE_API_KEY,
    ),
    apiSecret: firstDefined(
      process.env.BINANCE_API_SECRET,
      process.env.LIVE_EXCHANGE_API_SECRET,
    ),
    recvWindowMs: parsePositiveInteger(
      process.env.LIVE_EXCHANGE_RECV_WINDOW_MS,
      5000,
    ),
  };
}

export function resolveExchangeRuntimeConfig(
  provider: ExchangeProvider,
  mode: 'demo' | 'live',
  market: 'spot' | 'futures',
): ExchangeRuntimeConfig {
  const resolved = resolveProviderCredentials(provider, mode, market);
  return {
    provider,
    baseUrl: resolved.baseUrl ?? defaultBaseUrl(provider, mode, market),
    apiKey: resolved.apiKey ?? '',
    apiSecret: resolved.apiSecret ?? '',
    recvWindowMs: resolved.recvWindowMs,
  };
}

const defaultExchangeProvider = parseExchangeProvider('binance');
const demoExchangeProvider = parseExchangeProvider('binance');
const liveExchangeProvider = parseExchangeProvider('binance');

const demoSpotProviderBaseUrl =
  demoExchangeProvider === 'bybit'
    ? firstDefined(process.env.BYBIT_TESTNET_BASE_URL, process.env.BYBIT_BASE_URL)
    : process.env.BINANCE_TESTNET_BASE_URL;
const demoSpotProviderApiKey =
  demoExchangeProvider === 'bybit'
    ? firstDefined(process.env.BYBIT_TESTNET_API_KEY, process.env.BYBIT_API_KEY)
    : process.env.BINANCE_TESTNET_API_KEY;
const demoSpotProviderApiSecret =
  demoExchangeProvider === 'bybit'
    ? firstDefined(process.env.BYBIT_TESTNET_API_SECRET, process.env.BYBIT_API_SECRET)
    : process.env.BINANCE_TESTNET_API_SECRET;

const demoFuturesProviderBaseUrl =
  demoExchangeProvider === 'bybit'
    ? firstDefined(
        process.env.BYBIT_FUTURES_TESTNET_BASE_URL,
        process.env.BYBIT_TESTNET_BASE_URL,
        process.env.BYBIT_BASE_URL,
      )
    : firstBinanceDemoFuturesBaseUrl();
const demoFuturesProviderApiKey =
  demoExchangeProvider === 'bybit'
    ? firstDefined(
        process.env.BYBIT_FUTURES_TESTNET_API_KEY,
        process.env.BYBIT_TESTNET_API_KEY,
        process.env.BYBIT_API_KEY,
      )
    : firstBinanceDemoFuturesApiKey();
const demoFuturesProviderApiSecret =
  demoExchangeProvider === 'bybit'
    ? firstDefined(
        process.env.BYBIT_FUTURES_TESTNET_API_SECRET,
        process.env.BYBIT_TESTNET_API_SECRET,
        process.env.BYBIT_API_SECRET,
      )
    : firstBinanceDemoFuturesApiSecret();

const liveSpotProviderBaseUrl =
  liveExchangeProvider === 'bybit'
    ? firstDefined(process.env.BYBIT_BASE_URL)
    : process.env.BINANCE_BASE_URL;
const liveSpotProviderApiKey =
  liveExchangeProvider === 'bybit'
    ? firstDefined(process.env.BYBIT_API_KEY)
    : process.env.BINANCE_API_KEY;
const liveSpotProviderApiSecret =
  liveExchangeProvider === 'bybit'
    ? firstDefined(process.env.BYBIT_API_SECRET)
    : process.env.BINANCE_API_SECRET;

const liveFuturesProviderBaseUrl =
  liveExchangeProvider === 'bybit'
    ? firstDefined(process.env.BYBIT_FUTURES_BASE_URL, process.env.BYBIT_BASE_URL)
    : process.env.BINANCE_FUTURES_BASE_URL;
const liveFuturesProviderApiKey =
  liveExchangeProvider === 'bybit'
    ? firstDefined(process.env.BYBIT_FUTURES_API_KEY, process.env.BYBIT_API_KEY)
    : firstDefined(process.env.BINANCE_FUTURES_API_KEY, process.env.BINANCE_API_KEY);
const liveFuturesProviderApiSecret =
  liveExchangeProvider === 'bybit'
    ? firstDefined(process.env.BYBIT_FUTURES_API_SECRET, process.env.BYBIT_API_SECRET)
    : firstDefined(
        process.env.BINANCE_FUTURES_API_SECRET,
        process.env.BINANCE_API_SECRET,
      );

export const config = {
  openaiApiKey: process.env.OPENAI_API_KEY ?? '',
  openaiModel: process.env.OPENAI_MODEL ?? 'gpt-6-luna',
  databaseUrl: (process.env.DATABASE_URL ?? '').trim(),
  databaseSsl: parseBoolean(process.env.DATABASE_SSL, false),
  databaseLogging: parseBoolean(process.env.DATABASE_LOGGING, false),
  // Market data is sourced from the configured live providers for each market type.
  marketDataMode: 'live' as const,
  alphaVantageApiKey: process.env.ALPHA_VANTAGE_API_KEY ?? '',
  coinMarketCapApiKey: process.env.COINMARKETCAP_API_KEY ?? '',
  liveCoinWatchApiKey: process.env.LIVECOINWATCH_API_KEY ?? '',
  coinGeckoApiKey: process.env.COINGECKO_API_KEY ?? '',
  analysisMode: 'specialist' as const,
  defaultHistoricalRange: parseHistoricalRange(
    process.env.DEFAULT_HISTORICAL_RANGE,
    '30d',
  ),
  useOpenAISynthesis: process.env.USE_OPENAI_SYNTHESIS !== 'false',
  useOpenAIConfirmation: process.env.USE_OPENAI_CONFIRMATION !== 'false',
  authSessionSecret: (process.env.AUTH_SESSION_SECRET ?? 'development-only-auth-secret-change-me').trim(),
  authSessionTtlDays: parsePositiveInteger(process.env.AUTH_SESSION_TTL_DAYS, 14),
  enableNewsContext: process.env.ENABLE_NEWS_CONTEXT === 'true',
  storeAnalysisRawResponses: process.env.STORE_ANALYSIS_RAW_RESPONSES === 'true',
  enableDataQualityGate: DEFAULT_ROBUSTNESS_FLAGS.enableDataQualityGate,
  enableRegimeDetection: DEFAULT_ROBUSTNESS_FLAGS.enableRegimeDetection,
  enableEnsembleAnalysis: DEFAULT_ROBUSTNESS_FLAGS.enableEnsembleAnalysis,
  enableMultiTimeframeConfluence: DEFAULT_ROBUSTNESS_FLAGS.enableMultiTimeframeConfluence,
  enableOutcomeResolver: DEFAULT_ROBUSTNESS_FLAGS.enableOutcomeResolver,
  enableCalibrationReport: DEFAULT_ROBUSTNESS_FLAGS.enableCalibrationReport,
  enableRiskAdjustedMetrics: DEFAULT_ROBUSTNESS_FLAGS.enableRiskAdjustedMetrics,
  enableCalibrationTracking: DEFAULT_ROBUSTNESS_FLAGS.enableCalibrationReport,
  enableBacktestingHarness: DEFAULT_ROBUSTNESS_FLAGS.enableBacktestingHarness,
  enableAdaptiveWeighting: DEFAULT_ROBUSTNESS_FLAGS.enableAdaptiveWeighting,
  enableCalibratedConfidence: DEFAULT_ROBUSTNESS_FLAGS.enableCalibratedConfidence,
  enableUncertaintyOutput: DEFAULT_ROBUSTNESS_FLAGS.enableCalibratedConfidence,
  enableUserFeedbackLoop: DEFAULT_ROBUSTNESS_FLAGS.enableUserFeedbackLoop,
  enableAlternativeDataMethods: DEFAULT_ROBUSTNESS_FLAGS.enableAlternativeDataMethods,
  enableReliabilityBackoff: DEFAULT_ROBUSTNESS_FLAGS.enableReliabilityBackoff,
  orchestratorVersion: process.env.ORCHESTRATOR_VERSION ?? '1.0',
  calibrationOutcomeHorizonHours: parsePositiveInteger(
    process.env.CALIBRATION_OUTCOME_HORIZON_HOURS,
    24,
  ),
  adaptiveWeightMinSampleSize: parsePositiveInteger(
    process.env.ADAPTIVE_WEIGHT_MIN_SAMPLE_SIZE,
    30,
  ),
  apiPort: parsePositiveInteger(process.env.API_PORT, 8787),
  defaultScanStrategy: parseScanStrategy(process.env.DEFAULT_SCAN_STRATEGY),
  exchangeProvider: defaultExchangeProvider,
  demoExchangeProvider,
  liveExchangeProvider,
  liveTradingEnabled: process.env.LIVE_TRADING_ENABLED === 'true',
  defaultOrderNotionalUsd: parsePositiveNumber(
    process.env.DEFAULT_ORDER_NOTIONAL_USD,
    100,
  ),
  portfolioStartingEquityUsd: parsePositiveNumber(
    process.env.PORTFOLIO_STARTING_EQUITY_USD,
    1000,
  ),
  growthBaseRiskPct: parsePositiveNumber(process.env.GROWTH_BASE_RISK_PCT, 1),
  growthMinRiskPct: parsePositiveNumber(process.env.GROWTH_MIN_RISK_PCT, 0.35),
  growthMaxRiskPct: parsePositiveNumber(process.env.GROWTH_MAX_RISK_PCT, 1.5),
  growthMaxDrawdownPct: parsePositiveNumber(
    process.env.GROWTH_MAX_DRAWDOWN_PCT,
    20,
  ),
  growthMinNotionalUsd: parsePositiveNumber(
    process.env.GROWTH_MIN_NOTIONAL_USD,
    25,
  ),
  growthMaxNotionalUsd: parsePositiveNumber(
    process.env.GROWTH_MAX_NOTIONAL_USD,
    300,
  ),
  growthLossStreakFloor: parsePositiveInteger(
    process.env.GROWTH_LOSS_STREAK_FLOOR,
    4,
  ),
  maxDailyLossUsd: parsePositiveNumber(process.env.MAX_DAILY_LOSS_USD, 50),
  maxGrossExposureUsd: parsePositiveNumber(
    process.env.MAX_GROSS_EXPOSURE_USD,
    500,
  ),
  maxOpenTrades: parsePositiveInteger(process.env.MAX_OPEN_TRADES, 3),
  demoExchangeBaseUrl:
    process.env.DEMO_EXCHANGE_BASE_URL ??
    demoSpotProviderBaseUrl ??
    defaultBaseUrl(demoExchangeProvider, 'demo', 'spot'),
  demoExchangeApiKey:
    process.env.DEMO_EXCHANGE_API_KEY ??
    demoSpotProviderApiKey ??
    '',
  demoExchangeApiSecret:
    process.env.DEMO_EXCHANGE_API_SECRET ??
    demoSpotProviderApiSecret ??
    '',
  demoExchangeRecvWindowMs: parsePositiveInteger(
    process.env.DEMO_EXCHANGE_RECV_WINDOW_MS,
    5000,
  ),
  demoFuturesExchangeBaseUrl:
    process.env.DEMO_FUTURES_EXCHANGE_BASE_URL ??
    demoFuturesProviderBaseUrl ??
    defaultBaseUrl(demoExchangeProvider, 'demo', 'futures'),
  demoFuturesExchangeApiKey:
    process.env.DEMO_FUTURES_EXCHANGE_API_KEY ??
    demoFuturesProviderApiKey ??
    '',
  demoFuturesExchangeApiSecret:
    process.env.DEMO_FUTURES_EXCHANGE_API_SECRET ??
    demoFuturesProviderApiSecret ??
    '',
  demoFuturesExchangeRecvWindowMs: parsePositiveInteger(
    process.env.DEMO_FUTURES_EXCHANGE_RECV_WINDOW_MS ??
      process.env.DEMO_EXCHANGE_RECV_WINDOW_MS,
    5000,
  ),
  liveExchangeBaseUrl:
    process.env.LIVE_EXCHANGE_BASE_URL ??
    liveSpotProviderBaseUrl ??
    defaultBaseUrl(liveExchangeProvider, 'live', 'spot'),
  liveExchangeApiKey:
    process.env.LIVE_EXCHANGE_API_KEY ?? liveSpotProviderApiKey ?? '',
  liveExchangeApiSecret:
    process.env.LIVE_EXCHANGE_API_SECRET ??
    liveSpotProviderApiSecret ??
    '',
  liveExchangeRecvWindowMs: parsePositiveInteger(
    process.env.LIVE_EXCHANGE_RECV_WINDOW_MS,
    5000,
  ),
  liveFuturesExchangeBaseUrl:
    process.env.LIVE_FUTURES_EXCHANGE_BASE_URL ??
    liveFuturesProviderBaseUrl ??
    process.env.LIVE_EXCHANGE_BASE_URL ??
    liveSpotProviderBaseUrl ??
    defaultBaseUrl(liveExchangeProvider, 'live', 'futures'),
  liveFuturesExchangeApiKey:
    process.env.LIVE_FUTURES_EXCHANGE_API_KEY ??
    liveFuturesProviderApiKey ??
    process.env.LIVE_EXCHANGE_API_KEY ??
    liveSpotProviderApiKey ??
    '',
  liveFuturesExchangeApiSecret:
    process.env.LIVE_FUTURES_EXCHANGE_API_SECRET ??
    liveFuturesProviderApiSecret ??
    process.env.LIVE_EXCHANGE_API_SECRET ??
    liveSpotProviderApiSecret ??
    '',
  liveFuturesExchangeRecvWindowMs: parsePositiveInteger(
    process.env.LIVE_FUTURES_EXCHANGE_RECV_WINDOW_MS ??
      process.env.LIVE_EXCHANGE_RECV_WINDOW_MS,
    5000,
  ),
  submitIdempotencyLockMs: parsePositiveInteger(
    process.env.SUBMIT_IDEMPOTENCY_LOCK_MS,
    30000,
  ),
  submitIdempotencyMaxRetries: parsePositiveInteger(
    process.env.SUBMIT_IDEMPOTENCY_MAX_RETRIES,
    3,
  ),
};

export const featureFlags = createFeatureFlagService(config);

export function hasOpenAIConfig(runtime: OpenAIRuntimeConfig = getOpenAIRuntimeConfig()): boolean {
  return Boolean(runtime.openaiApiKey);
}
