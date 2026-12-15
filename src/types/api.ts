export type AssetMarket = "crypto" | "forex";
export type AnalysisMode = "single" | "specialist";
export type RiskAppetite = "conservative" | "balanced" | "aggressive";
export type HistoricalRange = "30d" | "90d" | "180d";
export type Timeframe = "15m" | "1h" | "4h" | "1d" | "3d" | "1w" | "1M";

export type ApiSuccessResponse<T> = {
  ok: true;
  data: T;
};

export type ApiErrorResponse = {
  ok: false;
  error: string;
  reason?: string;
};

export type ApiResponse<T> = ApiSuccessResponse<T> | ApiErrorResponse;

export type VerdictConfig = {
  strongSetupMinScore?: number;
  moderateSetupMinScore?: number;
  watchlistMinScore?: number;
  rangeTradeMinConfluenceScore?: number;
  minLiquidityScore?: number;
};

export type AnalysisFilterSnapshot = {
  marketType: AssetMarket;
  mode: AnalysisMode;
  historyRange: HistoricalRange;
  startDate: string | null;
  endDate: string | null;
  notionalUsd: number | null;
  riskPct: number;
  maxDailyLossUsd: number | null;
  riskAppetite: RiskAppetite;
  enableNewsContext: boolean;
  verdictConfig: VerdictConfig | null;
};

export type RegimeDetection = {
  regime: "trending_up" | "trending_down" | "ranging" | "high_volatility" | "low_volatility";
  confidence: number;
  metrics: {
    adx: number;
    atr_pct: number;
    bollinger_bandwidth: number;
    realized_volatility_pct: number;
    ema_spread_pct: number;
    slope_pct: number;
  };
};

export type MethodBreakdownEntry = {
  method: "trend_following" | "mean_reversion" | "momentum" | "volume_orderflow" | "sentiment_news";
  verdict: "buy" | "sell" | "hold";
  confidence: number;
  rationale: string;
  weight: number;
};

export type RiskAdjustedMetrics = {
  reward_risk_ratio: number | null;
  max_drawdown_pct: number | null;
  sharpe_like_ratio: number | null;
  average_return_pct: number | null;
};

export type DataQualityIssue = {
  flagged: true;
  severity: "degraded" | "poor";
  reasons: string[];
  metrics: {
    staleTimeframes: Timeframe[];
    missingCandles: number;
    duplicateCandles: number;
    abnormalGaps: number;
    invalidCandles: number;
    priceSpikeCount: number;
    volumeSpikeCount: number;
    dataCompleteness: number;
  };
};

export type TradeExecutionGuide = {
  market: "margin" | "futures";
  stance: "enter_now" | "wait_for_trigger" | "stand_aside";
  setupBias: "long" | "short" | "neutral";
  marketCondition: string;
  whenToEnter: string;
  howToEnter: string;
  orderPlan: string[];
  stopLossPlan: string;
  takeProfitPlan: string;
  howToExit: string;
  beginnerChecklist: string[];
  leverageNote: string;
  caution: string;
};

export type CoinResearchSource = {
  provider: string;
  title: string;
  url: string;
  snippet: string;
  publishedAt: string | null;
  scraped: boolean;
};

export type CoinResearchCoverageTopic = {
  id:
    | "official_docs"
    | "on_chain_contract"
    | "tokenomics"
    | "vesting_unlocks"
    | "team_identity"
    | "funding_backers"
    | "audits_security"
    | "roadmap_catalysts"
    | "exchange_access";
  label: string;
  status: "documented" | "partial" | "not_found";
  detail: string;
  supportingSources: string[];
};

export type CoinResearchResponse = {
  project: string;
  generatedAt: string;
  marketStage: "pre_tge" | "pre_listing" | "unknown";
  investmentReadiness:
    | "high_conviction_watchlist"
    | "selective_speculation"
    | "wait_for_more_data"
    | "avoid_for_now";
  summary: string;
  purchaseGuidance: {
    guidance: string;
    reasons: string[];
  };
  sellStrategy: {
    baseCase: string;
    profitTakingPlan: string[];
    earlyExitSignals: string[];
  };
  diligenceChecklist: string[];
  catalysts: string[];
  riskFlags: string[];
  sourceCoverage: {
    totalSources: number;
    scrapedSources: number;
    binanceResearchReferenced: boolean;
    reputableSources: string[];
    coverageByTopic: CoinResearchCoverageTopic[];
    missingCriticalItems: string[];
  };
  sourceHighlights: CoinResearchSource[];
  disclaimer: string;
};

export type PreReleaseCoinStage =
  | "pre_tge"
  | "pre_listing"
  | "launchpad_or_premarket"
  | "early_access_watchlist";

export type PreReleaseCoinCandidate = {
  project: string;
  symbol: string | null;
  stage: PreReleaseCoinStage;
  whyItIsOnTheList: string;
  statusNote: string;
  keyCatalysts: string[];
  keyRisks: string[];
  sourceHighlights: CoinResearchSource[];
};

export type PreReleaseCoinWatchlistResponse = {
  generatedAt: string;
  asOfDate: string;
  focus: string;
  summary: string;
  candidates: PreReleaseCoinCandidate[];
  disclaimer: string;
};

export type DeepResearchMarket = "crypto" | "forex" | "stocks" | "multi_asset";

export type DeepResearchTimeframe =
  | "15m"
  | "1h"
  | "4h"
  | "1d"
  | "1w";

export type DeepResearchSignalBias =
  | "long"
  | "short"
  | "watchlist"
  | "avoid";

export type DeepResearchSource = {
  title: string;
  url: string;
};

export type DeepResearchTimeframeSignal = {
  timeframe: DeepResearchTimeframe;
  bias: DeepResearchSignalBias;
  confidence: number;
  entryZone: string;
  confirmationTrigger: string;
  takeProfitZone: string;
  stopLossZone: string;
  exitPlan: string;
};

export type DeepResearchCandidate = {
  symbol: string;
  assetName: string;
  market: Exclude<DeepResearchMarket, "multi_asset">;
  primaryThesis: string;
  strategicLens: string;
  catalystSummary: string;
  technicalSummary: string;
  liquiditySummary: string;
  rumorNewsEdge: string;
  alternativeEdge: string;
  keyCatalysts: string[];
  invalidationSignals: string[];
  timeframeSignals: DeepResearchTimeframeSignal[];
  entryChecklist: string[];
  exitChecklist: string[];
  supportingSources: DeepResearchSource[];
};

export type DeepResearchResponse = {
  generatedAt: string;
  asOfDate: string;
  focus: string;
  marketScope: DeepResearchMarket;
  summary: string;
  marketNarrative: string;
  baselinePrinciple: string;
  operatingPrinciples: string[];
  candidates: DeepResearchCandidate[];
  disclaimer: string;
};

export type SavedDeepResearchEntry = {
  id: number;
  createdAt: string;
  title: string;
  focus: string;
  marketScope: DeepResearchMarket;
  asOfDate: string;
  summary: string;
  textReport: string;
  report: DeepResearchResponse;
};

export type SavedFilterPreset = {
  id: string;
  source: "trade" | "analysis";
  pair: string;
  createdAt: string;
  label: string;
  detail: string;
  filters: AnalysisFilterSnapshot;
};

export type AnalyzeRequest = {
  pair: string;
  marketType?: AssetMarket;
  setup?: {
    marketType?: AssetMarket;
    mode?: AnalysisMode;
    historyRange?: HistoricalRange;
    startDate?: string;
    endDate?: string;
    notionalUsd?: number;
    riskPct?: number;
    maxDailyLossUsd?: number;
    riskAppetite?: RiskAppetite;
    enableNewsContext?: boolean;
    verdictConfig?: VerdictConfig;
    timeframes?: Timeframe[];
    timeframeAlignmentThreshold?: number;
  };
};

export type AnalyzeResponse = {
  pair: string;
  marketType: AssetMarket;
  setup: {
    marketType: AssetMarket;
    mode: AnalysisMode;
    historyRange: HistoricalRange;
    startDate: string | null;
    endDate: string | null;
    notionalUsd: number | null;
    riskPct: number;
    maxDailyLossUsd: number | null;
    riskAppetite: RiskAppetite;
    enableNewsContext: boolean;
    verdictConfig: VerdictConfig | null;
    timeframes: Timeframe[];
    timeframeAlignmentThreshold: number;
  };
  filters: AnalysisFilterSnapshot;
  mode: AnalysisMode;
  analysisNotionalUsd: number | null;
  analysis: {
    finalVerdict: string;
    bestTimeframeRecommendation: string;
    confidenceScore: number;
    convictionScore: number;
    summary: string;
    openAIConfirmation: {
      status: string;
      summary: string;
    };
    tradeSetups: Array<{
      direction: string;
      timeframe: string;
      setupQuality: number;
    }>;
    tradeExecutionGuides: TradeExecutionGuide[];
    regime?: RegimeDetection;
    ensemble_verdict?: "buy" | "sell" | "hold";
    conviction?: "high" | "medium" | "low";
    method_breakdown?: MethodBreakdownEntry[];
    timeframe_alignment?: number;
    timeframe_breakdown?: Array<{
      timeframe: Timeframe;
      ensemble_verdict: "buy" | "sell" | "hold";
      conviction: "high" | "medium" | "low";
      method_breakdown: MethodBreakdownEntry[];
    }>;
    confidence_calibrated?: number | null;
    risk_adjusted?: RiskAdjustedMetrics;
    explanation?: string;
    orchestrator_version?: string;
    data_quality_issue?: DataQualityIssue;
  };
};

export type AnalyzeActionResult =
  | {
      ok: true;
      data: AnalyzeResponse;
    }
  | {
      ok: false;
      error: string;
    };

export type PreReleaseCoinWatchlistActionResult =
  | {
      ok: true;
      data: PreReleaseCoinWatchlistResponse;
    }
  | {
      ok: false;
      error: string;
    };

export type HistoricalVerdictRunEvidence = {
  id: number;
  createdAt: string;
  finalVerdict: string;
  confidenceScore: number;
  convictionScore: number;
  ensembleVerdict: "buy" | "sell" | "hold" | null;
  outcome: "win" | "loss" | "flat" | null;
  realizedReturnPct: number | null;
  weightedDirectionScore: number;
};

export type HistoricalAnalysisVerdict = {
  pair: string;
  marketType: AssetMarket | null;
  source: "stored_analysis_history";
  analyzedRuns: number;
  requestedLimit: number;
  verdict: "buy" | "sell" | "hold";
  finalVerdict:
    | "strong long setup"
    | "strong short setup"
    | "moderate long setup"
    | "moderate short setup"
    | "range trade only"
    | "watchlist only"
    | "no trade";
  confidenceScore: number;
  convictionScore: number;
  directionalScore: number;
  summary: string;
  evidence: string[];
  stats: {
    longVotes: number;
    shortVotes: number;
    neutralVotes: number;
    resolvedRuns: number;
    resolvedWinRate: number | null;
    averageConfidenceScore: number;
    averageConvictionScore: number;
    latestRunAt: string;
    latestFinalVerdict: string;
  };
  recentRuns: HistoricalVerdictRunEvidence[];
};

export type HistoricalVerdictActionResult =
  | {
      ok: true;
      data: HistoricalAnalysisVerdict;
    }
  | {
      ok: false;
      error: string;
    };

export type ScanRequest = {
  strategy?: "volume" | "newest" | "hottest";
  limit?: number;
};

export type ScanResponse = {
  strategy: "volume" | "newest" | "hottest";
  limit: number;
  count: number;
  selectedPair: string | null;
  source: "binance" | "fallback" | "mixed" | "none";
  candidates: Array<{
    pair: string;
    quoteVolumeUsd: number;
    lastPrice: number;
    change24hPct: number;
    rankScore: number;
    strategy: "volume" | "newest" | "hottest";
    source: "binance" | "fallback";
  }>;
  openAIConfirmation: {
    provider: "openai" | "local";
    model: string | null;
    status: "confirmed" | "caution" | "not_confirmed" | "not_run";
    agreesWithSelection: boolean | null;
    agreementScore: number | null;
    summary: string;
    cautions: string[];
    alternativePair: string | null;
  };
};
