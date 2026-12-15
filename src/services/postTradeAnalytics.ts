/**
 * File Overview: src/services/postTradeAnalytics.ts
 * What: Provides reusable domain logic used by the backend and agent workflows.
 * Why: Keeps business rules and persistence details out of routes, tools, and orchestration code.
 * How: Exposes typed helpers that compose calculations, storage, formatting, and workflow-specific rules around one service concern.
 */

import { createHash, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";

import { config } from "../config";
import { readTextIfExists, writeJsonAtomic } from "./atomicFile";
import type {
  DriftSignal,
  ExperimentMetrics,
  ExperimentRecord,
  FeatureOutcomeRow,
  MarketRegimeTag,
  OptimizationJob,
  PerformanceSummary,
  PortfolioGrowthPolicyState,
  PostTradeAnalyticsSnapshot,
  ProfitabilityClass,
  ReasonInsight,
  RootCauseTag,
  StrategyAdjustmentRule,
  TradePostAnalysis
} from "../types/analytics";
import type { TradeRecord } from "../types/trade";

const ANALYTICS_VERSION = "phase4-v1";
const ANALYTICS_ROOT = path.resolve(process.cwd(), "data/analytics");
const SNAPSHOT_PATH = path.join(ANALYTICS_ROOT, "snapshot.json");
const DATASET_PATH = path.join(ANALYTICS_ROOT, "feature_outcomes.json");
const EXPERIMENTS_PATH = path.join(ANALYTICS_ROOT, "experiments.json");

type ClosedTradeContext = {
  equityBeforeUsd: number;
  consecutiveLossesBefore: number;
};

type SetupStats = {
  key: string;
  count: number;
  wins: number;
  pnl: number;
  rSum: number;
};

function round2(value: number): number {
  return Number(value.toFixed(2));
}

function round4(value: number): number {
  return Number(value.toFixed(4));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function toTimestamp(value: string | undefined): number {
  if (!value) {
    return 0;
  }
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

function toClosedTimestamp(trade: TradeRecord): number {
  return toTimestamp(trade.closedAt) || toTimestamp(trade.updatedAt) || toTimestamp(trade.createdAt);
}

function toRealizedPnlUsd(trade: TradeRecord): number {
  return round2(trade.realizedPnlUsd ?? trade.pnlUsd ?? 0);
}

function toRealizedR(trade: TradeRecord): number {
  const risk = trade.riskAtOpenUsd;
  if (typeof risk !== "number" || risk <= 0) {
    return 0;
  }
  return round4(toRealizedPnlUsd(trade) / risk);
}

function toProfitabilityClass(trade: TradeRecord): ProfitabilityClass {
  const pnl = toRealizedPnlUsd(trade);
  if (pnl > 0.01) {
    return "profitable";
  }
  if (pnl < -0.01) {
    return "loss";
  }
  return "breakeven";
}

function buildSetupBucket(trade: TradeRecord): string {
  const normalizedVerdict =
    trade.verdict.toLowerCase().includes("strong")
      ? "strong"
      : trade.verdict.toLowerCase().includes("moderate")
        ? "moderate"
        : trade.verdict.toLowerCase().includes("watch")
          ? "watchlist"
          : "other";
  return `${trade.direction}:${trade.timeframe}:${normalizedVerdict}`;
}

function detectRegime(trade: TradeRecord): MarketRegimeTag {
  const verdict = trade.verdict.toLowerCase();
  const rationale = trade.rationale.toLowerCase();

  if (trade.riskPct >= 3) {
    return "high_volatility";
  }
  if (verdict.includes("range") || rationale.includes("range")) {
    return "range";
  }
  if (verdict.includes("breakout") || rationale.includes("breakout")) {
    return "breakout";
  }
  if (verdict.includes("trend") || rationale.includes("trend")) {
    return "trend";
  }
  if (trade.timeframe === "4h" || trade.timeframe === "1d") {
    return "trend";
  }
  return "unclear";
}

function averageAbsoluteSlippageBps(trade: TradeRecord): number {
  const fills = trade.fills ?? [];
  if (fills.length === 0) {
    return 0;
  }
  const aggregate = fills.reduce((sum, fill) => sum + Math.abs(fill.slippageBps), 0);
  return round2(aggregate / fills.length);
}

function closeLatencyMinutes(trade: TradeRecord): number {
  const start = toTimestamp(trade.createdAt);
  const end = toTimestamp(trade.closedAt ?? trade.updatedAt);
  if (!start || !end || end <= start) {
    return 0;
  }
  return round2((end - start) / 60000);
}

function tagsForTrade(
  trade: TradeRecord,
  profitabilityClass: ProfitabilityClass,
  realizedR: number,
  context: ClosedTradeContext
): RootCauseTag[] {
  if (profitabilityClass !== "loss") {
    return [];
  }

  const tags = new Set<RootCauseTag>();
  const slippage = averageAbsoluteSlippageBps(trade);
  const latencyMinutes = closeLatencyMinutes(trade);
  const allowedRiskUsd = context.equityBeforeUsd * (config.growthBaseRiskPct / 100);

  if (trade.riskPct <= 0.45) {
    tags.add("stop_too_tight");
  }
  if (trade.riskPct >= 2.25 || realizedR <= -1.15) {
    tags.add("late_entry_chasing");
  }
  if (slippage >= 14) {
    tags.add("liquidity_slippage_shock");
  }
  if (trade.confidenceScore >= 70 && realizedR < -0.45) {
    tags.add("setup_quality_drift");
  }
  if (
    trade.closeReason === "risk_guardrail"
    || (latencyMinutes <= 90 && realizedR < -0.95 && slippage < 14)
  ) {
    tags.add("news_catalyst_adverse_move");
  }
  if (trade.riskAtOpenUsd > allowedRiskUsd * 1.35 || context.consecutiveLossesBefore >= config.growthLossStreakFloor) {
    tags.add("risk_sizing_error");
  }

  return [...tags].slice(0, 3);
}

function buildPostAnalysis(trade: TradeRecord, context: ClosedTradeContext): TradePostAnalysis {
  const profitabilityClass = toProfitabilityClass(trade);
  const realizedRMultiple = toRealizedR(trade);
  const rootCauseTags = tagsForTrade(trade, profitabilityClass, realizedRMultiple, context);
  return {
    profitabilityClass,
    realizedRMultiple,
    rootCauseTags,
    regimeTag: detectRegime(trade),
    setupBucket: buildSetupBucket(trade),
    analyticsVersion: ANALYTICS_VERSION,
    analyticsUpdatedAt: new Date().toISOString()
  };
}

function postAnalysisMatches(left: TradePostAnalysis | undefined, right: TradePostAnalysis): boolean {
  if (!left) {
    return false;
  }
  return (
    left.profitabilityClass === right.profitabilityClass
    && left.realizedRMultiple === right.realizedRMultiple
    && left.regimeTag === right.regimeTag
    && left.setupBucket === right.setupBucket
    && left.analyticsVersion === right.analyticsVersion
    && left.rootCauseTags.length === right.rootCauseTags.length
    && left.rootCauseTags.every((tag, index) => tag === right.rootCauseTags[index])
  );
}

function closedTradesSorted(trades: TradeRecord[]): TradeRecord[] {
  return trades
    .filter((trade) => trade.status === "closed")
    .slice()
    .sort((left, right) => toClosedTimestamp(left) - toClosedTimestamp(right));
}

function buildClosedTradeContext(trades: TradeRecord[]): Map<string, ClosedTradeContext> {
  const contexts = new Map<string, ClosedTradeContext>();
  const closedTrades = closedTradesSorted(trades);
  let equity = config.portfolioStartingEquityUsd;
  let lossStreak = 0;

  for (const trade of closedTrades) {
    contexts.set(trade.id, {
      equityBeforeUsd: round2(Math.max(0, equity)),
      consecutiveLossesBefore: lossStreak
    });
    const pnl = toRealizedPnlUsd(trade);
    equity = round2(Math.max(0, equity + pnl));
    if (pnl < 0) {
      lossStreak += 1;
    } else if (pnl > 0) {
      lossStreak = 0;
    }
  }

  return contexts;
}

function profitFactor(trades: TradeRecord[]): number {
  const grossProfit = trades
    .map((trade) => toRealizedPnlUsd(trade))
    .filter((value) => value > 0)
    .reduce((sum, value) => sum + value, 0);
  const grossLoss = Math.abs(
    trades
      .map((trade) => toRealizedPnlUsd(trade))
      .filter((value) => value < 0)
      .reduce((sum, value) => sum + value, 0)
  );
  if (grossLoss === 0) {
    return round2(grossProfit);
  }
  return round2(grossProfit / grossLoss);
}

function maxDrawdownUsd(trades: TradeRecord[]): number {
  let equity = 0;
  let peak = 0;
  let drawdown = 0;
  const sorted = trades.slice().sort((left, right) => toClosedTimestamp(left) - toClosedTimestamp(right));

  for (const trade of sorted) {
    equity = round2(equity + toRealizedPnlUsd(trade));
    peak = Math.max(peak, equity);
    drawdown = Math.max(drawdown, peak - equity);
  }
  return round2(drawdown);
}

function summaryForWindow(trades: TradeRecord[], fromTimestamp: number, toTimestampValue: number): PerformanceSummary {
  const filtered = trades.filter((trade) => {
    const ts = toClosedTimestamp(trade);
    return ts >= fromTimestamp && ts <= toTimestampValue;
  });
  const wins = filtered.filter((trade) => toRealizedPnlUsd(trade) > 0).length;
  const netPnlUsd = round2(filtered.reduce((sum, trade) => sum + toRealizedPnlUsd(trade), 0));
  const expectancyR =
    filtered.length === 0
      ? 0
      : round4(filtered.reduce((sum, trade) => sum + (trade.postTrade?.realizedRMultiple ?? toRealizedR(trade)), 0) / filtered.length);
  const toIsoDate = (value: number) => new Date(value).toISOString().slice(0, 10);

  return {
    from: toIsoDate(fromTimestamp),
    to: toIsoDate(toTimestampValue),
    closedTrades: filtered.length,
    winRatePct: filtered.length === 0 ? 0 : round2((wins / filtered.length) * 100),
    netPnlUsd,
    expectancyR,
    profitFactor: profitFactor(filtered),
    maxDrawdownUsd: maxDrawdownUsd(filtered)
  };
}

function reasonInsights(
  trades: TradeRecord[],
  selector: (trade: TradeRecord) => string[]
): ReasonInsight[] {
  const map = new Map<string, { count: number; pnl: number; r: number }>();
  const sample = trades.length;
  if (sample === 0) {
    return [];
  }

  for (const trade of trades) {
    const keys = selector(trade);
    const pnl = toRealizedPnlUsd(trade);
    const r = trade.postTrade?.realizedRMultiple ?? toRealizedR(trade);
    for (const key of keys) {
      const entry = map.get(key) ?? { count: 0, pnl: 0, r: 0 };
      entry.count += 1;
      entry.pnl += pnl;
      entry.r += r;
      map.set(key, entry);
    }
  }

  return [...map.entries()]
    .map(([key, value]) => ({
      key,
      count: value.count,
      sharePct: round2((value.count / sample) * 100),
      avgPnlUsd: round2(value.pnl / value.count),
      avgR: round4(value.r / value.count)
    }))
    .sort((left, right) => right.count - left.count);
}

function bySetupStats(trades: TradeRecord[]): SetupStats[] {
  const map = new Map<string, SetupStats>();
  for (const trade of trades) {
    const key = trade.postTrade?.setupBucket ?? buildSetupBucket(trade);
    const entry = map.get(key) ?? { key, count: 0, wins: 0, pnl: 0, rSum: 0 };
    const pnl = toRealizedPnlUsd(trade);
    entry.count += 1;
    if (pnl > 0) {
      entry.wins += 1;
    }
    entry.pnl += pnl;
    entry.rSum += trade.postTrade?.realizedRMultiple ?? toRealizedR(trade);
    map.set(key, entry);
  }

  return [...map.values()].sort((left, right) => right.count - left.count);
}

function driftSignals(trades: TradeRecord[]): DriftSignal[] {
  const grouped = new Map<string, TradeRecord[]>();
  for (const trade of trades) {
    const key = `${trade.postTrade?.regimeTag ?? detectRegime(trade)}:${trade.postTrade?.setupBucket ?? buildSetupBucket(trade)}`;
    const bucket = grouped.get(key) ?? [];
    bucket.push(trade);
    grouped.set(key, bucket);
  }

  const signals: DriftSignal[] = [];
  for (const [key, group] of grouped.entries()) {
    const sorted = group.slice().sort((left, right) => toClosedTimestamp(left) - toClosedTimestamp(right));
    if (sorted.length < 6) {
      continue;
    }

    const baselineWindow = Math.max(3, Math.floor(sorted.length * 0.6));
    const baseline = sorted.slice(0, baselineWindow);
    const recent = sorted.slice(baselineWindow);
    if (recent.length < 3) {
      continue;
    }

    const baselineExpectancy = baseline.reduce((sum, trade) => sum + (trade.postTrade?.realizedRMultiple ?? toRealizedR(trade)), 0) / baseline.length;
    const recentExpectancy = recent.reduce((sum, trade) => sum + (trade.postTrade?.realizedRMultiple ?? toRealizedR(trade)), 0) / recent.length;
    const baselineWinRate = baseline.filter((trade) => toRealizedPnlUsd(trade) > 0).length / baseline.length;
    const recentWinRate = recent.filter((trade) => toRealizedPnlUsd(trade) > 0).length / recent.length;
    const deltaExpectancy = recentExpectancy - baselineExpectancy;
    const deltaWinRate = (recentWinRate - baselineWinRate) * 100;
    const status: DriftSignal["status"] =
      deltaExpectancy <= -0.35 || deltaWinRate <= -12
        ? "degraded"
        : deltaExpectancy <= -0.2 || deltaWinRate <= -7
          ? "warning"
          : "stable";

    signals.push({
      setupBucket: key,
      sampleSize: sorted.length,
      baselineWindow: baseline.length,
      recentWindow: recent.length,
      baselineExpectancyR: round4(baselineExpectancy),
      recentExpectancyR: round4(recentExpectancy),
      deltaExpectancyR: round4(deltaExpectancy),
      baselineWinRatePct: round2(baselineWinRate * 100),
      recentWinRatePct: round2(recentWinRate * 100),
      deltaWinRatePct: round2(deltaWinRate),
      status
    });
  }

  return signals.sort((left, right) => {
    const severity = { degraded: 3, warning: 2, stable: 1 };
    const byStatus = severity[right.status] - severity[left.status];
    if (byStatus !== 0) {
      return byStatus;
    }
    return left.deltaExpectancyR - right.deltaExpectancyR;
  });
}

function strategyAdjustmentRules(trades: TradeRecord[]): StrategyAdjustmentRule[] {
  const stats = bySetupStats(trades);
  return stats
    .filter((item) => item.count >= 3 && item.rSum / item.count < 0)
    .map((item) => {
      const avgR = item.rSum / item.count;
      const winRate = (item.wins / item.count) * 100;
      const currentWeight = 1;
      const recommendedWeight = round2(clamp(1 + avgR * 0.45, 0.35, 0.95));
      return {
        setupBucket: item.key,
        sampleSize: item.count,
        avgR: round4(avgR),
        winRatePct: round2(winRate),
        currentWeight,
        recommendedWeight,
        reason: "Consistent underperformance in recent closed trades."
      };
    })
    .sort((left, right) => left.avgR - right.avgR);
}

function optimizationJobs(rules: StrategyAdjustmentRule[]): OptimizationJob[] {
  const generatedAt = new Date().toISOString();
  return rules.slice(0, 6).map((rule) => ({
    id: createHash("sha1")
      .update(`${rule.setupBucket}|${generatedAt.slice(0, 10)}`)
      .digest("hex")
      .slice(0, 12),
    generatedAt,
    setupBucket: rule.setupBucket,
    reason: `Avg R ${rule.avgR} and win rate ${rule.winRatePct}% below target.`,
    recommendation: `Reduce setup weight from ${rule.currentWeight} to ${rule.recommendedWeight} for ${rule.setupBucket}.`,
    safetyBounds: {
      min: 0.35,
      max: 1.05,
      unit: "weight_multiplier"
    },
    rollbackPlan: "Revert to weight 1.0 if 20-trade expectancy or win rate improves by less than 0.05R / 3%.",
    status: "proposed"
  }));
}

function toFeatureRow(trade: TradeRecord): FeatureOutcomeRow {
  const feeUsd = round2(trade.feesPaidUsd ?? trade.openFeeUsd ?? 0);
  const fills = trade.fills ?? [];
  const closeActions = fills.filter((fill) => fill.action === "close" || fill.action === "partial_close");
  return {
    tradeId: trade.id,
    closedDate: (trade.closedAt ?? trade.updatedAt).slice(0, 10),
    pair: trade.pair,
    mode: trade.mode,
    market: trade.market,
    source: trade.source,
    direction: trade.direction,
    timeframe: trade.timeframe,
    verdict: trade.verdict,
    confidenceScore: trade.confidenceScore,
    convictionScore: trade.convictionScore,
    riskPct: round4(trade.riskPct),
    riskAtOpenUsd: round2(trade.riskAtOpenUsd),
    notionalUsd: round2(trade.notionalUsd),
    feeUsd,
    slippageBps: averageAbsoluteSlippageBps(trade),
    closeReason: trade.closeReason ?? "unknown",
    closeFractionCount: closeActions.length || (trade.status === "closed" ? 1 : 0),
    realizedPnlUsd: toRealizedPnlUsd(trade),
    realizedRMultiple: trade.postTrade?.realizedRMultiple ?? toRealizedR(trade),
    profitabilityClass: trade.postTrade?.profitabilityClass ?? toProfitabilityClass(trade),
    regimeTag: trade.postTrade?.regimeTag ?? detectRegime(trade),
    rootCauseTags: trade.postTrade?.rootCauseTags ?? [],
    closeLatencyMinutes: closeLatencyMinutes(trade)
  };
}

function policyStateFromClosedTrades(closedTrades: TradeRecord[]): PortfolioGrowthPolicyState {
  let equity = config.portfolioStartingEquityUsd;
  let peak = equity;
  let consecutiveLosses = 0;

  for (const trade of closedTradesSorted(closedTrades)) {
    const pnl = toRealizedPnlUsd(trade);
    equity = round2(Math.max(0, equity + pnl));
    peak = Math.max(peak, equity);
    if (pnl < 0) {
      consecutiveLosses += 1;
    } else if (pnl > 0) {
      consecutiveLosses = 0;
    }
  }

  const drawdownPct = peak <= 0 ? 0 : round2(((peak - equity) / peak) * 100);
  const drawdownScale = clamp(
    1 - drawdownPct / Math.max(config.growthMaxDrawdownPct, 1),
    config.growthMinRiskPct / Math.max(config.growthBaseRiskPct, 0.01),
    1.25
  );
  const streakPenalty = clamp(
    1 - consecutiveLosses / Math.max(config.growthLossStreakFloor * 2, 2),
    0.45,
    1
  );
  const equityScale = clamp(Math.sqrt(Math.max(equity, 1) / config.portfolioStartingEquityUsd), 0.75, 1.25);
  const riskScale = round4(drawdownScale * streakPenalty * equityScale);
  const riskPct = round4(
    clamp(
      config.growthBaseRiskPct * riskScale,
      config.growthMinRiskPct,
      config.growthMaxRiskPct
    )
  );

  return {
    equityUsd: round2(equity),
    peakEquityUsd: round2(peak),
    drawdownPct,
    riskPct,
    riskScale,
    recommendedNotionalUsd: round2(config.defaultOrderNotionalUsd),
    consecutiveLosses
  };
}

function toExperimentMetrics(closedTrades: TradeRecord[]): ExperimentMetrics {
  const wins = closedTrades.filter((trade) => toRealizedPnlUsd(trade) > 0).length;
  const netPnl = round2(closedTrades.reduce((sum, trade) => sum + toRealizedPnlUsd(trade), 0));
  const expectancyR =
    closedTrades.length === 0
      ? 0
      : round4(closedTrades.reduce((sum, trade) => sum + (trade.postTrade?.realizedRMultiple ?? toRealizedR(trade)), 0) / closedTrades.length);

  return {
    sampleSize: closedTrades.length,
    winRatePct: closedTrades.length === 0 ? 0 : round2((wins / closedTrades.length) * 100),
    expectancyR,
    netPnlUsd: netPnl,
    maxDrawdownUsd: maxDrawdownUsd(closedTrades),
    profitFactor: profitFactor(closedTrades)
  };
}

async function ensureAnalyticsRoot(): Promise<void> {
  await mkdir(ANALYTICS_ROOT, { recursive: true });
}

async function readExperiments(): Promise<ExperimentRecord[]> {
  await ensureAnalyticsRoot();
  const raw = await readTextIfExists(EXPERIMENTS_PATH);
  if (!raw) {
    return [];
  }
  const parsed = JSON.parse(raw) as unknown;
  return Array.isArray(parsed) ? (parsed as ExperimentRecord[]) : [];
}

async function writeExperiments(items: ExperimentRecord[]): Promise<void> {
  await ensureAnalyticsRoot();
  await writeJsonAtomic(EXPERIMENTS_PATH, items);
}

function syncExperiments(
  jobs: OptimizationJob[],
  existing: ExperimentRecord[],
  beforeMetrics: ExperimentMetrics
): ExperimentRecord[] {
  const byTrigger = new Set(existing.map((item) => item.trigger));
  const next = [...existing];

  for (const job of jobs) {
    const trigger = `optimization:${job.id}`;
    if (byTrigger.has(trigger)) {
      continue;
    }
    next.push({
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      name: `Phase4 optimization - ${job.setupBucket}`,
      trigger,
      status: "proposed",
      setupBuckets: [job.setupBucket],
      changes: [job.recommendation],
      beforeMetrics
    });
  }

  return next
    .sort((left, right) => toTimestamp(right.createdAt) - toTimestamp(left.createdAt))
    .slice(0, 50);
}

function recommendedNotional(policy: PortfolioGrowthPolicyState, setupRiskPct: number): number {
  if (!Number.isFinite(setupRiskPct) || setupRiskPct <= 0) {
    return round2(config.defaultOrderNotionalUsd);
  }

  const riskUsdBudget = policy.equityUsd * (policy.riskPct / 100);
  const theoreticalNotional = riskUsdBudget / (setupRiskPct / 100);
  const maxByEquity = policy.equityUsd * 0.3;
  const ceiling = Math.max(config.growthMinNotionalUsd, Math.min(config.growthMaxNotionalUsd, maxByEquity));
  return round2(clamp(theoreticalNotional, config.growthMinNotionalUsd, ceiling));
}

export function buildPortfolioGrowthPolicyState(
  trades: TradeRecord[],
  setupRiskPct?: number
): PortfolioGrowthPolicyState {
  const closed = trades.filter((trade) => trade.status === "closed");
  const base = policyStateFromClosedTrades(closed);
  const nextNotional = recommendedNotional(base, setupRiskPct ?? 0);
  return {
    ...base,
    recommendedNotionalUsd: nextNotional
  };
}

export function annotateTradesWithPostAnalytics(input: TradeRecord[]): {
  trades: TradeRecord[];
  changed: TradeRecord[];
} {
  const contexts = buildClosedTradeContext(input);
  const changed: TradeRecord[] = [];
  const trades = input.map((trade) => {
    if (trade.status !== "closed") {
      return trade;
    }
    const context = contexts.get(trade.id) ?? {
      equityBeforeUsd: config.portfolioStartingEquityUsd,
      consecutiveLossesBefore: 0
    };
    const postTrade = buildPostAnalysis(trade, context);
    if (postAnalysisMatches(trade.postTrade, postTrade)) {
      return trade;
    }

    const next = { ...trade, postTrade };
    changed.push(next);
    return next;
  });

  return { trades, changed };
}

export async function runPostTradeAnalyticsLoop(input: TradeRecord[]): Promise<{
  snapshot: PostTradeAnalyticsSnapshot;
  updatedTrades: TradeRecord[];
  changedTrades: TradeRecord[];
}> {
  const { trades: updatedTrades, changed: changedTrades } = annotateTradesWithPostAnalytics(input);
  const closedTrades = closedTradesSorted(updatedTrades);
  const openTrades = updatedTrades.filter(
    (trade) => (trade.status === "open" || trade.status === "partially_closed") && (trade.remainingNotionalUsd ?? trade.notionalUsd) > 0
  );

  const now = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;
  const dailySummary = summaryForWindow(closedTrades, now - dayMs, now);
  const weeklySummary = summaryForWindow(closedTrades, now - (7 * dayMs), now);
  const drift = driftSignals(closedTrades);
  const adjustments = strategyAdjustmentRules(closedTrades);
  const jobs = optimizationJobs(adjustments);
  const featureRows = closedTrades.map((trade) => toFeatureRow(trade));
  const lossTrades = closedTrades.filter((trade) => (trade.postTrade?.profitabilityClass ?? toProfitabilityClass(trade)) === "loss");

  const topLossCauses = reasonInsights(lossTrades, (trade) => trade.postTrade?.rootCauseTags ?? []);
  const liquidityFailures = reasonInsights(
    lossTrades.filter((trade) => (trade.postTrade?.rootCauseTags ?? []).includes("liquidity_slippage_shock")),
    (trade) => [`${trade.pair}:${trade.timeframe}`]
  );
  const underperformingSetups = reasonInsights(
    closedTrades.filter((trade) => (trade.postTrade?.realizedRMultiple ?? 0) < 0),
    (trade) => [trade.postTrade?.setupBucket ?? buildSetupBucket(trade)]
  );

  await ensureAnalyticsRoot();
  await writeJsonAtomic(DATASET_PATH, featureRows);

  const existingExperiments = await readExperiments();
  const syncedExperiments = syncExperiments(jobs, existingExperiments, toExperimentMetrics(closedTrades));
  await writeExperiments(syncedExperiments);

  const policy = buildPortfolioGrowthPolicyState(updatedTrades);
  const snapshot: PostTradeAnalyticsSnapshot = {
    generatedAt: new Date().toISOString(),
    version: ANALYTICS_VERSION,
    totals: {
      totalTrades: updatedTrades.length,
      closedTrades: closedTrades.length,
      openTrades: openTrades.length
    },
    portfolioPolicy: policy,
    summaries: {
      daily: dailySummary,
      weekly: weeklySummary
    },
    insights: {
      topLossCauses: topLossCauses.slice(0, 6),
      setupDrift: drift.slice(0, 6),
      liquidityFailures: liquidityFailures.slice(0, 6),
      underperformingSetups: underperformingSetups.slice(0, 6)
    },
    strategyAdjustments: adjustments.slice(0, 8),
    optimizationJobs: jobs,
    driftSignals: drift,
    featureDataset: {
      rowCount: featureRows.length,
      updatedAt: new Date().toISOString()
    },
    experiments: {
      openCount: syncedExperiments.filter((item) => item.status === "proposed" || item.status === "running").length,
      items: syncedExperiments.slice(0, 8)
    }
  };

  await writeJsonAtomic(SNAPSHOT_PATH, snapshot);
  return { snapshot, updatedTrades, changedTrades };
}

export async function listExperimentRecords(): Promise<ExperimentRecord[]> {
  return readExperiments();
}

export async function createExperimentRecord(input: {
  name: string;
  trigger: string;
  setupBuckets: string[];
  changes: string[];
  trades: TradeRecord[];
}): Promise<ExperimentRecord> {
  const existing = await readExperiments();
  const beforeMetrics = toExperimentMetrics(closedTradesSorted(input.trades));
  const record: ExperimentRecord = {
    id: randomUUID(),
    createdAt: new Date().toISOString(),
    startedAt: new Date().toISOString(),
    name: input.name.trim(),
    trigger: input.trigger.trim(),
    status: "running",
    setupBuckets: input.setupBuckets,
    changes: input.changes,
    beforeMetrics
  };

  const next = [record, ...existing].slice(0, 100);
  await writeExperiments(next);
  return record;
}

export async function completeExperimentRecord(input: {
  id: string;
  status: "completed" | "rolled_back";
  trades: TradeRecord[];
}): Promise<ExperimentRecord | null> {
  const existing = await readExperiments();
  const index = existing.findIndex((item) => item.id === input.id);
  if (index === -1) {
    return null;
  }

  const afterMetrics = toExperimentMetrics(closedTradesSorted(input.trades));
  const previous = existing[index];
  const updated: ExperimentRecord = {
    ...previous,
    status: input.status,
    completedAt: new Date().toISOString(),
    afterMetrics,
    deltas: {
      winRatePct: round2(afterMetrics.winRatePct - previous.beforeMetrics.winRatePct),
      expectancyR: round4(afterMetrics.expectancyR - previous.beforeMetrics.expectancyR),
      netPnlUsd: round2(afterMetrics.netPnlUsd - previous.beforeMetrics.netPnlUsd),
      maxDrawdownUsd: round2(afterMetrics.maxDrawdownUsd - previous.beforeMetrics.maxDrawdownUsd)
    }
  };
  existing[index] = updated;
  await writeExperiments(existing);
  return updated;
}
