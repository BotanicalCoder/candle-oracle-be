/**
 * File Overview: src/prompts/userPrompt.ts
 * What: Stores prompt text used when the optional OpenAI narrative synthesis path is enabled.
 * Why: Keeps prompt instructions versioned and reusable outside the calling code.
 * How: Exports static prompt text or builders that agent workflows compose into model requests.
 */

import type { AnalysisInputContext } from "../types/analysis";

export function buildUserPrompt(context: AnalysisInputContext): string {
  return [
    `Analyze ${context.assetInput}.`,
    `Market type: ${context.marketType}.`,
    `Resolved ticker/pair: ${context.tickerOrPair}.`,
    `Available timeframes: ${context.timeframes.join(", ")}.`,
    ...(typeof context.notionalUsd === "number"
      ? [`Requested size context: ${context.notionalUsd.toFixed(2)} USD. Factor this into risk and liquidity suitability.`]
      : []),
    ...(typeof context.riskPct === "number"
      ? [`Configured risk target: ${context.riskPct.toFixed(2)}% per trade.`]
      : []),
    ...(typeof context.maxDailyLossUsd === "number"
      ? [`Configured max daily loss: ${context.maxDailyLossUsd.toFixed(2)} USD.`]
      : []),
    ...(typeof context.riskAppetite === "string"
      ? [`Risk appetite: ${context.riskAppetite}. Let this influence how selective and conservative the trade guidance should be.`]
      : []),
    "Use the provided market data, indicators, liquidity, volatility, and optional news context.",
    "Use the deepest available candle history to form the directional view, major support/resistance zones, and trade suggestions.",
    "Trade guidance should prefer 4h, 1d, 3d, weekly, or monthly execution windows when the edge is supported by the provided data.",
    "Determine whether the best outcome is scalp, swing, position, range trade only, watchlist only, or no trade.",
    "Do not invent missing values or outside facts. If data is incomplete, explicitly reduce confidence."
  ].join("\n");
}
