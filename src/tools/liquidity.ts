/**
 * File Overview: src/tools/liquidity.ts
 * What: Wraps external or derived market-data functionality behind typed adapter-style helpers.
 * Why: Hides provider-specific fetching and derived indicator details behind a stable interface.
 * How: Fetches or computes raw market inputs, then returns normalized results that services and agents can trust.
 */

import type { Candle, LiquidityContext, Timeframe } from "../types/analysis";

export type LiquiditySeed = {
  liquidityScore: number;
  spreadBps: number | null;
  slippageRisk: "low" | "moderate" | "high";
  orderBookQuality: "strong" | "mixed" | "weak";
  candles: Record<Timeframe, Candle[]>;
};

function describeParticipation(candles: Candle[]): {
  note: string;
  recentVolumeRatio: number;
  volumeTrendDirection: "expanding" | "steady" | "fading";
} {
  const recent = candles.slice(-20);
  const older = candles.slice(-40, -20);
  const recentVolume = recent.reduce((sum, candle) => sum + candle.volume, 0);
  const olderVolume = older.reduce((sum, candle) => sum + candle.volume, 0);
  const ratio = olderVolume <= 0 ? 1 : Number((recentVolume / olderVolume).toFixed(2));

  if (recentVolume > olderVolume * 1.1) {
    return {
      note: "Recent participation is improving and supports follow-through better than average.",
      recentVolumeRatio: ratio,
      volumeTrendDirection: "expanding"
    };
  }
  if (recentVolume < olderVolume * 0.9) {
    return {
      note: "Participation has faded recently, so breakouts need extra confirmation.",
      recentVolumeRatio: ratio,
      volumeTrendDirection: "fading"
    };
  }
  return {
    note: "Participation is steady but not exceptional.",
    recentVolumeRatio: ratio,
    volumeTrendDirection: "steady"
  };
}

export function fetchLiquidityContext(seed: LiquiditySeed): LiquidityContext {
  const participation = describeParticipation(seed.candles["15m"]);

  return {
    liquidityScore: seed.liquidityScore,
    spreadBps: seed.spreadBps,
    slippageRisk: seed.slippageRisk,
    orderBookQuality: seed.orderBookQuality,
    recentVolumeRatio: participation.recentVolumeRatio,
    volumeTrendDirection: participation.volumeTrendDirection,
    participationNote: participation.note
  };
}
