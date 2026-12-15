/**
 * File Overview: src/tools/volatility.ts
 * What: Wraps external or derived market-data functionality behind typed adapter-style helpers.
 * Why: Hides provider-specific fetching and derived indicator details behind a stable interface.
 * How: Fetches or computes raw market inputs, then returns normalized results that services and agents can trust.
 */

import type { Candle, IndicatorSnapshot, Timeframe, VolatilityContext } from "../types/analysis";

function atrPct(candles: Candle[], snapshot: IndicatorSnapshot): number {
  const lastClose = candles.at(-1)?.close;
  if (!lastClose || snapshot.atr === null) {
    return 0;
  }
  return Number(((snapshot.atr / lastClose) * 100).toFixed(2));
}

export function fetchVolatilityContext(
  candles: Record<Timeframe, Candle[]>,
  indicators: Record<Timeframe, IndicatorSnapshot>
): VolatilityContext {
  const atrPctByTimeframe = {
    "15m": atrPct(candles["15m"], indicators["15m"]),
    "1h": atrPct(candles["1h"], indicators["1h"]),
    "4h": atrPct(candles["4h"], indicators["4h"]),
    "1d": atrPct(candles["1d"], indicators["1d"]),
    "3d": atrPct(candles["3d"], indicators["3d"]),
    "1w": atrPct(candles["1w"], indicators["1w"]),
    "1M": atrPct(candles["1M"], indicators["1M"])
  };

  const avgAtrPct =
    (
      atrPctByTimeframe["15m"]
      + atrPctByTimeframe["1h"]
      + atrPctByTimeframe["4h"]
      + atrPctByTimeframe["1d"]
      + atrPctByTimeframe["3d"]
      + atrPctByTimeframe["1w"]
      + atrPctByTimeframe["1M"]
    ) / 7;

  if (avgAtrPct > 5) {
    return {
      atrPctByTimeframe,
      volatilityRegime: "extreme",
      tradability: "poor",
      note: "Volatility is extreme relative to price, which makes stop placement and execution difficult."
    };
  }

  if (avgAtrPct > 3) {
    return {
      atrPctByTimeframe,
      volatilityRegime: "elevated",
      tradability: "difficult",
      note: "Volatility is elevated. There may be opportunity, but execution quality matters more than usual."
    };
  }

  if (avgAtrPct < 0.9) {
    return {
      atrPctByTimeframe,
      volatilityRegime: "compressed",
      tradability: "clean",
      note: "Volatility is compressed, which can support defined-risk setups if structure is clean."
    };
  }

  return {
    atrPctByTimeframe,
    volatilityRegime: "normal",
    tradability: "tradable",
    note: "Volatility is within a normal tradable range."
  };
}
