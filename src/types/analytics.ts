/**
 * File Overview: src/types/analytics.ts
 * Purpose: Defines shared TypeScript contracts used across the application.
 */

import type { TradeDirection, TradeMarket, TradeMode, TradeRecord, TradeSource } from "./trade";
import type { Timeframe } from "./analysis";

export type ProfitabilityClass = "profitable" | "breakeven" | "loss";

export type RootCauseTag =
  | "late_entry_chasing"
  | "stop_too_tight"
  | "setup_quality_drift"
  | "liquidity_slippage_shock"
  | "news_catalyst_adverse_move"
  | "risk_sizing_error";

export type MarketRegimeTag = "trend" | "range" | "breakout" | "high_volatility" | "unclear";

export type TradePostAnalysis = {
  profitabilityClass: ProfitabilityClass;
  realizedRMultiple: number;
  rootCauseTags: RootCauseTag[];
  regimeTag: MarketRegimeTag;
  setupBucket: string;
  analyticsVersion: string;
  analyticsUpdatedAt: string;
};

export type FeatureOutcomeRow = {
  tradeId: string;
  closedDate: string;
  pair: string;
  mode: TradeMode;
  market: TradeMarket;
  source: TradeSource;
  direction: TradeDirection;
  timeframe: Timeframe;
  verdict: string;
  confidenceScore: number;
  convictionScore: number;
  riskPct: number;
  riskAtOpenUsd: number;
  notionalUsd: number;
  feeUsd: number;
  slippageBps: number;
  closeReason: string;
  closeFractionCount: number;
  realizedPnlUsd: number;
  realizedRMultiple: number;
  profitabilityClass: ProfitabilityClass;
  regimeTag: MarketRegimeTag;
  rootCauseTags: RootCauseTag[];
  closeLatencyMinutes: number;
};

export type PerformanceSummary = {
  from: string;
  to: string;
  closedTrades: number;
  winRatePct: number;
  netPnlUsd: number;
  expectancyR: number;
  profitFactor: number;
  maxDrawdownUsd: number;
};

export type ReasonInsight = {
  key: string;
  count: number;
  sharePct: number;
  avgPnlUsd: number;
  avgR: number;
};

export type DriftSignal = {
  setupBucket: string;
  sampleSize: number;
  baselineWindow: number;
  recentWindow: number;
  baselineExpectancyR: number;
  recentExpectancyR: number;
  deltaExpectancyR: number;
  baselineWinRatePct: number;
  recentWinRatePct: number;
  deltaWinRatePct: number;
  status: "stable" | "warning" | "degraded";
};

export type StrategyAdjustmentRule = {
  setupBucket: string;
  sampleSize: number;
  avgR: number;
  winRatePct: number;
  currentWeight: number;
  recommendedWeight: number;
  reason: string;
};

export type OptimizationJob = {
  id: string;
  generatedAt: string;
  setupBucket: string;
  reason: string;
  recommendation: string;
  safetyBounds: {
    min: number;
    max: number;
    unit: string;
  };
  rollbackPlan: string;
  status: "proposed" | "applied" | "rolled_back";
};

export type ExperimentMetrics = {
  sampleSize: number;
  winRatePct: number;
  expectancyR: number;
  netPnlUsd: number;
  maxDrawdownUsd: number;
  profitFactor: number;
};

export type ExperimentRecord = {
  id: string;
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
  name: string;
  trigger: string;
  status: "proposed" | "running" | "completed" | "rolled_back";
  setupBuckets: string[];
  changes: string[];
  beforeMetrics: ExperimentMetrics;
  afterMetrics?: ExperimentMetrics;
  deltas?: {
    winRatePct: number;
    expectancyR: number;
    netPnlUsd: number;
    maxDrawdownUsd: number;
  };
};

export type PortfolioGrowthPolicyState = {
  equityUsd: number;
  peakEquityUsd: number;
  drawdownPct: number;
  riskPct: number;
  riskScale: number;
  recommendedNotionalUsd: number;
  consecutiveLosses: number;
};

export type PostTradeAnalyticsSnapshot = {
  generatedAt: string;
  version: string;
  totals: {
    totalTrades: number;
    closedTrades: number;
    openTrades: number;
  };
  portfolioPolicy: PortfolioGrowthPolicyState;
  summaries: {
    daily: PerformanceSummary;
    weekly: PerformanceSummary;
  };
  insights: {
    topLossCauses: ReasonInsight[];
    setupDrift: DriftSignal[];
    liquidityFailures: ReasonInsight[];
    underperformingSetups: ReasonInsight[];
  };
  strategyAdjustments: StrategyAdjustmentRule[];
  optimizationJobs: OptimizationJob[];
  driftSignals: DriftSignal[];
  featureDataset: {
    rowCount: number;
    updatedAt: string;
  };
  experiments: {
    openCount: number;
    items: ExperimentRecord[];
  };
};

export type AnalyticsSummaryResponse = {
  analytics: PostTradeAnalyticsSnapshot;
  trades: TradeRecord[];
};
