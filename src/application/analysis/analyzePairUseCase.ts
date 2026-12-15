import { logger } from "../../utils/logger";
import type { AnalysisHistoryRepository, AnalyzePairResponse, AnalyzeRequestInput, DataQualityIssueRepository } from "./contracts";
import { resolveAnalyzePairRequest } from "./normalizeAnalyzeRequest";
import type { AnalysisReviewGateway, MarketDataGateway } from "./contracts";
import { analyzeBundleDetailed } from "./runAnalysisPipeline";
import { saveActionableTradeFromAnalysis } from "../../services/saveActionableTradeFromAnalysis";
import type { AnalysisFilterSnapshot } from "../../types/analysis";
import { enhanceAnalysisResult } from "./enhanceAnalysisResult";

export async function analyzePairUseCase(
  body: AnalyzeRequestInput,
  dependencies: {
    marketDataGateway: MarketDataGateway;
    reviewGateway: AnalysisReviewGateway;
    historyRepository?: AnalysisHistoryRepository;
    dataQualityIssueRepository?: DataQualityIssueRepository;
  },
  context: {
    userId: number;
  },
): Promise<AnalyzePairResponse> {
  const request = resolveAnalyzePairRequest(body);
  const { pair, setup } = request;
  const filters: AnalysisFilterSnapshot = {
    marketType: setup.marketType,
    mode: setup.mode,
    historyRange: setup.historyRange,
    startDate: setup.startDate,
    endDate: setup.endDate,
    notionalUsd: setup.notionalUsd,
    riskPct: setup.riskPct,
    maxDailyLossUsd: setup.maxDailyLossUsd,
    riskAppetite: setup.riskAppetite,
    enableNewsContext: setup.enableNewsContext,
    verdictConfig: setup.verdictConfig ?? null
  };

  const bundle = await dependencies.marketDataGateway.fetchMarketDataBundle(
    pair,
    setup.enableNewsContext,
    {
      historyRange: setup.historyRange,
      startDate: setup.startDate,
      endDate: setup.endDate
    },
    setup.marketType
  );
  const baseResult = await analyzeBundleDetailed(
    bundle,
    dependencies.reviewGateway,
    setup.mode,
    {
      ...(setup.notionalUsd == null ? {} : { notionalUsd: setup.notionalUsd }),
      riskPct: setup.riskPct,
      ...(setup.maxDailyLossUsd == null ? {} : { maxDailyLossUsd: setup.maxDailyLossUsd }),
      riskAppetite: setup.riskAppetite
    },
    {
      marketType: setup.marketType,
      enableNewsContext: setup.enableNewsContext,
      historyRange: setup.historyRange,
      ...(setup.startDate ? { startDate: setup.startDate } : {}),
      ...(setup.endDate ? { endDate: setup.endDate } : {}),
      ...(setup.verdictConfig ? { verdictConfig: setup.verdictConfig } : {}),
      timeframes: setup.timeframes,
      timeframeAlignmentThreshold: setup.timeframeAlignmentThreshold
    },
    dependencies.dataQualityIssueRepository
    ,
    context.userId
  );
  const result = {
    ...baseResult,
    analysis: await enhanceAnalysisResult({
      bundle,
      analysis: baseResult.analysis,
      timeframes: setup.timeframes,
      timeframeAlignmentThreshold: setup.timeframeAlignmentThreshold
    })
  };

  if (dependencies.historyRepository) {
    void dependencies.historyRepository.persist({
      pair,
      userId: context.userId,
      marketType: setup.marketType,
      mode: setup.mode,
      notionalUsd: setup.notionalUsd,
      riskPct: setup.riskPct,
      maxDailyLossUsd: setup.maxDailyLossUsd,
      riskAppetite: setup.riskAppetite,
      enableNewsContext: setup.enableNewsContext,
      filters,
      ...(setup.verdictConfig ? { verdictConfig: setup.verdictConfig } : {}),
      analysis: result.analysis,
      trace: result.trace
    }).catch((error) => {
      const message = error instanceof Error && error.message.trim() ? error.message.trim() : "Unknown analysis persistence error.";
      logger.error(`Analysis persistence skipped for ${pair}: ${message}`);
    });
  }

  const response: AnalyzePairResponse = {
    pair,
    marketType: setup.marketType,
    setup: {
      marketType: setup.marketType,
      mode: setup.mode,
      historyRange: setup.historyRange,
      startDate: setup.startDate,
      endDate: setup.endDate,
      notionalUsd: setup.notionalUsd,
      riskPct: setup.riskPct,
      maxDailyLossUsd: setup.maxDailyLossUsd,
      riskAppetite: setup.riskAppetite,
      enableNewsContext: setup.enableNewsContext,
      verdictConfig: setup.verdictConfig ?? null,
      timeframes: setup.timeframes,
      timeframeAlignmentThreshold: setup.timeframeAlignmentThreshold
    },
    filters,
    mode: setup.mode,
    analysisNotionalUsd: setup.notionalUsd,
    analysis: result.analysis
  };

  await saveActionableTradeFromAnalysis({
    userId: context.userId,
    pair,
    filters,
    analysis: result.analysis
  });

  return response;
}
