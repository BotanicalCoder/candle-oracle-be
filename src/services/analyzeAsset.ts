/**
 * File Overview: src/services/analyzeAsset.ts
 * What: Legacy compatibility layer for the analysis workflow.
 * Why: Preserves existing imports while the analysis stack is organized into onion layers.
 * How: Delegates market-data access to infrastructure adapters and orchestration to application services.
 */

import { config } from "../config";
import { analyzeAsset as runAnalyzeAsset, analyzeAssetDetailed as runAnalyzeAssetDetailed, analyzeBundle as runAnalyzeBundle, analyzeBundleDetailed as runAnalyzeBundleDetailed } from "../application/analysis/runAnalysisPipeline";
import { coordinatorReviewGateway } from "../infrastructure/ai/coordinatorReviewGateway";
import { liveMarketDataGateway } from "../infrastructure/market-data/liveMarketDataGateway";
import { sequelizeDataQualityIssueRepository } from "../infrastructure/persistence/sequelizeDataQualityIssueRepository";
import type {
  AnalysisMode,
  AnalysisResult,
  AnalysisRuntimeOptions,
  AnalysisSizingContext,
  AnalysisWithTrace,
  MarketDataBundle
} from "../types/analysis";
import { DEFAULT_ANALYSIS_MODE } from "../application/analysis/normalizeAnalyzeRequest";

function withRuntimeDefaults(runtimeOptions: AnalysisRuntimeOptions): AnalysisRuntimeOptions {
  return {
    ...runtimeOptions,
    enableNewsContext: runtimeOptions.enableNewsContext ?? config.enableNewsContext
  };
}

export async function analyzeAsset(
  assetInput: string,
  mode: AnalysisMode = DEFAULT_ANALYSIS_MODE,
  sizingContext: AnalysisSizingContext = {},
  runtimeOptions: AnalysisRuntimeOptions = {}
): Promise<AnalysisResult> {
  return runAnalyzeAsset(
    assetInput,
    liveMarketDataGateway,
    coordinatorReviewGateway,
    mode,
    sizingContext,
    withRuntimeDefaults(runtimeOptions),
    sequelizeDataQualityIssueRepository
  );
}

export async function analyzeAssetDetailed(
  assetInput: string,
  mode: AnalysisMode = DEFAULT_ANALYSIS_MODE,
  sizingContext: AnalysisSizingContext = {},
  runtimeOptions: AnalysisRuntimeOptions = {}
): Promise<AnalysisWithTrace> {
  return runAnalyzeAssetDetailed(
    assetInput,
    liveMarketDataGateway,
    coordinatorReviewGateway,
    mode,
    sizingContext,
    withRuntimeDefaults(runtimeOptions),
    sequelizeDataQualityIssueRepository
  );
}

export async function analyzeBundle(
  bundle: MarketDataBundle,
  mode: AnalysisMode = DEFAULT_ANALYSIS_MODE,
  sizingContext: AnalysisSizingContext = {},
  runtimeOptions: AnalysisRuntimeOptions = {}
): Promise<AnalysisResult> {
  return runAnalyzeBundle(
    bundle,
    coordinatorReviewGateway,
    mode,
    sizingContext,
    withRuntimeDefaults(runtimeOptions),
    sequelizeDataQualityIssueRepository
  );
}

export async function analyzeBundleDetailed(
  bundle: MarketDataBundle,
  mode: AnalysisMode = DEFAULT_ANALYSIS_MODE,
  sizingContext: AnalysisSizingContext = {},
  runtimeOptions: AnalysisRuntimeOptions = {}
): Promise<AnalysisWithTrace> {
  return runAnalyzeBundleDetailed(
    bundle,
    coordinatorReviewGateway,
    mode,
    sizingContext,
    withRuntimeDefaults(runtimeOptions),
    sequelizeDataQualityIssueRepository
  );
}
