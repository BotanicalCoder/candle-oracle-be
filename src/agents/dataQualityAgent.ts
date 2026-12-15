/**
 * File Overview: src/agents/dataQualityAgent.ts
 * What: Evaluates candle integrity and tradability before any directional logic runs.
 * Why: Weak or gappy data should lower trust before it can create false confluence.
 */

import type { Candle, DataQualityReport, MarketDataBundle, Timeframe } from "../types/analysis";

// ( derive this decision flag and why to reuse the same rule consistently in later branches )
const STEP_MS: Record<Timeframe, number> = {
  "15m": 15 * 60 * 1000,
  "1h": 60 * 60 * 1000,
  "4h": 4 * 60 * 60 * 1000,
  "1d": 24 * 60 * 60 * 1000,
  "3d": 3 * 24 * 60 * 60 * 1000,
  "1w": 7 * 24 * 60 * 60 * 1000,
  "1M": 30 * 24 * 60 * 60 * 1000
};

// ( derive this decision flag and why to reuse the same rule consistently in later branches )
const GAP_ALERT_PCT: Record<Timeframe, number> = {
  "15m": 4.5,
  "1h": 6,
  "4h": 8,
  "1d": 10,
  "3d": 12,
  "1w": 14,
  "1M": 18
};

function inspectCandles(candles: Candle[], timeframe: Timeframe): {
  missingCandles: number;
  duplicateCandles: number;
  abnormalGaps: number;
} {
  let missingCandles = 0;
  let duplicateCandles = 0;
  let abnormalGaps = 0;

  for (let index = 1; index < candles.length; index += 1) {
    const previous = candles[index - 1];
    const current = candles[index];
    const previousTs = Date.parse(previous.timestamp);
    const currentTs = Date.parse(current.timestamp);
    const delta = currentTs - previousTs;

    // ( evaluate this condition and why to route the decision flow toward the correct result )
    if (Number.isFinite(delta) && delta <= 0) {
      duplicateCandles += 1;
      continue;
    }

    const step = STEP_MS[timeframe];
    // ( evaluate this condition and why to route the decision flow toward the correct result )
    if (Number.isFinite(delta) && delta > step * 1.5) {
      missingCandles += Math.max(1, Math.round(delta / step) - 1);
    }

    // ( evaluate this condition and why to route the decision flow toward the correct result )
    if (previous.close > 0) {
      const jumpPct = Math.abs(((current.open - previous.close) / previous.close) * 100);
      // ( evaluate this condition and why to route the decision flow toward the correct result )
      if (jumpPct >= GAP_ALERT_PCT[timeframe]) {
        abnormalGaps += 1;
      }
    }
  }

  return {
    missingCandles,
    duplicateCandles,
    abnormalGaps
  };
}

export function analyzeDataQuality(bundle: MarketDataBundle): DataQualityReport {
  const totals = (Object.keys(STEP_MS) as Timeframe[]).reduce(
    (acc, timeframe) => {
      const result = inspectCandles(bundle.candles[timeframe], timeframe);
      acc.missingCandles += result.missingCandles;
      acc.duplicateCandles += result.duplicateCandles;
      acc.abnormalGaps += result.abnormalGaps;
      return acc;
    },
    { missingCandles: 0, duplicateCandles: 0, abnormalGaps: 0 }
  );

  // ( derive this decision flag and why to reuse the same rule consistently in later branches )
  const liquidityWarning =
    bundle.liquidity.liquidityScore < 45
    || (bundle.liquidity.spreadBps ?? 0) > 25
    || bundle.liquidity.orderBookQuality === "weak";

  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const status =
    bundle.dataCompleteness < 55
    || totals.missingCandles >= 10
    || totals.abnormalGaps >= 6
    || liquidityWarning && bundle.liquidity.liquidityScore < 35
      ? "poor"
      : bundle.dataCompleteness < 85
        || totals.missingCandles > 0
        || totals.duplicateCandles > 0
        || totals.abnormalGaps > 2
        || liquidityWarning
          ? "degraded"
          : "good";

  const notes = [
    `${bundle.dataCompleteness}% aggregate data completeness across fetched sources.`,
    totals.missingCandles > 0
      ? `${totals.missingCandles} missing candles detected across tracked timeframes.`
      : "No missing candles detected in the tracked windows.",
    totals.duplicateCandles > 0
      ? `${totals.duplicateCandles} duplicate or non-sequential candles were detected.`
      : "No duplicate candles detected.",
    totals.abnormalGaps > 0
      ? `${totals.abnormalGaps} abnormal open-to-close gaps were flagged for review.`
      : "No abnormal candle gaps were flagged.",
    liquidityWarning
      ? "Liquidity conditions are weak enough to degrade trust in fine-grained entries."
      : "Liquidity context is acceptable for analysis."
  ];

  return {
    status,
    missingCandles: totals.missingCandles,
    duplicateCandles: totals.duplicateCandles,
    abnormalGaps: totals.abnormalGaps,
    liquidityWarning,
    notes
  };
}
