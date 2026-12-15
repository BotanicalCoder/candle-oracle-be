import { analyzeDataQuality } from "../agents/dataQualityAgent";
import type {
  AnalysisResult,
  Candle,
  DataQualityIssue,
  DataQualityReport,
  MarketDataBundle,
  OpenAIConfirmation,
  SetupScoreBreakdown,
  Timeframe,
} from "../types/analysis";

const TIMEFRAME_MS: Record<Timeframe, number> = {
  "15m": 15 * 60 * 1000,
  "1h": 60 * 60 * 1000,
  "4h": 4 * 60 * 60 * 1000,
  "1d": 24 * 60 * 60 * 1000,
  "3d": 3 * 24 * 60 * 60 * 1000,
  "1w": 7 * 24 * 60 * 60 * 1000,
  "1M": 30 * 24 * 60 * 60 * 1000,
};

const PRICE_SPIKE_PCT: Record<Timeframe, number> = {
  "15m": 18,
  "1h": 24,
  "4h": 35,
  "1d": 45,
  "3d": 65,
  "1w": 85,
  "1M": 120,
};

function average(values: number[]): number {
  return values.length > 0
    ? values.reduce((sum, value) => sum + value, 0) / values.length
    : 0;
}

function staleTimeframes(bundle: MarketDataBundle, now = Date.now()): Timeframe[] {
  return (Object.keys(TIMEFRAME_MS) as Timeframe[]).filter((timeframe) => {
    const latest = (bundle.candles[timeframe] ?? []).at(-1);
    const timestamp = latest ? Date.parse(latest.timestamp) : Number.NaN;

    return !Number.isFinite(timestamp) || now - timestamp > TIMEFRAME_MS[timeframe] * 4;
  });
}

function countInvalidCandles(candles: Candle[]): number {
  return candles.filter((candle) => {
    const values = [candle.open, candle.high, candle.low, candle.close, candle.volume];
    const finite = values.every((value) => Number.isFinite(value));

    return (
      !finite ||
      candle.open <= 0 ||
      candle.high <= 0 ||
      candle.low <= 0 ||
      candle.close <= 0 ||
      candle.volume < 0 ||
      candle.high < Math.max(candle.open, candle.close) ||
      candle.low > Math.min(candle.open, candle.close)
    );
  }).length;
}

function countPriceSpikes(candles: Candle[], timeframe: Timeframe): number {
  let count = 0;

  for (let index = 1; index < candles.length; index += 1) {
    const previous = candles[index - 1];
    const current = candles[index];
    if (!previous || !current || previous.close <= 0) {
      continue;
    }

    const movePct = Math.abs(((current.close - previous.close) / previous.close) * 100);
    if (movePct >= PRICE_SPIKE_PCT[timeframe]) {
      count += 1;
    }
  }

  return count;
}

function countVolumeSpikes(candles: Candle[]): number {
  const volumes = candles.map((candle) => candle.volume).filter((volume) => volume > 0);
  const baseline = average(volumes.slice(-30, -1));
  if (baseline <= 0) {
    return 0;
  }

  return volumes.slice(-30).filter((volume) => volume / baseline >= 12).length;
}

function buildIssue(
  bundle: MarketDataBundle,
  report: DataQualityReport,
): DataQualityIssue | null {
  const stale = staleTimeframes(bundle);
  const invalidCandles = (Object.keys(TIMEFRAME_MS) as Timeframe[]).reduce(
    (sum, timeframe) => sum + countInvalidCandles(bundle.candles[timeframe] ?? []),
    0,
  );
  const priceSpikeCount = (Object.keys(TIMEFRAME_MS) as Timeframe[]).reduce(
    (sum, timeframe) => sum + countPriceSpikes(bundle.candles[timeframe] ?? [], timeframe),
    0,
  );
  const volumeSpikeCount = (Object.keys(TIMEFRAME_MS) as Timeframe[]).reduce(
    (sum, timeframe) => sum + countVolumeSpikes(bundle.candles[timeframe] ?? []),
    0,
  );
  const reasons = [
    report.status === "poor" ? "Data quality report is poor." : "",
    stale.length > 0 ? `Stale candles detected on: ${stale.join(", ")}.` : "",
    report.missingCandles > 0 ? `${report.missingCandles} missing candles detected.` : "",
    report.duplicateCandles > 0 ? `${report.duplicateCandles} duplicate or non-sequential candles detected.` : "",
    report.abnormalGaps > 0 ? `${report.abnormalGaps} abnormal candle gaps detected.` : "",
    invalidCandles > 0 ? `${invalidCandles} invalid OHLCV candles detected.` : "",
    priceSpikeCount > 0 ? `${priceSpikeCount} out-of-range price spikes detected.` : "",
    volumeSpikeCount > 0 ? `${volumeSpikeCount} out-of-range volume spikes detected.` : "",
    bundle.dataCompleteness < 70 ? `Data completeness is ${bundle.dataCompleteness}%.` : "",
  ].filter(Boolean);

  const severe =
    report.status === "poor" ||
    stale.length > 0 ||
    invalidCandles > 0 ||
    priceSpikeCount > 0 ||
    report.missingCandles >= 10 ||
    bundle.dataCompleteness < 55;

  const degraded =
    severe ||
    report.status === "degraded" ||
    report.missingCandles > 0 ||
    report.duplicateCandles > 0 ||
    report.abnormalGaps > 0 ||
    volumeSpikeCount > 0 ||
    bundle.dataCompleteness < 85;

  if (!degraded) {
    return null;
  }

  return {
    flagged: true,
    severity: severe ? "poor" : "degraded",
    reasons,
    metrics: {
      staleTimeframes: stale,
      missingCandles: report.missingCandles,
      duplicateCandles: report.duplicateCandles,
      abnormalGaps: report.abnormalGaps,
      invalidCandles,
      priceSpikeCount,
      volumeSpikeCount,
      dataCompleteness: bundle.dataCompleteness,
    },
  };
}

export function evaluateDataQualityGate(bundle: MarketDataBundle): {
  report: DataQualityReport;
  issue: DataQualityIssue | null;
} {
  const report = analyzeDataQuality(bundle);

  return {
    report,
    issue: buildIssue(bundle, report),
  };
}

function defaultOpenAIConfirmation(): OpenAIConfirmation {
  return {
    provider: "local",
    model: null,
    status: "not_run",
    agreesWithVerdict: null,
    agreesWithTradeSetups: null,
    agreementScore: null,
    summary: "Directional review skipped because market data quality failed validation.",
    cautions: ["Bad or stale market data must not produce a confident advisory verdict."],
  };
}

function emptyScoreBreakdown(): SetupScoreBreakdown {
  return {
    marketStructure: 0,
    momentumAlignment: 0,
    volumeConfirmation: 0,
    multiTimeframeAlignment: 0,
    volatilityExecutionQuality: 0,
    riskRewardQuality: 0,
    totalScore: 0,
    dominantDirection: "neutral",
  };
}

export function buildDataQualityIssueAnalysis(input: {
  bundle: MarketDataBundle;
  report: DataQualityReport;
  issue: DataQualityIssue;
}): AnalysisResult {
  const { bundle, report, issue } = input;

  return {
    asset: bundle.resolvedAsset,
    tickerOrPair: bundle.tickerOrPair,
    summary: `Data quality issue detected for ${bundle.tickerOrPair}; directional analysis was skipped.`,
    marketRegime: "unclear",
    higherTimeframeView: "Directional view unavailable because source candles failed validation.",
    midTimeframeView: "Directional view unavailable because source candles failed validation.",
    lowerTimeframeView: "Directional view unavailable because source candles failed validation.",
    structureAnalysis: "Market structure analysis skipped due to data quality failure.",
    momentumAnalysis: "Momentum analysis skipped due to data quality failure.",
    volumeAnalysis: "Volume analysis skipped due to data quality failure.",
    movingAverageAnalysis: "Moving-average analysis skipped due to data quality failure.",
    volatilityAnalysis: "Volatility analysis skipped due to data quality failure.",
    keyLevels: {
      supports: [],
      resistances: [],
      invalidationLevels: [],
    },
    liquidityExecutionNotes: "Execution guidance withheld until market data passes validation.",
    dataQuality: report,
    marketStructure: {
      trend: "transitional",
      structure: "transition",
      emaAlignment: "mixed",
      trendStrength: 0,
      exhaustionRisk: "high",
    },
    levelAnalysis: {
      supportZones: [],
      resistanceZones: [],
      liquidityZones: [],
      nearestKeyLevel: null,
    },
    indicatorSignals: {
      momentum: "neutral",
      volatility: "stable",
      rsi: null,
      macdSignal: "flat",
      atr: null,
      vwap: null,
      divergence: "none",
      indicatorScore: 0,
    },
    patternSignals: [],
    volumeValidation: {
      volumeSignal: "weak",
      relativeVolume: 0,
      breakoutQuality: "weak",
      fakeoutRisk: "high",
      obvConfirmation: "neutral",
      score: 0,
    },
    regimeContext: {
      marketRegime: "unclear",
      preferredStrategy: "none",
      avoid: ["directional entries"],
      summary: "Regime classification withheld until data quality recovers.",
    },
    confluence: {
      trendScore: 0,
      levelScore: 0,
      momentumScore: 0,
      volumeScore: 0,
      patternScore: 0,
      riskPenalty: 100,
      totalScore: 0,
      bias: "neutral",
      shouldTrade: false,
      summary: "Confluence analysis skipped because source data failed validation.",
    },
    tradeSetups: [],
    tradeExecutionGuides: [
      {
        market: "margin",
        stance: "stand_aside",
        setupBias: "neutral",
        marketCondition: "Data quality is too poor to support borrowed exposure.",
        whenToEnter: "Do not enter until fresh candles and levels validate cleanly.",
        howToEnter: "Leave margin disabled and wait for a fresh analysis run with complete data.",
        orderPlan: [
          "No entry order.",
          "No borrowed exposure.",
          "Create an alert and rerun analysis when data quality recovers.",
        ],
        stopLossPlan: "No stop is relevant because no trade should be active.",
        takeProfitPlan: "No take-profit is relevant because no trade should be active.",
        howToExit: "Stay flat until the market data source recovers.",
        beginnerChecklist: [
          "Do not trade when the data feed is unreliable.",
          "Wait for a clean rerun before considering leverage.",
          "Protect capital over activity.",
        ],
        leverageNote: "Do not use margin while the data feed is failing.",
        caution: "This is an educational no-trade fallback, not a live setup.",
      },
      {
        market: "futures",
        stance: "stand_aside",
        setupBias: "neutral",
        marketCondition: "Data quality is too poor to support a futures position.",
        whenToEnter: "Do not enter until fresh candles and levels validate cleanly.",
        howToEnter: "Keep the futures account flat and rerun analysis after data quality improves.",
        orderPlan: [
          "No entry order.",
          "No stop or take-profit because no position should exist.",
          "Rerun analysis once reliable data returns.",
        ],
        stopLossPlan: "No stop is relevant because no trade should be active.",
        takeProfitPlan: "No take-profit is relevant because no trade should be active.",
        howToExit: "Stay flat until the market data source recovers.",
        beginnerChecklist: [
          "Do not trade futures on incomplete or stale data.",
          "Wait for reliable candles before using leverage.",
          "Avoid forcing a position just because volatility exists.",
        ],
        leverageNote: "Do not use futures leverage while the data feed is failing.",
        caution: "This is an educational no-trade fallback, not a live setup.",
      },
    ],
    tradeSuitability: {
      scalp: { suitable: false, rationale: "Data quality failed validation." },
      swing: { suitable: false, rationale: "Data quality failed validation." },
      position: { suitable: false, rationale: "Data quality failed validation." },
    },
    riskPlan: {
      riskPerTrade: "0%",
      positionSize: null,
      maxLoss: null,
      riskWarning: "abnormal_volatility",
      notes: issue.reasons,
    },
    bestTimeframeRecommendation: "no trade",
    confidenceScore: 0,
    convictionScore: 0,
    finalVerdict: "no trade",
    traderNote: "Stand aside until fresh, complete, and internally consistent market data is available.",
    disclaimer:
      "This output is a technical analysis aid, not guaranteed financial advice or profit. Markets can invalidate quickly, and execution risk matters.",
    sourceNotes: bundle.sourceNotes,
    openAIConfirmation: defaultOpenAIConfirmation(),
    scoreBreakdown: emptyScoreBreakdown(),
    data_quality_issue: issue,
  };
}
