/**
 * File Overview: src/services/featureFlags.ts
 * Purpose: Exposes typed feature-flag checks for additive robustness phases.
 */

export type FeatureFlagConfig = {
  enableDataQualityGate: boolean;
  enableRegimeDetection: boolean;
  enableEnsembleAnalysis: boolean;
  enableMultiTimeframeConfluence: boolean;
  enableOutcomeResolver: boolean;
  enableCalibrationReport: boolean;
  enableBacktestingHarness: boolean;
  enableAdaptiveWeighting: boolean;
  enableCalibratedConfidence: boolean;
  enableRiskAdjustedMetrics: boolean;
  enableUserFeedbackLoop: boolean;
  enableAlternativeDataMethods: boolean;
  enableReliabilityBackoff: boolean;
};

export type FeatureFlagService = {
  isDataQualityEnabled(): boolean;
  isRegimeDetectionEnabled(): boolean;
  isEnsembleEnabled(): boolean;
  isMultiTimeframeEnabled(): boolean;
  isOutcomeResolverEnabled(): boolean;
  isCalibrationReportEnabled(): boolean;
  isBacktestingEnabled(): boolean;
  isAdaptiveWeightingEnabled(): boolean;
  isCalibratedConfidenceEnabled(): boolean;
  isRiskAdjustedMetricsEnabled(): boolean;
  isUserFeedbackLoopEnabled(): boolean;
  isAlternativeDataMethodsEnabled(): boolean;
  isReliabilityBackoffEnabled(): boolean;
};

export const DEFAULT_ROBUSTNESS_FLAGS: FeatureFlagConfig = {
  enableDataQualityGate: true,
  enableRegimeDetection: true,
  enableEnsembleAnalysis: true,
  enableMultiTimeframeConfluence: true,
  enableOutcomeResolver: true,
  enableCalibrationReport: true,
  enableBacktestingHarness: true,
  enableAdaptiveWeighting: true,
  enableCalibratedConfidence: true,
  enableRiskAdjustedMetrics: true,
  enableUserFeedbackLoop: true,
  enableAlternativeDataMethods: true,
  enableReliabilityBackoff: true,
};

export function createFeatureFlagService(
  config: FeatureFlagConfig,
): FeatureFlagService {
  return {
    isDataQualityEnabled: () => config.enableDataQualityGate,
    isRegimeDetectionEnabled: () => config.enableRegimeDetection,
    isEnsembleEnabled: () => config.enableEnsembleAnalysis,
    isMultiTimeframeEnabled: () => config.enableMultiTimeframeConfluence,
    isOutcomeResolverEnabled: () => config.enableOutcomeResolver,
    isCalibrationReportEnabled: () => config.enableCalibrationReport,
    isBacktestingEnabled: () => config.enableBacktestingHarness,
    isAdaptiveWeightingEnabled: () => config.enableAdaptiveWeighting,
    isCalibratedConfidenceEnabled: () => config.enableCalibratedConfidence,
    isRiskAdjustedMetricsEnabled: () => config.enableRiskAdjustedMetrics,
    isUserFeedbackLoopEnabled: () => config.enableUserFeedbackLoop,
    isAlternativeDataMethodsEnabled: () => config.enableAlternativeDataMethods,
    isReliabilityBackoffEnabled: () => config.enableReliabilityBackoff,
  };
}
