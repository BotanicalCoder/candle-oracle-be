import {
  Model,
  type CreationOptional,
  type InferAttributes,
  type InferCreationAttributes,
} from "sequelize";

import type {
  AnalysisFilterSnapshot,
  AnalysisMode,
  AnalysisResult,
  AssetMarket,
  ConvictionLevel,
  DataQualityIssue,
  EnsembleVerdict,
  MethodBreakdownEntry,
  RegimeDetection,
  RiskAdjustedMetrics,
  RiskAppetite,
  TimeframeBreakdownEntry,
  VerdictConfig,
} from "../../types/analysis";

export class AnalysisRunModel extends Model<
  InferAttributes<AnalysisRunModel>,
  InferCreationAttributes<AnalysisRunModel>
> {
  declare id: CreationOptional<number>;
  declare createdAt: CreationOptional<Date>;
  declare userId: number | null;
  declare pair: string;
  declare marketType: AssetMarket;
  declare mode: AnalysisMode;
  declare notionalUsd: number | null;
  declare riskPct: number;
  declare maxDailyLossUsd: number | null;
  declare riskAppetite: RiskAppetite;
  declare enableNewsContext: boolean;
  declare analysisFilterData: AnalysisFilterSnapshot;
  declare verdictConfigData: VerdictConfig | null;
  declare finalVerdict: string;
  declare confidenceScore: number;
  declare convictionScore: number;
  declare openAIModel: string | null;
  declare openAIReviewAttempted: boolean;
  declare openAIConfirmationStatus: string;
  declare analysisData: AnalysisResult | null;
  declare rawResponseData: unknown | null;
  declare regimeData: RegimeDetection | null;
  declare ensembleVerdict: EnsembleVerdict | null;
  declare convictionLevel: ConvictionLevel | null;
  declare methodBreakdownData: MethodBreakdownEntry[] | null;
  declare timeframeAlignment: number | null;
  declare timeframeBreakdownData: TimeframeBreakdownEntry[] | null;
  declare confidenceCalibrated: number | null;
  declare riskAdjustedData: RiskAdjustedMetrics | null;
  declare orchestratorVersion: string | null;
  declare dataQualityIssueData: DataQualityIssue | null;
  declare resolved: boolean;
  declare outcome: string | null;
  declare realizedReturnPct: number | null;
  declare maxAdverseExcursionPct: number | null;
  declare maxFavorableExcursionPct: number | null;
  declare resolvedAt: Date | null;
  declare userComment: string | null;
}
