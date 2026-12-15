import type { AnalysisMode, AnalysisResult, AnalysisRuntimeOptions, AnalysisSizingContext, AnalysisWithTrace, MarketDataBundle } from "../../types/analysis";
import { validateAnalysis } from "../../utils/validators";
import type { AnalysisReviewGateway, DataQualityIssueRepository, MarketDataGateway } from "./contracts";
import { DEFAULT_ANALYSIS_MODE, DEFAULT_HISTORICAL_RANGE } from "./normalizeAnalyzeRequest";
import { compileDeterministicAnalysis } from "../../domain/analysis/compileDeterministicAnalysis";
import { featureFlags } from "../../config";
import { buildDataQualityIssueAnalysis, evaluateDataQualityGate } from "../../services/dataQualityGate";
import { logger } from "../../utils/logger";

export async function analyzeBundleDetailed(
  bundle: MarketDataBundle,
  reviewGateway: AnalysisReviewGateway,
  mode: AnalysisMode = DEFAULT_ANALYSIS_MODE,
  sizingContext: AnalysisSizingContext = {},
  runtimeOptions: AnalysisRuntimeOptions = {},
  dataQualityIssueRepository?: DataQualityIssueRepository,
  userId?: number,
): Promise<AnalysisWithTrace> {
  if (featureFlags.isDataQualityEnabled()) {
    const quality = evaluateDataQualityGate(bundle);

    if (quality.issue?.severity === "poor") {
      if (dataQualityIssueRepository) {
        void dataQualityIssueRepository.log({
          ...(typeof userId === 'number' ? { userId } : {}),
          pair: bundle.tickerOrPair,
          marketType: bundle.marketType,
          issue: quality.issue,
        }).catch((error) => {
          const message = error instanceof Error && error.message.trim()
            ? error.message.trim()
            : "Unknown data-quality persistence error.";
          logger.error(`Data quality issue persistence skipped for ${bundle.tickerOrPair}: ${message}`);
        });
      }

      return {
        analysis: validateAnalysis(
          buildDataQualityIssueAnalysis({
            bundle,
            report: quality.report,
            issue: quality.issue,
          }),
        ),
        trace: {
          rawOpenAIResponse: null,
          openAIModel: null,
          openAIReviewAttempted: false,
        },
      };
    }
  }

  const deterministic = compileDeterministicAnalysis(bundle, sizingContext, runtimeOptions.verdictConfig);
  const result = await reviewGateway.review(
    bundle,
    mode,
    deterministic.scoreBreakdown,
    deterministic.baseResult,
    sizingContext,
    runtimeOptions
  );

  return {
    analysis: validateAnalysis(result.analysis),
    trace: result.trace
  };
}

export async function analyzeBundle(
  bundle: MarketDataBundle,
  reviewGateway: AnalysisReviewGateway,
  mode: AnalysisMode = DEFAULT_ANALYSIS_MODE,
  sizingContext: AnalysisSizingContext = {},
  runtimeOptions: AnalysisRuntimeOptions = {},
  dataQualityIssueRepository?: DataQualityIssueRepository,
  userId?: number,
): Promise<AnalysisResult> {
  const result = await analyzeBundleDetailed(bundle, reviewGateway, mode, sizingContext, runtimeOptions, dataQualityIssueRepository, userId);
  return result.analysis;
}

export async function analyzeAssetDetailed(
  assetInput: string,
  marketDataGateway: MarketDataGateway,
  reviewGateway: AnalysisReviewGateway,
  mode: AnalysisMode = DEFAULT_ANALYSIS_MODE,
  sizingContext: AnalysisSizingContext = {},
  runtimeOptions: AnalysisRuntimeOptions = {},
  dataQualityIssueRepository?: DataQualityIssueRepository,
  userId?: number,
): Promise<AnalysisWithTrace> {
  const bundle = await marketDataGateway.fetchMarketDataBundle(
    assetInput,
    runtimeOptions.enableNewsContext ?? true,
    {
      historyRange: runtimeOptions.historyRange ?? DEFAULT_HISTORICAL_RANGE,
      startDate: runtimeOptions.startDate ?? null,
      endDate: runtimeOptions.endDate ?? null
    },
    runtimeOptions.marketType
  );

  return analyzeBundleDetailed(bundle, reviewGateway, mode, sizingContext, runtimeOptions, dataQualityIssueRepository, userId);
}

export async function analyzeAsset(
  assetInput: string,
  marketDataGateway: MarketDataGateway,
  reviewGateway: AnalysisReviewGateway,
  mode: AnalysisMode = DEFAULT_ANALYSIS_MODE,
  sizingContext: AnalysisSizingContext = {},
  runtimeOptions: AnalysisRuntimeOptions = {},
  dataQualityIssueRepository?: DataQualityIssueRepository,
  userId?: number,
): Promise<AnalysisResult> {
  const result = await analyzeAssetDetailed(assetInput, marketDataGateway, reviewGateway, mode, sizingContext, runtimeOptions, dataQualityIssueRepository, userId);
  return result.analysis;
}
