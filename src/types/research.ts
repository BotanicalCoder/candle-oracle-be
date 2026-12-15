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

export type CoinResearchReport = {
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

export type PreReleaseCoinWatchlistReport = {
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

export type DeepResearchReport = {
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
  report: DeepResearchReport;
};
