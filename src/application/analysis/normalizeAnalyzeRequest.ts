import { config } from "../../config";
import type { AnalysisMode, AssetMarket, HistoricalRange, RiskAppetite, Timeframe, VerdictConfig } from "../../types/analysis";
import { DEFAULT_VERDICT_CONFIG } from "../../utils/scoring";
import type { AnalyzePairRequest, AnalyzeRequestInput, ResolvedAnalyzeSetup } from "./contracts";

type VerdictConfigInput = NonNullable<NonNullable<AnalyzeRequestInput["setup"]>["verdictConfig"]>;

export const DEFAULT_ANALYSIS_MODE: AnalysisMode = "specialist";
export const DEFAULT_HISTORICAL_RANGE: HistoricalRange = config.defaultHistoricalRange;
const MAX_HISTORY_WINDOW_DAYS = 180;
const DEFAULT_TIMEFRAME_ALIGNMENT_THRESHOLD = 0.66;
const DEFAULT_ANALYSIS_TIMEFRAMES: Timeframe[] = ["1h"];
const SUPPORTED_TIMEFRAMES = new Set<Timeframe>(["15m", "1h", "4h", "1d", "3d", "1w", "1M"]);

export function normalizePairInput(pair: string): string {
  return pair.trim().toUpperCase().replace(/[^A-Z0-9/]/g, "");
}

function normalizeMarketType(input: unknown, pair: string): AssetMarket {
  if (input === "crypto" || input === "forex") {
    return input;
  }

  return "crypto";
}

function normalizeAnalysisMode(): AnalysisMode {
  // Specialist is the only supported analysis path. Normalize legacy or
  // missing values so older clients cannot select the retired single path.
  return "specialist";
}

function normalizeHistoricalRange(input: unknown): HistoricalRange {
  return input === "30d" || input === "90d" || input === "180d"
    ? input
    : DEFAULT_HISTORICAL_RANGE;
}

function normalizeDateInput(input: unknown, fieldName: string): string | null {
  if (input == null || input === "") {
    return null;
  }

  if (typeof input !== "string") {
    throw new Error(`${fieldName} must be a YYYY-MM-DD string when provided.`);
  }

  const trimmed = input.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    throw new Error(`${fieldName} must be in YYYY-MM-DD format.`);
  }

  const parsed = new Date(`${trimmed}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`${fieldName} must be a valid calendar date.`);
  }

  return trimmed;
}

function resolveDateWindow(
  range: HistoricalRange,
  startDateInput: unknown,
  endDateInput: unknown
): { startDate: string | null; endDate: string | null } {
  const startDate = normalizeDateInput(startDateInput, "setup.startDate");
  const endDate = normalizeDateInput(endDateInput, "setup.endDate");

  if (startDate == null && endDate == null) {
    return { startDate: null, endDate: null };
  }

  const resolvedEnd = endDate ?? new Date().toISOString().slice(0, 10);
  const end = new Date(`${resolvedEnd}T00:00:00.000Z`);

  const resolvedStart = startDate ?? (() => {
    const derived = new Date(end);
    const daySpan = range === "30d" ? 30 : range === "90d" ? 90 : 180;
    derived.setUTCDate(derived.getUTCDate() - daySpan);
    return derived.toISOString().slice(0, 10);
  })();
  const start = new Date(`${resolvedStart}T00:00:00.000Z`);

  if (start.getTime() > end.getTime()) {
    throw new Error("setup.startDate must be on or before setup.endDate.");
  }

  const spanDays = Math.floor((end.getTime() - start.getTime()) / (24 * 60 * 60 * 1000)) + 1;
  if (spanDays > MAX_HISTORY_WINDOW_DAYS) {
    throw new Error("The selected date window cannot exceed 180 days.");
  }

  return {
    startDate: resolvedStart,
    endDate: resolvedEnd
  };
}

function parseOptionalNotionalUsd(input: unknown): number | null {
  if (input == null || input === "") {
    return null;
  }

  if (typeof input !== "number" || !Number.isFinite(input) || input <= 0) {
    throw new Error("setup.notionalUsd must be a positive number when provided.");
  }

  const normalized = Number(input.toFixed(2));
  if (normalized <= 0) {
    throw new Error("setup.notionalUsd must be at least 0.01.");
  }

  return normalized;
}

function parseRiskPct(input: unknown, fallback = 1): number {
  if (input == null || input === "") {
    return fallback;
  }

  if (typeof input !== "number" || !Number.isFinite(input) || input <= 0) {
    throw new Error("setup.riskPct must be a positive number when provided.");
  }

  const normalized = Number(input.toFixed(2));
  if (normalized <= 0 || normalized > 100) {
    throw new Error("setup.riskPct must be greater than 0 and at most 100.");
  }

  return normalized;
}

function parseOptionalMaxDailyLossUsd(input: unknown): number | null {
  if (input == null || input === "") {
    return null;
  }

  if (typeof input !== "number" || !Number.isFinite(input) || input <= 0) {
    throw new Error("setup.maxDailyLossUsd must be a positive number when provided.");
  }

  const normalized = Number(input.toFixed(2));
  if (normalized <= 0) {
    throw new Error("setup.maxDailyLossUsd must be at least 0.01.");
  }

  return normalized;
}

function parseOptionalBoolean(input: unknown, fallback: boolean): boolean {
  return typeof input === "boolean" ? input : fallback;
}

function parseTimeframes(input: unknown): Timeframe[] {
  if (input == null || input === "") {
    return DEFAULT_ANALYSIS_TIMEFRAMES;
  }

  if (!Array.isArray(input)) {
    throw new Error("setup.timeframes must be an array when provided.");
  }

  const timeframes = input.filter(
    (item): item is Timeframe =>
      typeof item === "string" && SUPPORTED_TIMEFRAMES.has(item as Timeframe),
  );
  const unique = [...new Set(timeframes)];

  if (unique.length === 0 || unique.length !== input.length) {
    throw new Error("setup.timeframes must contain only supported timeframes: 15m, 1h, 4h, 1d, 3d, 1w, 1M.");
  }

  return unique;
}

function parseTimeframeAlignmentThreshold(input: unknown): number {
  if (input == null || input === "") {
    return DEFAULT_TIMEFRAME_ALIGNMENT_THRESHOLD;
  }

  if (typeof input !== "number" || !Number.isFinite(input)) {
    throw new Error("setup.timeframeAlignmentThreshold must be a number between 0 and 1 when provided.");
  }

  const normalized = Number(input.toFixed(2));
  if (normalized < 0 || normalized > 1) {
    throw new Error("setup.timeframeAlignmentThreshold must be between 0 and 1.");
  }

  return normalized;
}

function normalizeRiskAppetite(input: unknown): RiskAppetite {
  return input === "conservative" || input === "aggressive" ? input : "balanced";
}

function parseOptionalScoreThreshold(input: unknown, fieldName: string): number | undefined {
  if (input == null || input === "") {
    return undefined;
  }

  if (typeof input !== "number" || !Number.isFinite(input)) {
    throw new Error(`${fieldName} must be a number between 0 and 100 when provided.`);
  }

  const normalized = Number(input.toFixed(2));
  if (normalized < 0 || normalized > 100) {
    throw new Error(`${fieldName} must be between 0 and 100.`);
  }

  return normalized;
}

function parseVerdictConfig(input: VerdictConfigInput | null | undefined): VerdictConfig | undefined {
  if (!input || typeof input !== "object") {
    return undefined;
  }

  const verdictConfig: VerdictConfig = {};

  const strongSetupMinScore = parseOptionalScoreThreshold(
    input.strongSetupMinScore,
    "setup.verdictConfig.strongSetupMinScore"
  );
  if (strongSetupMinScore != null) {
    verdictConfig.strongSetupMinScore = strongSetupMinScore;
  }

  const moderateSetupMinScore = parseOptionalScoreThreshold(
    input.moderateSetupMinScore,
    "setup.verdictConfig.moderateSetupMinScore"
  );
  if (moderateSetupMinScore != null) {
    verdictConfig.moderateSetupMinScore = moderateSetupMinScore;
  }

  const watchlistMinScore = parseOptionalScoreThreshold(
    input.watchlistMinScore,
    "setup.verdictConfig.watchlistMinScore"
  );
  if (watchlistMinScore != null) {
    verdictConfig.watchlistMinScore = watchlistMinScore;
  }

  const rangeTradeMinConfluenceScore = parseOptionalScoreThreshold(
    input.rangeTradeMinConfluenceScore,
    "setup.verdictConfig.rangeTradeMinConfluenceScore"
  );
  if (rangeTradeMinConfluenceScore != null) {
    verdictConfig.rangeTradeMinConfluenceScore = rangeTradeMinConfluenceScore;
  }

  const minLiquidityScore = parseOptionalScoreThreshold(
    input.minLiquidityScore,
    "setup.verdictConfig.minLiquidityScore"
  );
  if (minLiquidityScore != null) {
    verdictConfig.minLiquidityScore = minLiquidityScore;
  }

  const resolvedStrong = verdictConfig.strongSetupMinScore ?? DEFAULT_VERDICT_CONFIG.strongSetupMinScore;
  const resolvedModerate = verdictConfig.moderateSetupMinScore ?? DEFAULT_VERDICT_CONFIG.moderateSetupMinScore;
  const resolvedWatchlist = verdictConfig.watchlistMinScore ?? DEFAULT_VERDICT_CONFIG.watchlistMinScore;

  if (resolvedStrong <= resolvedModerate) {
    throw new Error("setup.verdictConfig.strongSetupMinScore must be greater than moderateSetupMinScore.");
  }

  if (resolvedModerate <= resolvedWatchlist) {
    throw new Error("setup.verdictConfig.moderateSetupMinScore must be greater than watchlistMinScore.");
  }

  return Object.keys(verdictConfig).length > 0 ? verdictConfig : undefined;
}

export function resolveAnalyzeSetup(body: AnalyzeRequestInput): ResolvedAnalyzeSetup {
  const setup = body.setup && typeof body.setup === "object" ? body.setup : null;
  const pair = typeof body.pair === "string" ? normalizePairInput(body.pair) : "";
  const verdictConfig = parseVerdictConfig(setup?.verdictConfig);
  const historyRange = normalizeHistoricalRange(setup?.historyRange);
  const dateWindow = resolveDateWindow(historyRange, setup?.startDate, setup?.endDate);

  return {
    marketType: normalizeMarketType(setup?.marketType ?? body.marketType, pair),
    mode: normalizeAnalysisMode(),
    historyRange,
    startDate: dateWindow.startDate,
    endDate: dateWindow.endDate,
    notionalUsd: parseOptionalNotionalUsd(setup?.notionalUsd ?? body.notionalUsd),
    riskPct: parseRiskPct(setup?.riskPct, 1),
    maxDailyLossUsd: parseOptionalMaxDailyLossUsd(setup?.maxDailyLossUsd),
    riskAppetite: normalizeRiskAppetite(setup?.riskAppetite),
    enableNewsContext: parseOptionalBoolean(setup?.enableNewsContext, config.enableNewsContext),
    ...(verdictConfig ? { verdictConfig } : {}),
    timeframes: parseTimeframes(setup?.timeframes),
    timeframeAlignmentThreshold: parseTimeframeAlignmentThreshold(setup?.timeframeAlignmentThreshold)
  };
}

export function resolveAnalyzePairRequest(body: AnalyzeRequestInput): AnalyzePairRequest {
  const pair = typeof body.pair === "string" ? normalizePairInput(body.pair) : "";

  if (!pair) {
    throw new Error('Body must include pair: "BTCUSDT", "EURUSD", or another valid ticker/pair string.');
  }

  return {
    pair,
    setup: resolveAnalyzeSetup(body)
  };
}
