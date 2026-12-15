/**
 * File Overview: src/types/analysis.ts
 * Purpose: Defines shared TypeScript contracts used across the application.
 */

export type AnalysisMode = "single" | "specialist";
export type AssetMarket = "crypto" | "forex";
export type RiskAppetite = "conservative" | "balanced" | "aggressive";
export type HistoricalRange = "30d" | "90d" | "180d";
export type Timeframe = "15m" | "1h" | "4h" | "1d" | "3d" | "1w" | "1M";
export type TradeStyle = "scalp" | "swing" | "position";
export type Direction = "long" | "short" | "neutral";
export type Bias = "bullish" | "bearish" | "neutral";
export type FinalVerdict =
  | "strong long setup"
  | "strong short setup"
  | "moderate long setup"
  | "moderate short setup"
  | "range trade only"
  | "watchlist only"
  | "no trade";

export type MarketRegime = "trending" | "ranging" | "volatile" | "low-liquidity" | "unclear";
export type DetectedRegime = "trending_up" | "trending_down" | "ranging" | "high_volatility" | "low_volatility";
export type EnsembleVerdict = "buy" | "sell" | "hold";
export type ConvictionLevel = "high" | "medium" | "low";
export type MethodName = "trend_following" | "mean_reversion" | "momentum" | "volume_orderflow" | "sentiment_news";

export type Candle = {
  timestamp: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

export type IndicatorSnapshot = {
  timeframe: Timeframe;
  rsi: number | null;
  macd: number | null;
  macdSignal: number | null;
  macdHistogram: number | null;
  stochasticRsi: number | null;
  atr: number | null;
  ema20: number | null;
  ema50: number | null;
  ema100: number | null;
  ema200: number | null;
  vwap: number | null;
};

export type PriceContext = {
  asset: string;
  tickerOrPair: string;
  lastPrice: number | null;
  change24hPct: number | null;
  volume24h: number | null;
};

export type LiquidityContext = {
  liquidityScore: number;
  spreadBps: number | null;
  slippageRisk: "low" | "moderate" | "high";
  orderBookQuality: "strong" | "mixed" | "weak";
  recentVolumeRatio: number;
  volumeTrendDirection: "expanding" | "steady" | "fading";
  participationNote: string;
};

export type VolatilityContext = {
  atrPctByTimeframe: Partial<Record<Timeframe, number>>;
  volatilityRegime: "compressed" | "normal" | "elevated" | "extreme";
  tradability: "clean" | "tradable" | "difficult" | "poor";
  note: string;
};

export type NewsContext = {
  enabled: boolean;
  summary: string;
  catalystRisk: "none" | "low" | "moderate" | "high";
  sourceNotes: SourceNote[];
};

export type SourceNote = {
  provider: string;
  detail: string;
  url?: string | undefined;
  timestamp?: string | undefined;
};

export type MarketDataBundle = {
  assetInput: string;
  marketType: AssetMarket;
  resolvedAsset: string;
  tickerOrPair: string;
  sourceNotes: SourceNote[];
  priceContext: PriceContext;
  candles: Record<Timeframe, Candle[]>;
  indicators: Record<Timeframe, IndicatorSnapshot>;
  liquidity: LiquidityContext;
  volatility: VolatilityContext;
  news: NewsContext;
  dataCompleteness: number;
  scenarioTag: string;
};

export type RegimeDetection = {
  regime: DetectedRegime;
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

export type AnalysisInputContext = {
  assetInput: string;
  marketType: AssetMarket;
  tickerOrPair: string;
  timeframes: Timeframe[];
  notionalUsd?: number;
  riskPct?: number;
  maxDailyLossUsd?: number;
  riskAppetite?: RiskAppetite;
};

export type AnalysisSizingContext = {
  notionalUsd?: number;
  riskPct?: number;
  maxDailyLossUsd?: number;
  riskAppetite?: RiskAppetite;
};

export type VerdictConfig = {
  strongSetupMinScore?: number;
  moderateSetupMinScore?: number;
  watchlistMinScore?: number;
  rangeTradeMinConfluenceScore?: number;
  minLiquidityScore?: number;
};

export type AnalysisRuntimeOptions = {
  enableNewsContext?: boolean;
  marketType?: AssetMarket;
  historyRange?: HistoricalRange;
  startDate?: string;
  endDate?: string;
  useOpenAIConfirmation?: boolean;
  verdictConfig?: VerdictConfig;
  timeframes?: Timeframe[];
  timeframeAlignmentThreshold?: number;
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

export type KeyLevels = {
  supports: string[];
  resistances: string[];
  invalidationLevels: string[];
};

export type TradeSetup = {
  setupType: string;
  direction: "long" | "short" | "neutral";
  rationale: string;
  entryZone: string;
  confirmationTrigger: string;
  invalidationZone: string;
  target1: string;
  target2: string;
  riskRewardEstimate: string;
  timeframe: Timeframe;
  setupQuality: number;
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

export type TradeSuitabilityEntry = {
  suitable: boolean;
  rationale: string;
};

export type TradeSuitability = {
  scalp: TradeSuitabilityEntry;
  swing: TradeSuitabilityEntry;
  position: TradeSuitabilityEntry;
};

export type SpecialistNote = {
  score: number;
  confidence: number;
  directionBias: Direction;
  summary: string;
  details: string[];
};

export type DataQualityStatus = "good" | "degraded" | "poor";

export type DataQualityReport = {
  status: DataQualityStatus;
  missingCandles: number;
  duplicateCandles: number;
  abnormalGaps: number;
  liquidityWarning: boolean;
  notes: string[];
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

export type StructureState =
  | "higher_highs_higher_lows"
  | "lower_highs_lower_lows"
  | "range"
  | "transition";

export type StructureTrend = "bullish" | "bearish" | "sideways" | "transitional";

export type StructureReport = {
  trend: StructureTrend;
  structure: StructureState;
  emaAlignment: "bullish" | "bearish" | "mixed";
  trendStrength: number;
  exhaustionRisk: "low" | "moderate" | "high";
};

export type LevelZone = {
  kind: "support" | "resistance" | "liquidity";
  label: string;
  low: number;
  high: number;
  score: number;
  touches: number;
};

export type LevelReport = {
  supportZones: LevelZone[];
  resistanceZones: LevelZone[];
  liquidityZones: LevelZone[];
  nearestKeyLevel: number | null;
};

export type IndicatorReport = {
  momentum: Bias;
  volatility: "expanding" | "stable" | "contracting";
  rsi: number | null;
  macdSignal: "bullish_cross" | "bearish_cross" | "bullish" | "bearish" | "flat";
  atr: number | null;
  vwap: number | null;
  divergence: "bullish" | "bearish" | "none";
  indicatorScore: number;
};

export type PatternSignal = {
  name: string;
  confidence: number;
  locationQuality: "near_support" | "near_resistance" | "mid_range" | "breakout_area";
  status: "developing" | "confirmed" | "invalidated";
};

export type VolumeValidationReport = {
  volumeSignal: "confirmed" | "mixed" | "weak";
  relativeVolume: number;
  breakoutQuality: "strong" | "moderate" | "weak";
  fakeoutRisk: "low" | "moderate" | "high";
  obvConfirmation: "positive" | "negative" | "neutral";
  score: number;
};

export type RegimeReport = {
  marketRegime: MarketRegime;
  preferredStrategy: "breakout" | "pullback_continuation" | "range_bounce" | "reversal" | "none";
  avoid: string[];
  summary: string;
};

export type ConfluenceReport = {
  trendScore: number;
  levelScore: number;
  momentumScore: number;
  volumeScore: number;
  patternScore: number;
  riskPenalty: number;
  totalScore: number;
  bias: Bias;
  shouldTrade: boolean;
  summary: string;
};

export type RiskPlan = {
  riskPerTrade: string;
  positionSize: number | null;
  maxLoss: number | null;
  riskWarning: "normal" | "tight_stop" | "wide_stop" | "overexposed" | "abnormal_volatility" | "size_unspecified";
  notes: string[];
};

export type SetupScoreBreakdown = {
  marketStructure: number;
  momentumAlignment: number;
  volumeConfirmation: number;
  multiTimeframeAlignment: number;
  volatilityExecutionQuality: number;
  riskRewardQuality: number;
  totalScore: number;
  dominantDirection: Direction;
};

export type OpenAIConfirmation = {
  provider: "openai" | "local";
  model: string | null;
  status: "confirmed" | "caution" | "not_confirmed" | "not_run";
  agreesWithVerdict: boolean | null;
  agreesWithTradeSetups: boolean | null;
  agreementScore: number | null;
  summary: string;
  cautions: string[];
};

export type MethodBreakdownEntry = {
  method: MethodName;
  verdict: EnsembleVerdict;
  confidence: number;
  rationale: string;
  weight: number;
};

export type TimeframeBreakdownEntry = {
  timeframe: Timeframe;
  ensemble_verdict: EnsembleVerdict;
  conviction: ConvictionLevel;
  method_breakdown: MethodBreakdownEntry[];
};

export type RiskAdjustedMetrics = {
  reward_risk_ratio: number | null;
  max_drawdown_pct: number | null;
  sharpe_like_ratio: number | null;
  average_return_pct: number | null;
};

export type AnalysisTrace = {
  rawOpenAIResponse: unknown | null;
  openAIModel: string | null;
  openAIReviewAttempted: boolean;
};

export type AnalysisResult = {
  asset: string;
  tickerOrPair: string;
  summary: string;
  marketRegime: MarketRegime;
  higherTimeframeView: string;
  midTimeframeView: string;
  lowerTimeframeView: string;
  structureAnalysis: string;
  momentumAnalysis: string;
  volumeAnalysis: string;
  movingAverageAnalysis: string;
  volatilityAnalysis: string;
  keyLevels: KeyLevels;
  liquidityExecutionNotes: string;
  dataQuality: DataQualityReport;
  marketStructure: StructureReport;
  levelAnalysis: LevelReport;
  indicatorSignals: IndicatorReport;
  patternSignals: PatternSignal[];
  volumeValidation: VolumeValidationReport;
  regimeContext: RegimeReport;
  confluence: ConfluenceReport;
  tradeSetups: TradeSetup[];
  tradeExecutionGuides: TradeExecutionGuide[];
  tradeSuitability: TradeSuitability;
  riskPlan: RiskPlan;
  bestTimeframeRecommendation: Timeframe | "no trade";
  confidenceScore: number;
  convictionScore: number;
  finalVerdict: FinalVerdict;
  traderNote: string;
  disclaimer: string;
  sourceNotes: SourceNote[];
  openAIConfirmation: OpenAIConfirmation;
  scoreBreakdown: SetupScoreBreakdown;
  regime?: RegimeDetection | undefined;
  ensemble_verdict?: EnsembleVerdict | undefined;
  conviction?: ConvictionLevel | undefined;
  method_breakdown?: MethodBreakdownEntry[] | undefined;
  timeframe_alignment?: number | undefined;
  timeframe_breakdown?: TimeframeBreakdownEntry[] | undefined;
  confidence_calibrated?: number | null | undefined;
  risk_adjusted?: RiskAdjustedMetrics | undefined;
  explanation?: string | undefined;
  orchestrator_version?: string | undefined;
  data_quality_issue?: DataQualityIssue | undefined;
};

export type AnalysisWithTrace = {
  analysis: AnalysisResult;
  trace: AnalysisTrace;
};

export type AnalysisHistoryEntry = {
  id: number;
  createdAt: string;
  pair: string;
  marketType: AssetMarket;
  mode: AnalysisMode;
  notionalUsd: number | null;
  riskPct: number;
  maxDailyLossUsd: number | null;
  riskAppetite: RiskAppetite;
  enableNewsContext: boolean;
  filters: AnalysisFilterSnapshot;
  verdictConfig: VerdictConfig | null;
  finalVerdict: string;
  confidenceScore: number;
  convictionScore: number;
  openAIModel: string | null;
  openAIReviewAttempted: boolean;
  openAIConfirmationStatus: string;
  analysis: AnalysisResult | null;
  rawResponse: unknown | null;
  regime: RegimeDetection | null;
  ensembleVerdict: EnsembleVerdict | null;
  conviction: ConvictionLevel | null;
  methodBreakdown: MethodBreakdownEntry[] | null;
  timeframeAlignment: number | null;
  timeframeBreakdown: TimeframeBreakdownEntry[] | null;
  confidenceCalibrated: number | null;
  riskAdjusted: RiskAdjustedMetrics | null;
  orchestratorVersion: string | null;
  dataQualityIssue: DataQualityIssue | null;
  resolved: boolean;
  outcome: "win" | "loss" | "flat" | null;
  realizedReturnPct: number | null;
  maxAdverseExcursionPct: number | null;
  maxFavorableExcursionPct: number | null;
  resolvedAt: string | null;
  userComment: string | null;
};

export type UserAnalysisFeedback = {
  id: number;
  createdAt: string;
  analysisRunId: number;
  action: "took_trade" | "skipped";
  userOutcome: "win" | "loss" | "flat" | "open" | null;
  realizedReturnPct: number | null;
  notes: string | null;
};

export type UserAnalysisComment = {
  analysisRunId: number;
  userComment: string | null;
};

export type HistoricalVerdictRunEvidence = {
  id: number;
  createdAt: string;
  finalVerdict: string;
  confidenceScore: number;
  convictionScore: number;
  ensembleVerdict: EnsembleVerdict | null;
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
  verdict: EnsembleVerdict;
  finalVerdict: FinalVerdict;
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

export type HistoricalTradeOutcome = {
  signalTimestamp: string;
  timeframe: Timeframe;
  direction: "long" | "short";
  verdict: FinalVerdict;
  entry: number;
  stop: number;
  target1: number;
  target2: number;
  realizedR: number;
  outcome: "win" | "loss" | "partial" | "open";
  barsHeld: number;
};

export type HistoricalExpectancyStudy = {
  asset: string;
  tickerOrPair: string;
  mode: AnalysisMode;
  sampleSize: number;
  tradeCount: number;
  winRate: number;
  lossRate: number;
  partialRate: number;
  openRate: number;
  averageRealizedR: number;
  expectancyR: number;
  profitFactor: number;
  maxDrawdownR: number;
  skippedSignals: number;
  notes: string[];
  trades: HistoricalTradeOutcome[];
};
