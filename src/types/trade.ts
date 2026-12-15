/**
 * File Overview: src/types/trade.ts
 * Purpose: Defines shared TypeScript contracts used across the application.
 */

import type { AnalysisFilterSnapshot, Timeframe } from "./analysis";
import type { TradePostAnalysis } from "./analytics";

export type TradeMode = "demo" | "live";
export type TradeMarket = "spot" | "futures";
export type TradeStatus = "open" | "partially_closed" | "closed" | "cancelled";
export type TradeDirection = "long" | "short";
export type ExchangeProvider = "binance" | "bybit";
export type ScanStrategy = "volume" | "newest" | "hottest";
export type TradeSource = "manual_pair" | "auto_volume_scan" | "auto_newest_scan" | "auto_hottest_scan";
export type CloseReason = "manual" | "risk_guardrail" | "system";
export type FillAction = "open" | "partial_close" | "close";
export type FillSide = "buy" | "sell";
export type ExecutionVenue =
  | "binance_spot_demo"
  | "binance_spot_live"
  | "binance_futures_demo"
  | "binance_futures_live"
  | "bybit_spot_demo"
  | "bybit_spot_live"
  | "bybit_futures_demo"
  | "bybit_futures_live"
  | "live_exchange"
  | "live_exchange_dry_run";

export type ExecutionFill = {
  fillId: string;
  action: FillAction;
  timestamp: string;
  venue: ExecutionVenue;
  dryRun: boolean;
  clientOrderId: string;
  exchangeOrderId: string;
  side: FillSide;
  price: number;
  quantity: number;
  notionalUsd: number;
  feeUsd: number;
  feeBps: number;
  slippageBps: number;
};

export type TradeRecord = {
  id: string;
  createdAt: string;
  updatedAt: string;
  date: string;
  pair: string;
  asset: string;
  mode: TradeMode;
  market: TradeMarket;
  provider: ExchangeProvider;
  status: TradeStatus;
  source: TradeSource;
  direction: TradeDirection;
  timeframe: Timeframe;
  entryPrice: number;
  stopPrice: number;
  target1Price: number;
  target2Price: number;
  notionalUsd: number;
  riskPct: number;
  riskAtOpenUsd: number;
  verdict: string;
  confidenceScore: number;
  convictionScore: number;
  rationale: string;
  filters?: AnalysisFilterSnapshot;
  idempotencyKey?: string;
  decisionAuditId?: string;
  remainingNotionalUsd?: number;
  openFeeUsd?: number;
  allocatedOpenFeeUsd?: number;
  feesPaidUsd?: number;
  realizedPnlUsd?: number;
  fills?: ExecutionFill[];
  closePrice?: number;
  pnlUsd?: number;
  closedAt?: string;
  closeReason?: CloseReason;
  closeNote?: string;
  postTrade?: TradePostAnalysis;
};

export type DecisionAuditAction = "open_trade" | "no_trade" | "blocked_by_risk";

export type DecisionAuditPayload = {
  pair: string;
  source: TradeSource;
  scanStrategy?: ScanStrategy;
  mode: TradeMode;
  market: TradeMarket;
  action: DecisionAuditAction;
  reason?: string;
  analysis: {
    finalVerdict: string;
    confidenceScore: number;
    convictionScore: number;
    bestTimeframeRecommendation: Timeframe | "no trade";
    topSetupDirection?: TradeDirection | "neutral";
    topSetupTimeframe?: Timeframe;
    topSetupQuality?: number;
  };
  candidateTrade?: {
    direction: TradeDirection;
    timeframe: Timeframe;
    entryPrice: number;
    stopPrice: number;
    target1Price: number;
    target2Price: number;
    notionalUsd: number;
    riskPct: number;
    riskAtOpenUsd: number;
  };
  riskDecision?: RiskDecision;
};

export type DecisionAuditRecord = {
  decisionId: string;
  payloadHash: string;
  date: string;
  createdAt: string;
  payload: DecisionAuditPayload;
};

export type TradeQuery = {
  userId?: number;
  date?: string;
  status?: TradeStatus;
  mode?: TradeMode;
  market?: TradeMarket;
  pair?: string;
  pairSearch?: string;
  limit?: number;
  newestFirst?: boolean;
  hasFilters?: boolean;
};

export type RiskGuardrailConfig = {
  maxDailyLossUsd: number;
  maxGrossExposureUsd: number;
  maxOpenTrades: number;
};

export type GuardrailViolationCode =
  | "max_open_trades"
  | "max_gross_exposure"
  | "max_daily_loss"
  | "projected_daily_loss";

export type GuardrailViolation = {
  code: GuardrailViolationCode;
  message: string;
  current: number;
  limit: number;
};

export type RiskSnapshot = {
  openTrades: number;
  grossExposureUsd: number;
  dailyRealizedLossUsd: number;
  projectedDailyLossUsd: number;
};

export type RiskDecision = {
  allowed: boolean;
  snapshot: RiskSnapshot;
  violations: GuardrailViolation[];
};

export type ModeState = {
  mode: TradeMode;
  market: TradeMarket;
  provider: ExchangeProvider;
  updatedAt: string;
};

export type ListingSource =
  | "binance_exchange_info"
  | "binance_new_listing_announcement"
  | "binance_alpha_listing"
  | "binance_megadrop_listing";

export type PriceConversions = {
  usd: number;
  btc?: number;
  eth?: number;
  bnb?: number;
  eur?: number;
};

export type ScanCandidate = {
  pair: string;
  quoteVolumeUsd: number;
  lastPrice: number;
  change24hPct: number;
  rankScore: number;
  strategy: ScanStrategy;
  listedAt?: string;
  listingSource?: ListingSource;
  listingTitle?: string;
  priceConversions?: PriceConversions;
  source: "binance" | "fallback";
};

export type ScanOpenAIConfirmation = {
  provider: "openai" | "local";
  model: string | null;
  status: "confirmed" | "caution" | "not_confirmed" | "not_run";
  agreesWithSelection: boolean | null;
  agreementScore: number | null;
  summary: string;
  cautions: string[];
  alternativePair: string | null;
};
