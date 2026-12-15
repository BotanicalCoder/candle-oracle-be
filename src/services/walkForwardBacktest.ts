import { runCoordinatorDetailed } from "../agents/coordinator";
import { compileDeterministicAnalysis } from "../domain/analysis/compileDeterministicAnalysis";
import { runEnsembleMethods } from "../domain/analysis/orchestrator";
import { detectRegime } from "../domain/analysis/regime_detector";
import { fetchIndicatorSnapshots } from "../tools/indicators";
import { fetchLiquidityContext } from "../tools/liquidity";
import { fetchVolatilityContext } from "../tools/volatility";
import type {
  AssetMarket,
  Candle,
  EnsembleVerdict,
  MarketDataBundle,
  SourceNote,
  Timeframe,
} from "../types/analysis";
import { persistBacktestRun } from "./backtestStore";

export type WalkForwardBacktestConfig = {
  pair: string;
  marketType: AssetMarket;
  timeframe: Timeframe;
  trainWindowBars: number;
  testWindowBars: number;
  initialCapitalUsd?: number;
};

export type WalkForwardBacktestTrade = {
  timestamp: string;
  verdict: EnsembleVerdict;
  confidence: number;
  outcome: "win" | "loss" | "flat";
  realizedReturnPct: number;
  regime: string;
};

export type WalkForwardBacktestResult = {
  runId: number | null;
  generatedAt: string;
  config: WalkForwardBacktestConfig;
  sampleSize: number;
  brierScore: number | null;
  winRate: number | null;
  averageRealizedReturnPct: number | null;
  trades: WalkForwardBacktestTrade[];
};

const ALL_TIMEFRAMES: Timeframe[] = ["15m", "1h", "4h", "1d", "3d", "1w", "1M"];
const TIMEFRAME_MS: Record<Timeframe, number> = {
  "15m": 15 * 60 * 1000,
  "1h": 60 * 60 * 1000,
  "4h": 4 * 60 * 60 * 1000,
  "1d": 24 * 60 * 60 * 1000,
  "3d": 3 * 24 * 60 * 60 * 1000,
  "1w": 7 * 24 * 60 * 60 * 1000,
  "1M": 30 * 24 * 60 * 60 * 1000,
};

function aggregateCandles(candles: Candle[], size: number): Candle[] {
  const output: Candle[] = [];

  for (let index = 0; index < candles.length; index += size) {
    const chunk = candles.slice(index, index + size);
    const first = chunk[0];
    const last = chunk.at(-1);
    if (!first || !last) {
      continue;
    }

    output.push({
      timestamp: last.timestamp,
      open: first.open,
      high: Math.max(...chunk.map((candle) => candle.high)),
      low: Math.min(...chunk.map((candle) => candle.low)),
      close: last.close,
      volume: chunk.reduce((sum, candle) => sum + candle.volume, 0),
    });
  }

  return output;
}

function scaleCandles(candles: Candle[], from: Timeframe, to: Timeframe): Candle[] {
  const ratio = Math.max(1, Math.round(TIMEFRAME_MS[to] / TIMEFRAME_MS[from]));
  return aggregateCandles(candles, ratio);
}

function buildCandlesByTimeframe(
  candles: Candle[],
  timeframe: Timeframe,
): Record<Timeframe, Candle[]> {
  return Object.fromEntries(
    ALL_TIMEFRAMES.map((target) => [
      target,
      target === timeframe ? candles : scaleCandles(candles, timeframe, target),
    ]),
  ) as Record<Timeframe, Candle[]>;
}

function sourceNote(pair: string): SourceNote {
  return {
    provider: "walk-forward-backtest",
    detail: `Historical candles supplied for ${pair}; analysis used only candles available at each decision point.`,
    timestamp: new Date(0).toISOString(),
  };
}

function buildBundle(input: {
  pair: string;
  marketType: AssetMarket;
  timeframe: Timeframe;
  candles: Candle[];
}): MarketDataBundle {
  const candles = buildCandlesByTimeframe(input.candles, input.timeframe);
  const indicators = fetchIndicatorSnapshots(candles);

  return {
    assetInput: input.pair,
    marketType: input.marketType,
    resolvedAsset: input.pair.replace(/[^A-Z0-9]/gi, "").slice(0, 6),
    tickerOrPair: input.pair.replace(/[^A-Z0-9]/gi, "").toUpperCase(),
    sourceNotes: [sourceNote(input.pair)],
    priceContext: {
      asset: input.pair,
      tickerOrPair: input.pair,
      lastPrice: input.candles.at(-1)?.close ?? null,
      change24hPct: null,
      volume24h: input.candles.slice(-24).reduce((sum, candle) => sum + candle.volume, 0),
    },
    candles,
    indicators,
    liquidity: fetchLiquidityContext({
      liquidityScore: 80,
      spreadBps: 8,
      slippageRisk: "low",
      orderBookQuality: "strong",
      candles,
    }),
    volatility: fetchVolatilityContext(candles, indicators),
    news: {
      enabled: false,
      summary: "News context disabled for walk-forward backtest.",
      catalystRisk: "none",
      sourceNotes: [],
    },
    dataCompleteness: 100,
    scenarioTag: "walk-forward-backtest",
  };
}

function outcome(
  verdict: EnsembleVerdict,
  currentClose: number,
  nextClose: number,
): { outcome: "win" | "loss" | "flat"; realizedReturnPct: number } {
  const rawReturn = currentClose > 0 ? ((nextClose - currentClose) / currentClose) * 100 : 0;
  if (verdict === "hold" || Math.abs(rawReturn) < 0.05) {
    return { outcome: "flat", realizedReturnPct: Number(rawReturn.toFixed(4)) };
  }

  if (verdict === "buy") {
    return {
      outcome: rawReturn > 0 ? "win" : "loss",
      realizedReturnPct: Number(rawReturn.toFixed(4)),
    };
  }

  return {
    outcome: rawReturn < 0 ? "win" : "loss",
    realizedReturnPct: Number((-rawReturn).toFixed(4)),
  };
}

function summarize(
  config: WalkForwardBacktestConfig,
  trades: WalkForwardBacktestTrade[],
): Omit<WalkForwardBacktestResult, "runId"> {
  const scored = trades.filter((trade) => trade.outcome !== "flat");
  const brierScore = scored.length > 0
    ? scored.reduce((sum, trade) => {
        const actual = trade.outcome === "win" ? 1 : 0;
        return sum + (trade.confidence - actual) ** 2;
      }, 0) / scored.length
    : null;
  const winRate = scored.length > 0
    ? scored.filter((trade) => trade.outcome === "win").length / scored.length
    : null;
  const averageRealizedReturnPct = trades.length > 0
    ? trades.reduce((sum, trade) => sum + trade.realizedReturnPct, 0) / trades.length
    : null;

  return {
    generatedAt: new Date().toISOString(),
    config,
    sampleSize: trades.length,
    brierScore: brierScore == null ? null : Number(brierScore.toFixed(4)),
    winRate: winRate == null ? null : Number(winRate.toFixed(4)),
    averageRealizedReturnPct: averageRealizedReturnPct == null
      ? null
      : Number(averageRealizedReturnPct.toFixed(4)),
    trades,
  };
}

export async function runWalkForwardBacktest(input: {
  config: WalkForwardBacktestConfig;
  candles: Candle[];
}): Promise<WalkForwardBacktestResult> {
  const { config, candles } = input;
  const trades: WalkForwardBacktestTrade[] = [];
  const start = Math.max(config.trainWindowBars, 20);
  const end = Math.min(candles.length - 1, start + config.testWindowBars);

  for (let index = start; index < end; index += 1) {
    const decisionCandles = candles.slice(index - config.trainWindowBars, index + 1);
    const bundle = buildBundle({
      pair: config.pair,
      marketType: config.marketType,
      timeframe: config.timeframe,
      candles: decisionCandles,
    });
    const deterministic = compileDeterministicAnalysis(bundle);
    const reviewed = await runCoordinatorDetailed(
      bundle,
      "single",
      deterministic.scoreBreakdown,
      deterministic.baseResult,
      {},
      { useOpenAIConfirmation: false },
    );
    const regime = detectRegime(bundle, config.timeframe);
    const ensemble = await runEnsembleMethods({
      bundle,
      analysis: reviewed.analysis,
      regime,
      timeframe: config.timeframe,
    });
    const current = candles[index];
    const next = candles[index + 1];
    if (!current || !next) {
      continue;
    }
    const resolved = outcome(ensemble.ensemble_verdict, current.close, next.close);

    trades.push({
      timestamp: current.timestamp,
      verdict: ensemble.ensemble_verdict,
      confidence: Number(
        (
          ensemble.method_breakdown.reduce((sum, method) => sum + method.confidence, 0) /
          ensemble.method_breakdown.length
        ).toFixed(4),
      ),
      outcome: resolved.outcome,
      realizedReturnPct: resolved.realizedReturnPct,
      regime: regime.regime,
    });
  }

  const resultWithoutRunId = summarize(config, trades);
  const runId = await persistBacktestRun({
    config,
    result: resultWithoutRunId,
  });

  return {
    runId,
    ...resultWithoutRunId,
  };
}
