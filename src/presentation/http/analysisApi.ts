import { analyzePairUseCase } from "../../application/analysis/analyzePairUseCase";
import type { AnalyzeRequestInput } from "../../application/analysis/contracts";
import { coordinatorReviewGateway } from "../../infrastructure/ai/coordinatorReviewGateway";
import { liveMarketDataGateway } from "../../infrastructure/market-data/liveMarketDataGateway";
import { sequelizeAnalysisHistoryRepository } from "../../infrastructure/persistence/sequelizeAnalysisHistoryRepository";
import { sequelizeDataQualityIssueRepository } from "../../infrastructure/persistence/sequelizeDataQualityIssueRepository";

export function getHealthPayload(): { ok: true } {
  return { ok: true };
}

export function getStatusPayload(): { ok: true } {
  return getHealthPayload();
}

export async function analyzePair(body: AnalyzeRequestInput, context: { userId: number }) {
  return analyzePairUseCase(body, {
    marketDataGateway: liveMarketDataGateway,
    reviewGateway: coordinatorReviewGateway,
    historyRepository: sequelizeAnalysisHistoryRepository,
    dataQualityIssueRepository: sequelizeDataQualityIssueRepository
  }, context);
}
