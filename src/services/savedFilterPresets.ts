import { listAnalysisHistory } from "./analysisStore";
import { listTrades } from "./tradeStore";
import type { AnalysisHistoryEntry } from "../types/analysis";
import type { TradeRecord } from "../types/trade";
import type { AnalysisFilterSnapshot, SavedFilterPreset } from "../types/api";

const DEFAULT_SAVED_SETTINGS_CANDIDATE_LIMIT = 40;
const SEARCHED_SAVED_SETTINGS_CANDIDATE_LIMIT = 100;
const DEFAULT_SAVED_SETTINGS_DISPLAY_LIMIT = 8;

type SavedFilterPresetOptions = {
  userId: number;
  search?: string;
  limit?: number;
};

type PresetBuilder<T> = (record: T) => SavedFilterPreset | null;

function filterKey(filters: AnalysisFilterSnapshot): string {
  return JSON.stringify({
    marketType: filters.marketType,
    mode: filters.mode,
    historyRange: filters.historyRange,
    startDate: filters.startDate,
    endDate: filters.endDate,
    notionalUsd: filters.notionalUsd,
    riskPct: filters.riskPct,
    maxDailyLossUsd: filters.maxDailyLossUsd,
    riskAppetite: filters.riskAppetite,
    enableNewsContext: filters.enableNewsContext,
    verdictConfig: filters.verdictConfig,
  });
}

function presetDetail(filters: AnalysisFilterSnapshot): string {
  const dateWindow =
    filters.startDate || filters.endDate
      ? `${filters.startDate ?? "auto"} to ${filters.endDate ?? "today"}`
      : filters.historyRange;
  const notional =
    filters.notionalUsd == null ? "unsized" : `$${filters.notionalUsd.toFixed(2)}`;
  const customThresholds =
    filters.verdictConfig == null
      ? 0
      : Object.values(filters.verdictConfig).filter(
          (value) => typeof value === "number",
        ).length;

  return `${filters.marketType} / ${filters.mode} / ${dateWindow} / ${notional} / ${customThresholds} thresholds`;
}

function formatSearchDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return date.toLocaleDateString("en", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function matchesPresetSearch(preset: SavedFilterPreset, search: string): boolean {
  const normalizedSearch = search.trim().toLowerCase();
  if (!normalizedSearch) {
    return true;
  }

  return [
    preset.source,
    preset.pair,
    preset.label,
    preset.detail,
    formatSearchDate(preset.createdAt),
  ]
    .join(" ")
    .toLowerCase()
    .includes(normalizedSearch);
}

function addPreset(
  presets: SavedFilterPreset[],
  seen: Set<string>,
  preset: SavedFilterPreset,
): void {
  const key = filterKey(preset.filters);
  if (seen.has(key)) {
    return;
  }

  seen.add(key);
  presets.push(preset);
}

async function loadCandidates<T>(
  search: string,
  load: (pairSearch?: string) => Promise<T[]>,
): Promise<T[]> {
  const [recent, searched] = await Promise.all([
    load(),
    search ? load(search) : Promise.resolve([] as T[]),
  ]);

  return [...recent, ...searched];
}

function addBuiltPresets<T>(
  presets: SavedFilterPreset[],
  seen: Set<string>,
  records: T[],
  buildPreset: PresetBuilder<T>,
): void {
  for (const record of records) {
    const preset = buildPreset(record);
    if (!preset) {
      continue;
    }

    addPreset(presets, seen, preset);
  }
}

function buildTradePreset(trade: TradeRecord): SavedFilterPreset | null {
  if (!trade.filters) {
    return null;
  }

  return {
    id: `trade-${trade.id}`,
    source: "trade",
    pair: trade.pair,
    createdAt: trade.createdAt,
    label: `${trade.pair} trade`,
    detail: presetDetail(trade.filters),
    filters: trade.filters,
  };
}

function buildAnalysisPreset(entry: AnalysisHistoryEntry): SavedFilterPreset {
  return {
    id: `analysis-${entry.id}`,
    source: "analysis",
    pair: entry.pair,
    createdAt: entry.createdAt,
    label: `${entry.pair} analysis`,
    detail: presetDetail(entry.filters),
    filters: entry.filters,
  };
}

export async function loadSavedFilterPresets(
  options: SavedFilterPresetOptions,
): Promise<SavedFilterPreset[]> {
  const search = options.search?.trim() ?? "";
  const displayLimit = Math.max(
    1,
    Math.min(options.limit ?? DEFAULT_SAVED_SETTINGS_DISPLAY_LIMIT, 50),
  );
  const candidateLimit = search
    ? SEARCHED_SAVED_SETTINGS_CANDIDATE_LIMIT
    : DEFAULT_SAVED_SETTINGS_CANDIDATE_LIMIT;
  const tradeQuery = {
    userId: options.userId,
    hasFilters: true,
    newestFirst: true,
    limit: candidateLimit,
  } as const;
  const historyQuery = {
    userId: options.userId,
    limit: candidateLimit,
  } as const;

  const [tradeCandidates, historyCandidates] = await Promise.all([
    loadCandidates(search, (pairSearch) =>
      listTrades({
        ...tradeQuery,
        ...(pairSearch ? { pairSearch } : {}),
      }),
    ),
    loadCandidates(search, (pairSearch) =>
      listAnalysisHistory({
        ...historyQuery,
        ...(pairSearch ? { pairSearch } : {}),
      }),
    ),
  ]);
  const seen = new Set<string>();
  const presets: SavedFilterPreset[] = [];

  addBuiltPresets(presets, seen, tradeCandidates, buildTradePreset);
  addBuiltPresets(presets, seen, historyCandidates, buildAnalysisPreset);

  return presets
    .filter((preset) => matchesPresetSearch(preset, search))
    .slice(0, displayLimit);
}
