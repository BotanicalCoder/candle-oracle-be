import { config, featureFlags } from "../../config";
import { detectRegime } from "../../domain/analysis/regime_detector";
import {
  runEnsembleMethods,
  runTimeframeConfluence,
} from "../../domain/analysis/orchestrator";
import { getAdaptiveMethodWeightMultipliers } from "../../services/adaptiveMethodWeights";
import { getCalibratedConfidence, getRiskAdjustedMetrics } from "../../services/calibrationTracking";
import type {
  AnalysisResult,
  ConvictionLevel,
  MarketDataBundle,
  Timeframe,
  TimeframeBreakdownEntry,
} from "../../types/analysis";

function explain(input: {
  methodsAgreeing: number;
  methodCount: number;
  conviction: ConvictionLevel | undefined;
  regime: string | undefined;
  calibratedConfidence: number | null;
  calibrationSampleSize: number;
  timeframeAlignment: number | undefined;
}): string {
  const parts = [
    `${input.methodsAgreeing} of ${input.methodCount} methods agree.`,
  ];

  if (input.regime) {
    parts.push(`Detected regime is ${input.regime}.`);
  }

  if (typeof input.timeframeAlignment === "number") {
    parts.push(`Timeframe alignment is ${Math.round(input.timeframeAlignment * 100)}%.`);
  }

  if (input.calibratedConfidence != null) {
    parts.push(
      `Historically similar ${input.conviction ?? "unbucketed"} calls resolved correctly ${Math.round(input.calibratedConfidence * 100)}% of the time (n=${input.calibrationSampleSize}).`,
    );
  } else {
    parts.push("No sufficient resolved calibration sample is available yet.");
  }

  return parts.join(" ");
}

export async function enhanceAnalysisResult(input: {
  bundle: MarketDataBundle;
  analysis: AnalysisResult;
  timeframes: Timeframe[];
  timeframeAlignmentThreshold: number;
}): Promise<AnalysisResult> {
  let analysis = input.analysis;
  if (analysis.data_quality_issue) {
    return {
      ...analysis,
      orchestrator_version: config.orchestratorVersion,
    };
  }

  const regime = featureFlags.isRegimeDetectionEnabled()
    ? detectRegime(input.bundle, input.timeframes[0] ?? "1h")
    : null;

  if (regime) {
    analysis = {
      ...analysis,
      regime,
    };
  }

  if (!featureFlags.isEnsembleEnabled()) {
    return {
      ...analysis,
      orchestrator_version: config.orchestratorVersion,
    };
  }

  const adaptiveWeightMultipliers = await getAdaptiveMethodWeightMultipliers();
  const ensemble = await runEnsembleMethods({
    bundle: input.bundle,
    analysis,
    regime,
    timeframe: input.timeframes[0] ?? "1h",
    adaptiveWeightMultipliers,
  });
  let conviction = ensemble.conviction;
  let timeframeAlignment: number | undefined;
  let timeframeBreakdown: TimeframeBreakdownEntry[] | undefined;

  if (
    featureFlags.isMultiTimeframeEnabled() &&
    input.timeframes.length > 1
  ) {
    const confluence = await runTimeframeConfluence({
      bundle: input.bundle,
      analysis,
      regime,
      timeframes: input.timeframes,
      baseConviction: ensemble.conviction,
      alignmentThreshold: input.timeframeAlignmentThreshold,
      adaptiveWeightMultipliers,
    });

    if (confluence) {
      conviction = confluence.conviction;
      timeframeAlignment = confluence.timeframe_alignment;
      timeframeBreakdown = confluence.timeframe_breakdown;
    }
  }

  const calibrated = featureFlags.isCalibratedConfidenceEnabled()
    ? await getCalibratedConfidence({
        ...(regime ? { regime: regime.regime } : {}),
        conviction,
        fallbackConfidenceScore: analysis.confidenceScore,
      })
    : { confidence: null, sampleSize: 0 };
  const riskAdjusted = await getRiskAdjustedMetrics({
    ...(regime ? { regime: regime.regime } : {}),
    conviction,
  });
  const agreeingMethods = ensemble.method_breakdown.filter(
    (method) => method.verdict === ensemble.ensemble_verdict,
  ).length;

  return {
    ...analysis,
    ensemble_verdict: ensemble.ensemble_verdict,
    conviction,
    method_breakdown: ensemble.method_breakdown,
    ...(typeof timeframeAlignment === "number"
      ? { timeframe_alignment: timeframeAlignment }
      : {}),
    ...(timeframeBreakdown ? { timeframe_breakdown: timeframeBreakdown } : {}),
    confidence_calibrated: calibrated.confidence,
    risk_adjusted: riskAdjusted,
    explanation: explain({
      methodsAgreeing: agreeingMethods,
      methodCount: ensemble.method_breakdown.length,
      conviction,
      regime: regime?.regime,
      calibratedConfidence: calibrated.confidence,
      calibrationSampleSize: calibrated.sampleSize,
      timeframeAlignment,
    }),
    orchestrator_version: config.orchestratorVersion,
  };
}
