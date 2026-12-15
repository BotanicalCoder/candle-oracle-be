/**
 * File Overview: src/services/runExpectancyStudy.ts
 * What: Provides reusable domain logic used by the backend and agent workflows.
 * Why: Keeps business rules and persistence details out of routes, tools, and orchestration code.
 * How: Exposes typed helpers that compose calculations, storage, formatting, and workflow-specific rules around one service concern.
 */

import { config } from "../config";
import { analyzeBundle } from "./analyzeAsset";
import { fetchIndicatorSnapshots } from "../tools/indicators";
import { fetchLiquidityContext } from "../tools/liquidity";
import { ANALYSIS_HISTORY_OPTIONS, marketDataAdapter } from "../tools/marketData";
import { fetchVolatilityContext } from "../tools/volatility";
import type {
  AnalysisMode,
  Candle,
  HistoricalExpectancyStudy,
  HistoricalTradeOutcome,
  MarketDataBundle,
  Timeframe,
  TradeSetup
} from "../types/analysis";

const MINIMUM_HISTORY: Record<Timeframe, number> = {
  "15m": 120,
  "1h": 120,
  "4h": 90,
  "1d": 220,
  "3d": 120,
  "1w": 104,
  "1M": 36
};

const FUTURE_HORIZON_BARS: Record<TradeSetup["timeframe"], number> = {
  "15m": 96,
  "1h": 72,
  "4h": 45,
  "1d": 30,
  "3d": 24,
  "1w": 12,
  "1M": 6
};

function parseZone(zone: string): [number, number] | null {
  const matches = zone.match(/-?\d+(?:\.\d+)?/g);

  if (!matches || matches.length === 0) {
    return null;
  }

  const first = Number(matches[0]);
  const second = Number(matches[1] ?? matches[0]);

  if (!Number.isFinite(first) || !Number.isFinite(second)) {
    return null;
  }

  return [first, second];
}

function midpoint(zone: string): number | null {
  const parsed = parseZone(zone);
  if (!parsed) {
    return null;
  }

  return Number(((parsed[0] + parsed[1]) / 2).toFixed(6));
}

function candlesUpToTimestamp(candles: Candle[], anchorTimestamp: string): Candle[] {
  const anchorTime = new Date(anchorTimestamp).getTime();
  return candles.filter((candle) => new Date(candle.timestamp).getTime() <= anchorTime);
}

function buildHistoricalBundle(bundle: MarketDataBundle, anchorTimestamp: string): MarketDataBundle | null {
  const candles = {
    "15m": candlesUpToTimestamp(bundle.candles["15m"], anchorTimestamp),
    "1h": candlesUpToTimestamp(bundle.candles["1h"], anchorTimestamp),
    "4h": candlesUpToTimestamp(bundle.candles["4h"], anchorTimestamp),
    "1d": candlesUpToTimestamp(bundle.candles["1d"], anchorTimestamp),
    "3d": candlesUpToTimestamp(bundle.candles["3d"], anchorTimestamp),
    "1w": candlesUpToTimestamp(bundle.candles["1w"], anchorTimestamp),
    "1M": candlesUpToTimestamp(bundle.candles["1M"], anchorTimestamp)
  };

  const hasEnoughHistory = (Object.keys(candles) as Timeframe[]).every(
    (timeframe) => candles[timeframe].length >= MINIMUM_HISTORY[timeframe]
  );

  if (!hasEnoughHistory) {
    return null;
  }

  const indicators = fetchIndicatorSnapshots(candles);
  const liquidity = fetchLiquidityContext({
    liquidityScore: bundle.liquidity.liquidityScore,
    spreadBps: bundle.liquidity.spreadBps,
    slippageRisk: bundle.liquidity.slippageRisk,
    orderBookQuality: bundle.liquidity.orderBookQuality,
    candles
  });
  const volatility = fetchVolatilityContext(candles, indicators);
  const lastPrice = candles["15m"].at(-1)?.close ?? bundle.priceContext.lastPrice;
  const priorPrice = candles["15m"].at(-97)?.close ?? candles["15m"][0]?.close ?? lastPrice;
  const change24hPct =
    lastPrice == null || priorPrice == null || priorPrice === 0
      ? bundle.priceContext.change24hPct
      : Number((((lastPrice - priorPrice) / priorPrice) * 100).toFixed(2));
  const dailyVolume = candles["15m"].slice(-96).reduce((sum, candle) => sum + candle.volume, 0);

  return {
    ...bundle,
    sourceNotes: bundle.sourceNotes,
    priceContext: {
      ...bundle.priceContext,
      lastPrice,
      change24hPct,
      volume24h: Number(dailyVolume.toFixed(2))
    },
    candles,
    indicators,
    liquidity,
    volatility
  };
}

function futureCandlesFromSignal(candles: Candle[], signalTimestamp: string, limit: number): Candle[] {
  const signalTime = new Date(signalTimestamp).getTime();
  return candles.filter((candle) => new Date(candle.timestamp).getTime() > signalTime).slice(0, limit);
}

function isSetupTimestampAligned(
  snapshot: MarketDataBundle,
  setup: TradeSetup,
  signalTimestamp: string
): boolean {
  return snapshot.candles[setup.timeframe].at(-1)?.timestamp === signalTimestamp;
}

function resolveTradeOutcome(
  setup: TradeSetup,
  signalTimestamp: string,
  futureCandles: Candle[],
  verdict: HistoricalTradeOutcome["verdict"]
): HistoricalTradeOutcome | null {
  const entry = midpoint(setup.entryZone);
  const stop = midpoint(setup.invalidationZone);
  const target1 = midpoint(setup.target1);
  const target2 = midpoint(setup.target2);

  if (
    entry == null
    || stop == null
    || target1 == null
    || target2 == null
    || setup.direction === "neutral"
  ) {
    return null;
  }

  const risk = Math.abs(entry - stop);
  if (risk <= 0) {
    return null;
  }

  let reachedTarget1 = false;
  let realizedR = 0;
  let outcome: HistoricalTradeOutcome["outcome"] = "open";
  let barsHeld = futureCandles.length;

  for (const [index, candle] of futureCandles.entries()) {
    const stopHit =
      setup.direction === "long"
        ? candle.low <= stop
        : candle.high >= stop;
    const target1Hit =
      setup.direction === "long"
        ? candle.high >= target1
        : candle.low <= target1;
    const target2Hit =
      setup.direction === "long"
        ? candle.high >= target2
        : candle.low <= target2;

    if (!reachedTarget1 && stopHit) {
      realizedR = -1;
      outcome = "loss";
      barsHeld = index + 1;
      break;
    }

    if (!reachedTarget1 && target1Hit) {
      reachedTarget1 = true;
      realizedR = 0.5 * (Math.abs(target1 - entry) / risk);

      if (target2Hit) {
        realizedR += 0.5 * (Math.abs(target2 - entry) / risk);
        outcome = "win";
        barsHeld = index + 1;
        break;
      }

      continue;
    }

    if (reachedTarget1 && stopHit) {
      realizedR -= 0.5;
      outcome = "partial";
      barsHeld = index + 1;
      break;
    }

    if (reachedTarget1 && target2Hit) {
      realizedR += 0.5 * (Math.abs(target2 - entry) / risk);
      outcome = "win";
      barsHeld = index + 1;
      break;
    }
  }

  if (outcome === "open" && futureCandles.length > 0) {
    const finalClose = futureCandles.at(-1)?.close ?? entry;
    const signedMove = setup.direction === "long" ? finalClose - entry : entry - finalClose;
    realizedR = reachedTarget1 ? realizedR + 0.5 * (signedMove / risk) : signedMove / risk;
  }

  return {
    signalTimestamp,
    timeframe: setup.timeframe,
    direction: setup.direction,
    verdict,
    entry,
    stop,
    target1,
    target2,
    realizedR: Number(realizedR.toFixed(2)),
    outcome,
    barsHeld
  };
}

function computeMaxDrawdownR(trades: HistoricalTradeOutcome[]): number {
  let equity = 0;
  let peak = 0;
  let maxDrawdown = 0;

  for (const trade of trades) {
    equity += trade.realizedR;
    peak = Math.max(peak, equity);
    maxDrawdown = Math.max(maxDrawdown, peak - equity);
  }

  return Number(maxDrawdown.toFixed(2));
}

export async function runExpectancyStudy(
  assetInput: string,
  mode: AnalysisMode = config.analysisMode
): Promise<HistoricalExpectancyStudy> {
  const bundle = await marketDataAdapter.fetchMarketDataBundle(
    assetInput.trim().toUpperCase(),
    config.enableNewsContext,
    ANALYSIS_HISTORY_OPTIONS
  );
  const anchorCandles = bundle.candles["15m"];
  const trades: HistoricalTradeOutcome[] = [];
  let sampleSize = 0;
  let skippedSignals = 0;

  for (const anchor of anchorCandles.slice(MINIMUM_HISTORY["15m"], -1)) {
    const snapshot = buildHistoricalBundle(bundle, anchor.timestamp);
    if (!snapshot) {
      continue;
    }

    sampleSize += 1;
    const analysis = await analyzeBundle(snapshot, mode);
    const setup = analysis.tradeSetups[0];

    if (!setup || analysis.finalVerdict === "no trade" || analysis.finalVerdict === "watchlist only") {
      continue;
    }

    if (!isSetupTimestampAligned(snapshot, setup, anchor.timestamp)) {
      continue;
    }

    const futureCandles = futureCandlesFromSignal(
      bundle.candles[setup.timeframe],
      anchor.timestamp,
      FUTURE_HORIZON_BARS[setup.timeframe]
    );
    const trade = resolveTradeOutcome(setup, anchor.timestamp, futureCandles, analysis.finalVerdict);

    if (!trade) {
      skippedSignals += 1;
      continue;
    }

    trades.push(trade);
  }

  const wins = trades.filter((trade) => trade.outcome === "win").length;
  const losses = trades.filter((trade) => trade.outcome === "loss").length;
  const partials = trades.filter((trade) => trade.outcome === "partial").length;
  const opens = trades.filter((trade) => trade.outcome === "open").length;
  const grossProfit = trades.filter((trade) => trade.realizedR > 0).reduce((sum, trade) => sum + trade.realizedR, 0);
  const grossLoss = Math.abs(trades.filter((trade) => trade.realizedR < 0).reduce((sum, trade) => sum + trade.realizedR, 0));
  const expectancyR =
    trades.length === 0 ? 0 : trades.reduce((sum, trade) => sum + trade.realizedR, 0) / trades.length;

  return {
    asset: bundle.resolvedAsset,
    tickerOrPair: bundle.tickerOrPair,
    mode,
    sampleSize,
    tradeCount: trades.length,
    winRate: trades.length === 0 ? 0 : Number((wins / trades.length).toFixed(2)),
    lossRate: trades.length === 0 ? 0 : Number((losses / trades.length).toFixed(2)),
    partialRate: trades.length === 0 ? 0 : Number((partials / trades.length).toFixed(2)),
    openRate: trades.length === 0 ? 0 : Number((opens / trades.length).toFixed(2)),
    averageRealizedR: trades.length === 0 ? 0 : Number((trades.reduce((sum, trade) => sum + trade.realizedR, 0) / trades.length).toFixed(2)),
    expectancyR: Number(expectancyR.toFixed(2)),
    profitFactor: grossLoss === 0 ? Number(grossProfit.toFixed(2)) : Number((grossProfit / grossLoss).toFixed(2)),
    maxDrawdownR: computeMaxDrawdownR(trades),
    skippedSignals,
    notes: [
      "Walk-forward study replays the existing analysis engine on rolling historical snapshots rather than using future-aware full-history indicators.",
      "Trade outcomes use the first actionable setup only, assume midpoint fills for entry and stop, and model partial profit at target 1 before target 2.",
      "Liquidity score and spread remain as adapter-level estimates, so expectancy should still be validated against venue-specific fees and slippage before risking capital."
    ],
    trades
  };
}
