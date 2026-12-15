/**
 * File Overview: src/agents/supportResistanceAgent.ts
 * What: Builds actionable support, resistance, and liquidity zones from pivots.
 * Why: Good trade location matters as much as directional bias.
 */

import type { Candle, LevelReport, LevelZone, MarketDataBundle, Timeframe } from "../types/analysis";
import { clampScore } from "../utils/scoring";

type Pivot = {
  price: number;
  touches: number;
  recencyWeight: number;
  volumeWeight: number;
  timeframe: Timeframe;
};

function findPivots(candles: Candle[], type: "high" | "low", timeframe: Timeframe): Pivot[] {
  const pivots: Pivot[] = [];

  for (let index = 2; index < candles.length - 2; index += 1) {
    const current = candles[index];
    const left1 = candles[index - 1];
    const left2 = candles[index - 2];
    const right1 = candles[index + 1];
    const right2 = candles[index + 2];
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    const value = type === "high" ? current.high : current.low;
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    const isPivot =
      type === "high"
        ? value >= left1.high && value >= left2.high && value >= right1.high && value >= right2.high
        : value <= left1.low && value <= left2.low && value <= right1.low && value <= right2.low;

    // ( evaluate this condition and why to route the decision flow toward the correct result )
    if (!isPivot) {
      continue;
    }

    pivots.push({
      price: value,
      touches: 1,
      recencyWeight: Math.max(1, 12 - Math.floor((candles.length - index) / 35)),
      volumeWeight: Math.min(12, Math.round(current.volume / Math.max(1, candles[index - 1]?.volume ?? current.volume))),
      timeframe
    });
  }

  return pivots.slice(-12);
}

function clusterPivots(pivots: Pivot[], kind: LevelZone["kind"], lastPrice: number): LevelZone[] {
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (pivots.length === 0) {
    return [];
  }

  const tolerance = Math.max(lastPrice * 0.0035, 0.0001);
  const sorted = [...pivots].sort((left, right) => left.price - right.price);
  const clusters: Pivot[][] = [];

  for (const pivot of sorted) {
    const cluster = clusters.at(-1);
    // ( evaluate this condition and why to route the decision flow toward the correct result )
    if (!cluster) {
      clusters.push([pivot]);
      continue;
    }

    const average = cluster.reduce((sum, item) => sum + item.price, 0) / cluster.length;
    // ( evaluate this condition and why to route the decision flow toward the correct result )
    if (Math.abs(average - pivot.price) <= tolerance) {
      cluster.push(pivot);
      continue;
    }

    clusters.push([pivot]);
  }

  // ( derive this decision flag and why to reuse the same rule consistently in later branches )
  return clusters
    .map((cluster, index) => {
      const prices = cluster.map((item) => item.price);
      const touches = cluster.reduce((sum, item) => sum + item.touches, 0);
      const recencyScore = cluster.reduce((sum, item) => sum + item.recencyWeight, 0);
      const volumeScore = cluster.reduce((sum, item) => sum + item.volumeWeight, 0);

      return {
        kind,
        label: `${kind}_${index + 1}`,
        low: Math.min(...prices),
        high: Math.max(...prices),
        score: clampScore(touches * 10 + recencyScore + volumeScore),
        touches
      };
    })
    .sort((left, right) => right.score - left.score)
    .slice(0, 4);
}

function buildLiquidityZones(bundle: MarketDataBundle): LevelZone[] {
  const candles = bundle.candles["1h"].slice(-48);
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (candles.length === 0) {
    return [];
  }

  const recentHigh = Math.max(...candles.map((candle) => candle.high));
  const recentLow = Math.min(...candles.map((candle) => candle.low));
  const buffer = Math.max((recentHigh - recentLow) * 0.12, (bundle.indicators["1h"].atr ?? 0) * 0.8, 0.0001);

  return [
    {
      kind: "liquidity",
      label: "above_recent_highs",
      low: recentHigh,
      high: recentHigh + buffer,
      score: clampScore(68 + bundle.liquidity.recentVolumeRatio * 10),
      touches: 1
    },
    {
      kind: "liquidity",
      label: "below_recent_lows",
      low: Math.max(0.0001, recentLow - buffer),
      high: recentLow,
      score: clampScore(68 + bundle.liquidity.recentVolumeRatio * 10),
      touches: 1
    }
  ];
}

function addPsychologicalLevels(levels: LevelZone[], lastPrice: number): LevelZone[] {
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (lastPrice <= 0) {
    return levels;
  }

  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const magnitude = lastPrice >= 1000 ? 500 : lastPrice >= 100 ? 50 : lastPrice >= 10 ? 5 : 0.5;
  const rounded = Math.round(lastPrice / magnitude) * magnitude;
  const zone: LevelZone = {
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    kind: rounded >= lastPrice ? "resistance" : "support",
    label: "psychological_level",
    low: Math.max(0.0001, rounded - magnitude * 0.1),
    high: rounded + magnitude * 0.1,
    score: 58,
    touches: 1
  };

  return [...levels, zone];
}

export function analyzeSupportResistance(bundle: MarketDataBundle): LevelReport {
  const lastPrice = bundle.priceContext.lastPrice ?? bundle.candles["1h"].at(-1)?.close ?? 0;
  const supportPivots = [
    ...findPivots(bundle.candles["1h"], "low", "1h"),
    ...findPivots(bundle.candles["4h"], "low", "4h"),
    ...findPivots(bundle.candles["1d"], "low", "1d")
  ];
  const resistancePivots = [
    ...findPivots(bundle.candles["1h"], "high", "1h"),
    ...findPivots(bundle.candles["4h"], "high", "4h"),
    ...findPivots(bundle.candles["1d"], "high", "1d")
  ];

  const supportZones = addPsychologicalLevels(clusterPivots(supportPivots, "support", lastPrice), lastPrice)
    .filter((zone) => zone.kind === "support")
    .sort((left, right) => right.score - left.score)
    .slice(0, 4);
  const resistanceZones = addPsychologicalLevels(clusterPivots(resistancePivots, "resistance", lastPrice), lastPrice)
    .filter((zone) => zone.kind === "resistance")
    .sort((left, right) => right.score - left.score)
    .slice(0, 4);
  const liquidityZones = buildLiquidityZones(bundle);

  const candidates = [...supportZones, ...resistanceZones, ...liquidityZones];
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const nearestKeyLevel =
    candidates.length === 0 || lastPrice <= 0
      ? null
      : candidates
          .map((zone) => ({ zone, distance: Math.abs(((zone.low + zone.high) / 2) - lastPrice) }))
          .sort((left, right) => left.distance - right.distance)[0]?.zone
          ? (candidates
              .map((zone) => ({ zone, distance: Math.abs(((zone.low + zone.high) / 2) - lastPrice) }))
              .sort((left, right) => left.distance - right.distance)[0]?.zone.low
              ?? null)
          : null;

  return {
    supportZones,
    resistanceZones,
    liquidityZones,
    nearestKeyLevel
  };
}
