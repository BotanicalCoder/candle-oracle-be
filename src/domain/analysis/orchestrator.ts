import type {
  AnalysisResult,
  ConvictionLevel,
  DetectedRegime,
  EnsembleVerdict,
  MarketDataBundle,
  MethodBreakdownEntry,
  MethodName,
  RegimeDetection,
  Timeframe,
  TimeframeBreakdownEntry,
} from "../../types/analysis";
import { featureFlags } from "../../config";
import type { AnalysisMethod } from "./methods/common";
import { meanReversionMethod } from "./methods/mean_reversion";
import { momentumMethod } from "./methods/momentum";
import { sentimentNewsMethod } from "./methods/sentiment_news";
import { trendFollowingMethod } from "./methods/trend_following";
import { volumeOrderflowMethod } from "./methods/volume_orderflow";

export type AdaptiveWeightMultipliers = Partial<Record<DetectedRegime, Partial<Record<MethodName, number>>>>;

export type EnsembleResult = {
  ensemble_verdict: EnsembleVerdict;
  conviction: ConvictionLevel;
  method_breakdown: MethodBreakdownEntry[];
  agreement: number;
};

export type TimeframeConfluenceResult = {
  timeframe_alignment: number;
  timeframe_breakdown: TimeframeBreakdownEntry[];
  conviction: ConvictionLevel;
};

const CORE_METHODS: AnalysisMethod[] = [
  trendFollowingMethod,
  meanReversionMethod,
  momentumMethod,
  volumeOrderflowMethod,
];

function methods(): AnalysisMethod[] {
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  return featureFlags.isAlternativeDataMethodsEnabled()
    ? [...CORE_METHODS, sentimentNewsMethod]
    : CORE_METHODS;
}

// ( derive this decision flag and why to reuse the same rule consistently in later branches )
const BASE_WEIGHTS: Record<DetectedRegime, Record<MethodName, number>> = {
  trending_up: {
    trend_following: 1.4,
    mean_reversion: 0.7,
    momentum: 1.25,
    volume_orderflow: 1,
    sentiment_news: 0.8,
  },
  trending_down: {
    trend_following: 1.4,
    mean_reversion: 0.7,
    momentum: 1.25,
    volume_orderflow: 1,
    sentiment_news: 0.9,
  },
  ranging: {
    trend_following: 0.75,
    mean_reversion: 1.45,
    momentum: 0.8,
    volume_orderflow: 1,
    sentiment_news: 0.8,
  },
  high_volatility: {
    trend_following: 0.9,
    mean_reversion: 0.85,
    momentum: 1,
    volume_orderflow: 1.2,
    sentiment_news: 1.15,
  },
  low_volatility: {
    trend_following: 0.8,
    mean_reversion: 1.2,
    momentum: 0.85,
    volume_orderflow: 0.9,
    sentiment_news: 0.75,
  },
};

function defaultWeights(regime: RegimeDetection | null): Record<MethodName, number> {
  return BASE_WEIGHTS[regime?.regime ?? "ranging"];
}

function weightedScores(methodBreakdown: MethodBreakdownEntry[]): Record<EnsembleVerdict, number> {
  // ( derive this decision flag and why to reuse the same rule consistently in later branches )
  return methodBreakdown.reduce<Record<EnsembleVerdict, number>>(
    (scores, method) => {
      scores[method.verdict] += method.confidence * method.weight;
      return scores;
    },
    { buy: 0, sell: 0, hold: 0 },
  );
}

function dominantVerdict(scores: Record<EnsembleVerdict, number>): EnsembleVerdict {
  // ( derive this decision flag and why to reuse the same rule consistently in later branches )
  return (Object.entries(scores) as Array<[EnsembleVerdict, number]>).sort(
    (left, right) => right[1] - left[1],
  )[0]?.[0] ?? "hold";
}

function computeConviction(
  methodBreakdown: MethodBreakdownEntry[],
  verdict: EnsembleVerdict,
): { conviction: ConvictionLevel; agreement: number } {
  const totalWeight = methodBreakdown.reduce((sum, method) => sum + method.weight, 0);
  const agreeingWeight = methodBreakdown
    .filter((method) => method.verdict === verdict)
    .reduce((sum, method) => sum + method.weight, 0);
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const agreement = totalWeight > 0 ? agreeingWeight / totalWeight : 0;
  const agreeingConfidence = methodBreakdown
    .filter((method) => method.verdict === verdict)
    .map((method) => method.confidence);
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const averageConfidence =
    agreeingConfidence.length > 0
      ? agreeingConfidence.reduce((sum, value) => sum + value, 0) / agreeingConfidence.length
      : 0;

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (agreement >= 0.72 && averageConfidence >= 0.68 && verdict !== "hold") {
    return { conviction: "high", agreement: Number(agreement.toFixed(4)) };
  }

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (agreement >= 0.5 && averageConfidence >= 0.5) {
    return { conviction: "medium", agreement: Number(agreement.toFixed(4)) };
  }

  return { conviction: "low", agreement: Number(agreement.toFixed(4)) };
}

export async function runEnsembleMethods(input: {
  bundle: MarketDataBundle;
  analysis: AnalysisResult;
  regime: RegimeDetection | null;
  timeframe?: Timeframe;
  adaptiveWeightMultipliers?: AdaptiveWeightMultipliers;
}): Promise<EnsembleResult> {
  const timeframe = input.timeframe ?? "1h";
  const weights = defaultWeights(input.regime);
  const adaptive = input.regime
    ? input.adaptiveWeightMultipliers?.[input.regime.regime] ?? {}
    : {};
  const methodVotes = await Promise.all(
    methods().map((method) =>
      Promise.resolve(
        method.evaluate({
          bundle: input.bundle,
          analysis: input.analysis,
          regime: input.regime,
          timeframe,
        }),
      ),
    ),
  );
  const method_breakdown = methodVotes.map((vote) => ({
    ...vote,
    weight: Number((weights[vote.method] * (adaptive[vote.method] ?? 1)).toFixed(4)),
  }));
  const scores = weightedScores(method_breakdown);
  const ensemble_verdict = dominantVerdict(scores);
  const conviction = computeConviction(method_breakdown, ensemble_verdict);

  return {
    ensemble_verdict,
    conviction: conviction.conviction,
    method_breakdown,
    agreement: conviction.agreement,
  };
}

function capHighConviction(
  conviction: ConvictionLevel,
  alignment: number,
  threshold: number,
): ConvictionLevel {
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (conviction === "high" && alignment < threshold) {
    return "medium";
  }

  return conviction;
}

export async function runTimeframeConfluence(input: {
  bundle: MarketDataBundle;
  analysis: AnalysisResult;
  regime: RegimeDetection | null;
  timeframes: Timeframe[];
  baseConviction: ConvictionLevel;
  alignmentThreshold: number;
  adaptiveWeightMultipliers?: AdaptiveWeightMultipliers;
}): Promise<TimeframeConfluenceResult | null> {
  const uniqueTimeframes = [...new Set(input.timeframes)];
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (uniqueTimeframes.length <= 1) {
    return null;
  }

  const timeframe_breakdown = await Promise.all(
    uniqueTimeframes.map(async (timeframe) => {
      const ensemble = await runEnsembleMethods({
        bundle: input.bundle,
        analysis: input.analysis,
        regime: input.regime,
        timeframe,
        ...(input.adaptiveWeightMultipliers
          ? { adaptiveWeightMultipliers: input.adaptiveWeightMultipliers }
          : {}),
      });

      return {
        timeframe,
        ensemble_verdict: ensemble.ensemble_verdict,
        conviction: ensemble.conviction,
        method_breakdown: ensemble.method_breakdown,
      };
    }),
  );
  // ( derive this decision flag and why to reuse the same rule consistently in later branches )
  const verdictCounts = timeframe_breakdown.reduce<Record<EnsembleVerdict, number>>(
    (counts, entry) => {
      counts[entry.ensemble_verdict] += 1;
      return counts;
    },
    { buy: 0, sell: 0, hold: 0 },
  );
  const dominant = dominantVerdict(verdictCounts);
  const timeframe_alignment = Number(
    (verdictCounts[dominant] / timeframe_breakdown.length).toFixed(4),
  );

  return {
    timeframe_alignment,
    timeframe_breakdown,
    conviction: capHighConviction(
      input.baseConviction,
      timeframe_alignment,
      input.alignmentThreshold,
    ),
  };
}
