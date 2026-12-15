/**
 * File Overview: src/services/riskGuardrails.ts
 * What: Provides reusable domain logic used by the backend and agent workflows.
 * Why: Keeps business rules and persistence details out of routes, tools, and orchestration code.
 * How: Exposes typed helpers that compose calculations, storage, formatting, and workflow-specific rules around one service concern.
 */

import type {
  GuardrailViolation,
  RiskDecision,
  RiskGuardrailConfig,
  RiskSnapshot,
  TradeRecord
} from "../types/trade";

type RiskCheckInput = {
  candidateTrade: Pick<TradeRecord, "date" | "notionalUsd" | "riskAtOpenUsd">;
  existingTrades: TradeRecord[];
  config: RiskGuardrailConfig;
};

function computeSnapshot(
  candidateTrade: Pick<TradeRecord, "date" | "notionalUsd" | "riskAtOpenUsd">,
  existingTrades: TradeRecord[]
): RiskSnapshot {
  const openTrades = existingTrades.filter(
    (trade) =>
      (trade.status === "open" || trade.status === "partially_closed")
      && (trade.remainingNotionalUsd ?? trade.notionalUsd) > 0
  );
  const grossExposureUsd = openTrades.reduce(
    (sum, trade) => sum + (trade.remainingNotionalUsd ?? trade.notionalUsd),
    0
  );
  const todayRealizedTrades = existingTrades.filter(
    (trade) => (trade.status === "closed" || trade.status === "partially_closed") && trade.date === candidateTrade.date
  );
  const todayRealizedLosses = todayRealizedTrades
    .map((trade) => trade.realizedPnlUsd ?? trade.pnlUsd ?? 0)
    .filter((pnlUsd) => pnlUsd < 0);
  const dailyRealizedLossUsd = Math.abs(
    todayRealizedLosses.reduce((sum, pnlUsd) => sum + pnlUsd, 0)
  );

  return {
    openTrades: openTrades.length,
    grossExposureUsd: Number(grossExposureUsd.toFixed(2)),
    dailyRealizedLossUsd: Number(dailyRealizedLossUsd.toFixed(2)),
    projectedDailyLossUsd: Number((dailyRealizedLossUsd + candidateTrade.riskAtOpenUsd).toFixed(2))
  };
}

export function evaluateRiskGuardrails(input: RiskCheckInput): RiskDecision {
  const snapshot = computeSnapshot(input.candidateTrade, input.existingTrades);
  const violations: GuardrailViolation[] = [];

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (snapshot.openTrades >= input.config.maxOpenTrades) {
    violations.push({
      code: "max_open_trades",
      message: `Open trades limit reached (${snapshot.openTrades}/${input.config.maxOpenTrades}).`,
      current: snapshot.openTrades,
      limit: input.config.maxOpenTrades
    });
  }

  const projectedExposure = snapshot.grossExposureUsd + input.candidateTrade.notionalUsd;
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (projectedExposure > input.config.maxGrossExposureUsd) {
    violations.push({
      code: "max_gross_exposure",
      message: `Projected gross exposure (${projectedExposure.toFixed(2)} USD) exceeds limit (${input.config.maxGrossExposureUsd.toFixed(2)} USD).`,
      current: Number(projectedExposure.toFixed(2)),
      limit: input.config.maxGrossExposureUsd
    });
  }

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (snapshot.dailyRealizedLossUsd >= input.config.maxDailyLossUsd) {
    violations.push({
      code: "max_daily_loss",
      message: `Daily realized loss limit already reached (${snapshot.dailyRealizedLossUsd.toFixed(2)} USD / ${input.config.maxDailyLossUsd.toFixed(2)} USD).`,
      current: snapshot.dailyRealizedLossUsd,
      limit: input.config.maxDailyLossUsd
    });
  }

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (snapshot.projectedDailyLossUsd > input.config.maxDailyLossUsd) {
    violations.push({
      code: "projected_daily_loss",
      message: `Projected daily loss including this trade risk (${snapshot.projectedDailyLossUsd.toFixed(2)} USD) would exceed limit (${input.config.maxDailyLossUsd.toFixed(2)} USD).`,
      current: snapshot.projectedDailyLossUsd,
      limit: input.config.maxDailyLossUsd
    });
  }

  // ( derive this decision flag and why to reuse the same rule consistently in later branches )
  return {
    allowed: violations.length === 0,
    snapshot,
    violations
  };
}
