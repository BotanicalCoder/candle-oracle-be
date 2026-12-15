import type {
  AnalysisMode,
  AnalysisFilterSnapshot,
  AnalysisResult,
  AnalysisRuntimeOptions,
  AnalysisSizingContext,
  AnalysisTrace,
  AnalysisWithTrace,
  DataQualityIssue,
  HistoricalRange,
  MarketDataBundle,
  SetupScoreBreakdown,
  AssetMarket,
  RiskAppetite,
  VerdictConfig,
  Timeframe
} from "../../types/analysis";

export type AnalyzeRequestInput = {
  pair?: unknown;
  marketType?: unknown;
  mode?: unknown;
  notionalUsd?: unknown;
  setup?: {
    marketType?: unknown;
    mode?: unknown;
    historyRange?: unknown;
    startDate?: unknown;
    endDate?: unknown;
    notionalUsd?: unknown;
    riskPct?: unknown;
    maxDailyLossUsd?: unknown;
    riskAppetite?: unknown;
    enableNewsContext?: unknown;
    verdictConfig?: {
      strongSetupMinScore?: unknown;
      moderateSetupMinScore?: unknown;
      watchlistMinScore?: unknown;
      rangeTradeMinConfluenceScore?: unknown;
      minLiquidityScore?: unknown;
    } | null;
    timeframes?: unknown;
    timeframeAlignmentThreshold?: unknown;
  } | null;
};

export type ResolvedAnalyzeSetup = {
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
  verdictConfig?: VerdictConfig;
  timeframes: Timeframe[];
  timeframeAlignmentThreshold: number;
};

export type AnalyzePairRequest = {
  pair: string;
  setup: ResolvedAnalyzeSetup;
};

export type AnalyzePairResponse = {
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
  analysis: AnalysisResult;
};

export type PersistedAnalysisRecord = {
  userId: number;
  pair: string;
  marketType: AssetMarket;
  mode: AnalysisMode;
  notionalUsd: number | null;
  riskPct: number;
  maxDailyLossUsd: number | null;
  riskAppetite: RiskAppetite;
  enableNewsContext: boolean;
  filters: AnalysisFilterSnapshot;
  verdictConfig?: VerdictConfig;
  analysis: AnalysisResult;
  trace: AnalysisTrace;
};

export interface MarketDataGateway {
  fetchMarketDataBundle(
    assetInput: string,
    enableNewsContext: boolean,
    historyFilter: {
      historyRange: HistoricalRange;
      startDate: string | null;
      endDate: string | null;
    },
    marketType?: AssetMarket
  ): Promise<MarketDataBundle>;
}

export interface AnalysisReviewGateway {
  review(
    bundle: MarketDataBundle,
    mode: AnalysisMode,
    scoreBreakdown: SetupScoreBreakdown,
    baseResult: Omit<AnalysisResult, "summary" | "sourceNotes" | "openAIConfirmation">,
    sizingContext?: AnalysisSizingContext,
    runtimeOptions?: AnalysisRuntimeOptions
  ): Promise<AnalysisWithTrace>;
}

export interface AnalysisHistoryRepository {
  persist(record: PersistedAnalysisRecord): Promise<void>;
}

export interface DataQualityIssueRepository {
  log(input: {
    userId?: number;
    pair: string;
    marketType: AssetMarket;
    issue: DataQualityIssue;
  }): Promise<void>;
}
