import { config } from "../config";
import { featureFlags } from "../config";
import type { MarketDataGateway } from "../application/analysis/contracts";
import {
  listCalibrationHistoryRecords,
  listPendingOutcomeRecords,
  markAnalysisOutcomeResolved,
  type CalibrationHistoryRecord,
} from "./analysisStore";
import { liveMarketDataGateway } from "../infrastructure/market-data/liveMarketDataGateway";
import type {
  ConvictionLevel,
  DetectedRegime,
  EnsembleVerdict,
  MethodName,
  RiskAdjustedMetrics,
} from "../types/analysis";

export type CalibrationBucket = {
  bucket: string;
  sampleSize: number;
  winRate: number | null;
  averageRealizedReturnPct: number | null;
  brierScore: number | null;
  riskAdjusted: RiskAdjustedMetrics;
};

export type CalibrationReport = {
  generatedAt: string;
  sampleSize: number;
  brierScore: number | null;
  overall: CalibrationBucket;
  byMethod: Record<string, CalibrationBucket>;
  byRegime: Record<string, CalibrationBucket>;
  byConviction: Record<string, CalibrationBucket>;
  confidenceBuckets: CalibrationBucket[];
};

function finalVerdictToDirection(finalVerdict: string): EnsembleVerdict {
  const normalized = finalVerdict.toLowerCase();
  if (normalized.includes("long")) {
    return "buy";
  }
  if (normalized.includes("short")) {
    return "sell";
  }
  return "hold";
}

function predictedDirection(record: {
  finalVerdict: string;
  ensembleVerdict: EnsembleVerdict | null;
}): EnsembleVerdict {
  return record.ensembleVerdict ?? finalVerdictToDirection(record.finalVerdict);
}

function outcomeFromReturn(
  verdict: EnsembleVerdict,
  realizedReturnPct: number,
): "win" | "loss" | "flat" {
  if (verdict === "hold" || Math.abs(realizedReturnPct) < 0.05) {
    return "flat";
  }

  if (verdict === "buy") {
    return realizedReturnPct > 0 ? "win" : "loss";
  }

  return realizedReturnPct < 0 ? "win" : "loss";
}

function rawReturnFromResolvedRecord(record: CalibrationHistoryRecord): number | null {
  if (record.realizedReturnPct == null) {
    return null;
  }

  const verdict = predictedDirection(record);
  if (verdict === "sell") {
    return -record.realizedReturnPct;
  }

  return record.realizedReturnPct;
}

export function outcomeForMethodVote(
  record: CalibrationHistoryRecord,
  verdict: EnsembleVerdict,
): "win" | "loss" | "flat" | null {
  const rawReturn = rawReturnFromResolvedRecord(record);
  if (rawReturn == null) {
    return null;
  }

  return outcomeFromReturn(verdict, rawReturn);
}

function outcomeScore(outcome: CalibrationHistoryRecord["outcome"]): number | null {
  if (outcome === "win") {
    return 1;
  }
  if (outcome === "loss") {
    return 0;
  }
  return null;
}

function confidenceProbability(record: CalibrationHistoryRecord): number {
  return Math.max(0, Math.min(1, record.confidenceScore / 100));
}

function round(value: number): number {
  return Number(value.toFixed(4));
}

function buildRiskAdjusted(records: CalibrationHistoryRecord[]): RiskAdjustedMetrics {
  const returns = records
    .map((record) => record.realizedReturnPct)
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value));

  if (returns.length === 0) {
    return {
      reward_risk_ratio: null,
      max_drawdown_pct: null,
      sharpe_like_ratio: null,
      average_return_pct: null,
    };
  }

  const wins = returns.filter((value) => value > 0);
  const losses = returns.filter((value) => value < 0);
  const averageWin = wins.length > 0 ? average(wins) : 0;
  const averageLoss = losses.length > 0 ? Math.abs(average(losses)) : 0;
  const mean = average(returns);
  const variance = average(returns.map((value) => (value - mean) ** 2));
  let equity = 0;
  let peak = 0;
  let maxDrawdown = 0;

  for (const value of returns) {
    equity += value;
    peak = Math.max(peak, equity);
    maxDrawdown = Math.min(maxDrawdown, equity - peak);
  }

  return {
    reward_risk_ratio:
      averageLoss > 0 ? round(averageWin / averageLoss) : wins.length > 0 ? null : 0,
    max_drawdown_pct: round(Math.abs(maxDrawdown)),
    sharpe_like_ratio: variance > 0 ? round(mean / Math.sqrt(variance)) : null,
    average_return_pct: round(mean),
  };
}

function average(values: number[]): number {
  return values.length > 0
    ? values.reduce((sum, value) => sum + value, 0) / values.length
    : 0;
}

function bucketForConfidence(confidenceScore: number): string {
  const bucketStart = Math.min(90, Math.max(0, Math.floor(confidenceScore / 10) * 10));
  return `${bucketStart}-${bucketStart + 9}`;
}

function buildBucket(
  bucket: string,
  records: CalibrationHistoryRecord[],
): CalibrationBucket {
  const scored = records
    .map((record) => ({
      outcome: outcomeScore(record.outcome),
      probability: confidenceProbability(record),
      realizedReturnPct: record.realizedReturnPct,
    }))
    .filter((record): record is {
      outcome: number;
      probability: number;
      realizedReturnPct: number;
    } => record.outcome !== null && record.realizedReturnPct !== null);

  if (scored.length === 0) {
    return {
      bucket,
      sampleSize: records.length,
      winRate: null,
      averageRealizedReturnPct: null,
      brierScore: null,
      riskAdjusted: buildRiskAdjusted(records),
    };
  }

  const wins = scored.filter((record) => record.outcome === 1).length;
  const averageReturn =
    scored.reduce((sum, record) => sum + record.realizedReturnPct, 0) /
    scored.length;
  const brier =
    scored.reduce(
      (sum, record) => sum + (record.probability - record.outcome) ** 2,
      0,
    ) / scored.length;

  return {
    bucket,
    sampleSize: scored.length,
    winRate: round(wins / scored.length),
    averageRealizedReturnPct: round(averageReturn),
    brierScore: round(brier),
    riskAdjusted: buildRiskAdjusted(records),
  };
}

function groupBy<RecordType extends CalibrationHistoryRecord, T extends string>(
  records: RecordType[],
  keyForRecord: (record: RecordType) => T | null,
): Record<string, CalibrationBucket> {
  const groups = new Map<string, RecordType[]>();

  for (const record of records) {
    const key = keyForRecord(record);
    if (!key) {
      continue;
    }

    groups.set(key, [...(groups.get(key) ?? []), record]);
  }

  return Object.fromEntries(
    [...groups.entries()].map(([key, groupedRecords]) => [
      key,
      buildBucket(key, groupedRecords),
    ]),
  );
}

export async function buildCalibrationReport(userId?: number): Promise<CalibrationReport> {
  const records = await listCalibrationHistoryRecords(userId);
  const overall = buildBucket("overall", records);
  const confidenceGroups = groupBy(records, (record) =>
    bucketForConfidence(record.confidenceScore),
  );
  const methodRecords = records.flatMap((record) => {
    if (!record.methodBreakdown) {
      return [];
    }

    return record.methodBreakdown.map((method) => ({
      ...record,
      methodName: method.method,
      outcome: outcomeForMethodVote(record, method.verdict),
      confidenceScore: method.confidence * 100,
      finalVerdict: method.verdict,
    }));
  });

  return {
    generatedAt: new Date().toISOString(),
    sampleSize: records.length,
    brierScore: overall.brierScore,
    overall,
    byMethod: groupBy(methodRecords, (record) => record.methodName),
    byRegime: groupBy(records, (record) => record.regime?.regime ?? null),
    byConviction: groupBy(records, (record) => record.conviction ?? null),
    confidenceBuckets: Array.from({ length: 10 }, (_unused, index) => {
      const key = `${index * 10}-${index * 10 + 9}`;
      return confidenceGroups[key] ?? buildBucket(key, []);
    }),
  };
}

function excursionPct(input: {
  verdict: EnsembleVerdict;
  entry: number;
  high: number;
  low: number;
}): { maxAdverseExcursionPct: number; maxFavorableExcursionPct: number } {
  if (input.entry <= 0 || input.verdict === "hold") {
    return {
      maxAdverseExcursionPct: 0,
      maxFavorableExcursionPct: 0,
    };
  }

  if (input.verdict === "sell") {
    return {
      maxAdverseExcursionPct: round(((input.high - input.entry) / input.entry) * 100),
      maxFavorableExcursionPct: round(((input.entry - input.low) / input.entry) * 100),
    };
  }

  return {
    maxAdverseExcursionPct: round(((input.entry - input.low) / input.entry) * 100),
    maxFavorableExcursionPct: round(((input.high - input.entry) / input.entry) * 100),
  };
}

export async function resolvePendingAnalysisOutcomes(input: {
  marketDataGateway?: MarketDataGateway;
  horizonHours?: number;
  limit?: number;
} = {}): Promise<{ checked: number; resolved: number }> {
  if (!featureFlags.isOutcomeResolverEnabled()) {
    return { checked: 0, resolved: 0 };
  }

  const horizonHours = input.horizonHours ?? config.calibrationOutcomeHorizonHours;
  const marketDataGateway = input.marketDataGateway ?? liveMarketDataGateway;
  const pending = await listPendingOutcomeRecords(horizonHours, input.limit ?? 50);
  let resolved = 0;

  for (const record of pending) {
    const bundle = await marketDataGateway.fetchMarketDataBundle(
      record.pair,
      false,
      {
        historyRange: "30d",
        startDate: null,
        endDate: null,
      },
      record.marketType,
    );
    const candles = bundle.candles["1h"];
    const firstClose = candles[0]?.close ?? null;
    const lastClose = candles.at(-1)?.close ?? null;
    const high = Math.max(...candles.map((candle) => candle.high));
    const low = Math.min(...candles.map((candle) => candle.low));

    if (firstClose == null || firstClose <= 0 || lastClose == null) {
      continue;
    }

    const rawReturn = ((lastClose - firstClose) / firstClose) * 100;
    const verdict = predictedDirection(record);
    const excursion = excursionPct({
      verdict,
      entry: firstClose,
      high,
      low,
    });
    const realizedReturnPct =
      verdict === "sell" ? Number((-rawReturn).toFixed(4)) : Number(rawReturn.toFixed(4));

    await markAnalysisOutcomeResolved({
      id: record.id,
      outcome: outcomeFromReturn(verdict, rawReturn),
      realizedReturnPct,
      ...excursion,
      resolvedAt: new Date(),
    });
    resolved += 1;
  }

  return {
    checked: pending.length,
    resolved,
  };
}

export async function getCalibratedConfidence(input: {
  regime?: DetectedRegime;
  conviction?: ConvictionLevel;
  fallbackConfidenceScore: number;
}): Promise<{ confidence: number | null; sampleSize: number }> {
  if (!featureFlags.isCalibratedConfidenceEnabled()) {
    return { confidence: null, sampleSize: 0 };
  }

  try {
    const records = await listCalibrationHistoryRecords();
    const matching = records.filter((record) => {
      if (input.regime && record.regime?.regime !== input.regime) {
        return false;
      }
      if (input.conviction && record.conviction !== input.conviction) {
        return false;
      }
      const bucket = bucketForConfidence(input.fallbackConfidenceScore);
      return bucketForConfidence(record.confidenceScore) === bucket;
    });
    const bucket = buildBucket("calibrated", matching);

    return {
      confidence: bucket.winRate,
      sampleSize: bucket.sampleSize,
    };
  } catch {
    return { confidence: null, sampleSize: 0 };
  }
}

export async function getRiskAdjustedMetrics(input: {
  regime?: DetectedRegime;
  conviction?: ConvictionLevel;
}): Promise<RiskAdjustedMetrics> {
  if (!featureFlags.isRiskAdjustedMetricsEnabled()) {
    return {
      reward_risk_ratio: null,
      max_drawdown_pct: null,
      sharpe_like_ratio: null,
      average_return_pct: null,
    };
  }

  try {
    const records = await listCalibrationHistoryRecords();
    const matching = records.filter((record) => {
      if (input.regime && record.regime?.regime !== input.regime) {
        return false;
      }
      if (input.conviction && record.conviction !== input.conviction) {
        return false;
      }
      return true;
    });

    return buildRiskAdjusted(matching);
  } catch {
    return {
      reward_risk_ratio: null,
      max_drawdown_pct: null,
      sharpe_like_ratio: null,
      average_return_pct: null,
    };
  }
}
