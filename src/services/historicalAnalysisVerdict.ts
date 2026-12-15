import { listAnalysisHistory } from "./analysisStore";
import type {
  AnalysisHistoryEntry,
  AssetMarket,
  EnsembleVerdict,
  FinalVerdict,
  HistoricalAnalysisVerdict,
  HistoricalVerdictRunEvidence,
} from "../types/analysis";

const DEFAULT_LIMIT = 40;
const MAX_LIMIT = 200;
const RECENT_EVIDENCE_LIMIT = 8;
const MARKET_TYPES = new Set<AssetMarket>(["crypto", "forex"]);

type HistoricalVerdictInput = {
  userId?: number;
  pair?: unknown;
  marketType?: unknown;
  limit?: unknown;
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function round(value: number, decimals = 2): number {
  const scale = 10 ** decimals;
  return Math.round(value * scale) / scale;
}

function normalizePair(value: string): string {
  return value.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function parsePair(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error('Body must include pair: "BTCUSDT", "EURUSD", or another valid ticker/pair string.');
  }

  const normalized = normalizePair(value);
  if (!normalized) {
    throw new Error("pair must include at least one letter or number.");
  }

  return normalized;
}

function parseMarketType(value: unknown): AssetMarket | undefined {
  if (value == null || value === "") {
    return undefined;
  }

  if (typeof value === "string" && MARKET_TYPES.has(value as AssetMarket)) {
    return value as AssetMarket;
  }

  throw new Error("marketType must be crypto or forex when provided.");
}

function parseLimit(value: unknown): number {
  if (value == null || value === "") {
    return DEFAULT_LIMIT;
  }

  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    throw new Error("limit must be a positive integer when provided.");
  }

  return Math.max(1, Math.min(value, MAX_LIMIT));
}

function confidenceFraction(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }

  return clamp(value > 1 ? value / 100 : value, 0, 1);
}

function verdictDirectionScore(verdict: string): number {
  switch (verdict) {
    case "strong long setup":
      return 1;
    case "moderate long setup":
      return 0.65;
    case "strong short setup":
      return -1;
    case "moderate short setup":
      return -0.65;
    case "range trade only":
      return 0.15;
    case "watchlist only":
      return 0.05;
    case "no trade":
      return 0;
    default:
      return 0;
  }
}

function ensembleDirectionScore(verdict: EnsembleVerdict | null): number {
  if (verdict === "buy") {
    return 0.4;
  }

  if (verdict === "sell") {
    return -0.4;
  }

  return 0;
}

function outcomeAdjustedScore(record: AnalysisHistoryEntry, rawDirectionScore: number): number {
  if (record.outcome === "win") {
    return rawDirectionScore * 1.25;
  }

  if (record.outcome === "loss") {
    return rawDirectionScore * -0.8;
  }

  if (record.outcome === "flat") {
    return rawDirectionScore * 0.25;
  }

  return rawDirectionScore;
}

function reviewWeight(status: string): number {
  switch (status) {
    case "confirmed":
      return 1.1;
    case "caution":
      return 0.85;
    case "not_confirmed":
      return 0.55;
    case "not_run":
      return 0.75;
    default:
      return 0.7;
  }
}

function finalVerdictFromScore(score: number): FinalVerdict {
  if (score >= 0.55) {
    return "strong long setup";
  }

  if (score >= 0.2) {
    return "moderate long setup";
  }

  if (score <= -0.55) {
    return "strong short setup";
  }

  if (score <= -0.2) {
    return "moderate short setup";
  }

  if (Math.abs(score) < 0.08) {
    return "no trade";
  }

  return "watchlist only";
}

function verdictFromScore(score: number): EnsembleVerdict {
  if (score >= 0.18) {
    return "buy";
  }

  if (score <= -0.18) {
    return "sell";
  }

  return "hold";
}

function buildSummary(input: {
  pair: string;
  analyzedRuns: number;
  finalVerdict: FinalVerdict;
  directionalScore: number;
  longVotes: number;
  shortVotes: number;
  neutralVotes: number;
  latestFinalVerdict: string;
}): string {
  return [
    `Stored-history consensus for ${input.pair} is ${input.finalVerdict} from ${input.analyzedRuns} saved analysis ${input.analyzedRuns === 1 ? "run" : "runs"}.`,
    `Directional score is ${input.directionalScore >= 0 ? "+" : ""}${round(input.directionalScore, 2)} with ${input.longVotes} long, ${input.shortVotes} short, and ${input.neutralVotes} neutral votes.`,
    `The latest stored run concluded ${input.latestFinalVerdict}.`,
  ].join(" ");
}

function buildEvidence(input: {
  records: AnalysisHistoryEntry[];
  directionalScore: number;
  resolvedRuns: number;
  resolvedWinRate: number | null;
}): string[] {
  const latest = input.records[0];
  const evidence = [
    `Latest saved analysis: #${latest.id} on ${latest.createdAt} with verdict "${latest.finalVerdict}".`,
    `Historical direction score: ${input.directionalScore >= 0 ? "+" : ""}${round(input.directionalScore, 2)} on a -1 to +1 scale.`,
  ];

  if (input.resolvedRuns > 0 && input.resolvedWinRate != null) {
    evidence.push(
      `${input.resolvedRuns} resolved historical ${input.resolvedRuns === 1 ? "run" : "runs"} show a ${round(input.resolvedWinRate * 100, 1)}% win rate.`,
    );
  } else {
    evidence.push("No resolved historical outcomes were available, so the verdict uses stored analysis consensus only.");
  }

  return evidence;
}

export async function buildHistoricalAnalysisVerdict(
  input: HistoricalVerdictInput,
): Promise<HistoricalAnalysisVerdict> {
  const pair = parsePair(input.pair);
  const marketType = parseMarketType(input.marketType);
  const limit = parseLimit(input.limit);

  const history = await listAnalysisHistory({
    ...(typeof input.userId === "number" ? { userId: input.userId } : {}),
    limit: MAX_LIMIT,
    pairSearch: pair,
    ...(marketType ? { marketType } : {}),
  });
  const records = history
    .filter((entry) => normalizePair(entry.pair) === pair)
    .slice(0, limit);

  if (records.length === 0) {
    throw new Error(`No stored analysis runs found for ${pair}.`);
  }

  let weightedScoreTotal = 0;
  let weightTotal = 0;
  let confidenceTotal = 0;
  let convictionTotal = 0;
  let longVotes = 0;
  let shortVotes = 0;
  let neutralVotes = 0;
  let resolvedRuns = 0;
  let resolvedWins = 0;
  const recentRuns: HistoricalVerdictRunEvidence[] = [];

  records.forEach((record, index) => {
    const finalScore = verdictDirectionScore(record.finalVerdict);
    const ensembleScore = ensembleDirectionScore(record.ensembleVerdict);
    const rawDirectionScore = clamp(finalScore + ensembleScore * 0.35, -1, 1);
    const confidence = confidenceFraction(record.confidenceScore);
    const conviction = confidenceFraction(record.convictionScore);
    const recencyWeight = Math.exp(-index / 10);
    const baseWeight =
      recencyWeight *
      reviewWeight(record.openAIConfirmationStatus) *
      (0.55 + confidence * 0.3 + conviction * 0.15);
    const adjustedDirectionScore = outcomeAdjustedScore(record, rawDirectionScore);
    const weightedDirectionScore = adjustedDirectionScore * baseWeight;

    if (rawDirectionScore > 0.18) {
      longVotes += 1;
    } else if (rawDirectionScore < -0.18) {
      shortVotes += 1;
    } else {
      neutralVotes += 1;
    }

    if (record.resolved && record.outcome) {
      resolvedRuns += 1;
      if (record.outcome === "win") {
        resolvedWins += 1;
      }
    }

    confidenceTotal += record.confidenceScore;
    convictionTotal += record.convictionScore;
    weightedScoreTotal += weightedDirectionScore;
    weightTotal += baseWeight;

    if (recentRuns.length < RECENT_EVIDENCE_LIMIT) {
      recentRuns.push({
        id: record.id,
        createdAt: record.createdAt,
        finalVerdict: record.finalVerdict,
        confidenceScore: record.confidenceScore,
        convictionScore: record.convictionScore,
        ensembleVerdict: record.ensembleVerdict,
        outcome: record.outcome,
        realizedReturnPct: record.realizedReturnPct,
        weightedDirectionScore: round(weightedDirectionScore, 4),
      });
    }
  });

  const directionalScore = weightTotal > 0
    ? clamp(weightedScoreTotal / weightTotal, -1, 1)
    : 0;
  const finalVerdict = finalVerdictFromScore(directionalScore);
  const verdict = verdictFromScore(directionalScore);
  const dominantVotes = Math.max(longVotes, shortVotes, neutralVotes);
  const consensusRatio = records.length > 0 ? dominantVotes / records.length : 0;
  const averageConfidenceScore = confidenceTotal / records.length;
  const averageConvictionScore = convictionTotal / records.length;
  const resolvedWinRate = resolvedRuns > 0 ? resolvedWins / resolvedRuns : null;
  const confidenceScore = round(
    clamp(
      Math.abs(directionalScore) * 62 +
        consensusRatio * 18 +
        confidenceFraction(averageConfidenceScore) * 12 +
        Math.min(records.length / 12, 1) * 8,
      1,
      95,
    ),
  );
  const convictionScore = round(
    clamp(
      Math.abs(directionalScore) * 68 +
        consensusRatio * 22 +
        confidenceFraction(averageConvictionScore) * 10,
      1,
      98,
    ),
  );
  const latestRun = records[0];

  return {
    pair,
    marketType: marketType ?? latestRun.marketType ?? null,
    source: "stored_analysis_history",
    analyzedRuns: records.length,
    requestedLimit: limit,
    verdict,
    finalVerdict,
    confidenceScore,
    convictionScore,
    directionalScore: round(directionalScore, 4),
    summary: buildSummary({
      pair,
      analyzedRuns: records.length,
      finalVerdict,
      directionalScore,
      longVotes,
      shortVotes,
      neutralVotes,
      latestFinalVerdict: latestRun.finalVerdict,
    }),
    evidence: buildEvidence({
      records,
      directionalScore,
      resolvedRuns,
      resolvedWinRate,
    }),
    stats: {
      longVotes,
      shortVotes,
      neutralVotes,
      resolvedRuns,
      resolvedWinRate: resolvedWinRate == null ? null : round(resolvedWinRate, 4),
      averageConfidenceScore: round(averageConfidenceScore),
      averageConvictionScore: round(averageConvictionScore),
      latestRunAt: latestRun.createdAt,
      latestFinalVerdict: latestRun.finalVerdict,
    },
    recentRuns,
  };
}
