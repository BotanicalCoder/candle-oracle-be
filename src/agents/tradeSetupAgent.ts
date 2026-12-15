/**
 * File Overview: src/agents/tradeSetupAgent.ts
 * What: Turns aligned analysis into a concrete setup with ATR-aware invalidation.
 * Why: Trade ideas should only be produced after the evidence stack agrees.
 */

import type {
  ConfluenceReport,
  LevelReport,
  MarketDataBundle,
  RegimeReport,
  StructureReport,
  Timeframe,
  TradeSetup
} from "../types/analysis";
import { clampScore } from "../utils/scoring";

function formatLevel(value: number): string {
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  return value >= 100 ? value.toFixed(2) : value.toFixed(4);
}

function zoneString(low: number, high: number): string {
  return `${formatLevel(low)} - ${formatLevel(high)}`;
}

function parseDirection(bias: ConfluenceReport["bias"]): TradeSetup["direction"] {
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (bias === "bullish") {
    return "long";
  }
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (bias === "bearish") {
    return "short";
  }
  return "neutral";
}

function chooseTimeframe(regime: RegimeReport, structure: StructureReport): Timeframe {
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (regime.marketRegime === "volatile") {
    return "4h";
  }
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (regime.marketRegime === "ranging") {
    return "1h";
  }
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  return structure.trendStrength >= 82 ? "1h" : "4h";
}

export function analyzeTradeSetup(
  bundle: MarketDataBundle,
  structure: StructureReport,
  levels: LevelReport,
  regime: RegimeReport,
  confluence: ConfluenceReport
): TradeSetup[] {
  const direction = parseDirection(confluence.bias);
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (confluence.shouldTrade === false || direction === "neutral") {
    return [];
  }

  const price = bundle.priceContext.lastPrice ?? bundle.candles["1h"].at(-1)?.close ?? 0;
  const atr = bundle.indicators["1h"].atr ?? Math.max(price * 0.01, 0.0001);
  const support = levels.supportZones[0];
  const resistance = levels.resistanceZones[0];

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (price <= 0 || !support || !resistance) {
    return [];
  }

  const timeframe = chooseTimeframe(regime, structure);
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const setupType =
    regime.preferredStrategy === "breakout"
      ? direction === "long"
        ? "breakout_long"
        : "breakout_short"
      : regime.preferredStrategy === "range_bounce"
        ? direction === "long"
          ? "range_bounce_long"
          : "range_bounce_short"
        : regime.preferredStrategy === "reversal"
          ? direction === "long"
            ? "reversal_long"
            : "reversal_short"
          : direction === "long"
            ? "pullback_long"
            : "pullback_short";

  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const entryLow =
    direction === "long"
      ? Math.min(price, support.high + atr * 0.2)
      : Math.max(price, resistance.low - atr * 0.2);
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const entryHigh =
    direction === "long"
      ? Math.max(price, support.high + atr * 0.55)
      : Math.min(price, resistance.low - atr * 0.55);
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const stop =
    direction === "long"
      ? Math.max(0.0001, Math.min(support.low - atr * 0.65, price - atr * 0.8))
      : Math.max(resistance.high + atr * 0.65, price + atr * 0.8);
  const entryMid = (entryLow + entryHigh) / 2;
  const riskPerUnit = Math.max(0.0001, Math.abs(entryMid - stop));
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const target1 =
    direction === "long"
      ? Math.max(resistance.high, entryMid + riskPerUnit * 2)
      : Math.min(support.low, entryMid - riskPerUnit * 2);
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const target2 = direction === "long" ? entryMid + riskPerUnit * 3 : entryMid - riskPerUnit * 3;
  const rr = Math.abs(target1 - entryMid) / riskPerUnit;

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (rr < 2) {
    return [];
  }

  return [
    {
      setupType,
      direction,
      // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
      rationale:
        direction === "long"
          ? "Trend, location, and momentum align enough to favor a controlled long entry instead of chasing extension."
          : "Trend, location, and momentum align enough to favor a controlled short entry instead of fading weakness blindly.",
      entryZone: zoneString(Math.min(entryLow, entryHigh), Math.max(entryLow, entryHigh)),
      // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
      confirmationTrigger:
        direction === "long"
          ? "Wait for the zone to hold and for the next 1h candle to retain higher-low structure with supportive volume."
          : "Wait for the zone to reject and for the next 1h candle to retain lower-high structure with supportive volume.",
      invalidationZone: zoneString(stop * 0.998, stop * 1.002),
      target1: formatLevel(target1),
      target2: formatLevel(target2),
      riskRewardEstimate: `${rr.toFixed(2)}R to target 1`,
      timeframe,
      // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
      setupQuality: clampScore(confluence.totalScore + (rr >= 2.5 ? 5 : 0))
    }
  ];
}
