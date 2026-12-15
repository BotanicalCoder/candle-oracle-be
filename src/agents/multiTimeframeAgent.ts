/**
 * File Overview: src/agents/multiTimeframeAgent.ts
 * What: Contains agent-facing logic that analyzes, coordinates, or routes trading workflows.
 * Why: Keeps each analysis or execution stage modular so orchestration stays predictable.
 * How: Combines typed inputs, prompts, and tool data into normalized outputs for the next workflow step.
 */

import type { Direction, MarketDataBundle, SpecialistNote, Timeframe } from "../types/analysis";
import { clampScore } from "../utils/scoring";

const TRACKED_TIMEFRAMES: readonly Timeframe[] = ["15m", "1h", "4h", "1d", "3d", "1w", "1M"];

function directionalSignal(bundle: MarketDataBundle, timeframe: Timeframe): Direction {
  const candles = bundle.candles[timeframe];
  const lookback = Math.min(
    candles.length,
    timeframe === "15m"
      ? 120
      : timeframe === "1h"
        ? 240
        : timeframe === "4h"
          ? 300
          : timeframe === "1d"
            ? 365
            : timeframe === "3d"
              ? 240
              : timeframe === "1w"
                ? 104
                : 60
  );
  const first = candles.at(-lookback)?.close ?? candles[0]?.close ?? 0;
  const last = candles.at(-1)?.close ?? first;
  const rsi = bundle.indicators[timeframe].rsi ?? 50;
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const changePct = first === 0 ? 0 : ((last - first) / first) * 100;

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (changePct > 2 && rsi > 52) {
    return "long";
  }
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (changePct < -2 && rsi < 48) {
    return "short";
  }
  return "neutral";
}

export function analyzeMultiTimeframe(bundle: MarketDataBundle): SpecialistNote {
  const signals = Object.fromEntries(
    TRACKED_TIMEFRAMES.map((timeframe) => [timeframe, directionalSignal(bundle, timeframe)])
  ) as Record<Timeframe, Direction>;

  const counts = {
    long: Object.values(signals).filter((signal) => signal === "long").length,
    short: Object.values(signals).filter((signal) => signal === "short").length
  };

  const directionBias: Direction =
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    counts.long > counts.short ? "long" : counts.short > counts.long ? "short" : "neutral";

  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const alignmentScore = directionBias === "neutral" ? 52 : 62 + Math.max(counts.long, counts.short) * 9;

  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  return {
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    score: clampScore(bundle.scenarioTag === "conflicting-timeframes" ? alignmentScore - 18 : alignmentScore),
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    confidence: clampScore(bundle.dataCompleteness - (directionBias === "neutral" ? 18 : 8)),
    directionBias,
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    summary:
      directionBias === "neutral"
        ? "Timeframes are not aligned enough to justify aggressive positioning."
        // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
        : `Most tracked timeframes align with a ${directionBias === "long" ? "bullish" : "bearish"} directional bias.`,
    details: TRACKED_TIMEFRAMES.map((timeframe) => `${timeframe} signal: ${signals[timeframe]}.`)
  };
}
