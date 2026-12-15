/**
 * File Overview: src/services/saveActionableTradeFromAnalysis.ts
 * What: Converts sized actionable analysis setups into persisted trade records.
 */

import { randomUUID } from "node:crypto";

import { config } from "../config";
import type { AnalysisFilterSnapshot, AnalysisResult, TradeSetup } from "../types/analysis";
import type { TradeDirection, TradeRecord } from "../types/trade";
import { midpointFromZone, toLocalDateString } from "./tradeMath";
import { saveTrade } from "./tradeStore";

type SaveActionableTradeInput = {
  userId: number;
  pair: string;
  filters: AnalysisFilterSnapshot;
  analysis: AnalysisResult;
};

function isActionableVerdict(verdict: string): boolean {
  const normalized = verdict.toLowerCase();
  return normalized === "strong long setup"
    || normalized === "strong short setup"
    || normalized === "moderate long setup"
    || normalized === "moderate short setup";
}

function toTradeDirection(direction: TradeSetup["direction"]): TradeDirection | null {
  return direction === "long" || direction === "short" ? direction : null;
}

function riskAtOpenUsd(direction: TradeDirection, entryPrice: number, stopPrice: number, notionalUsd: number): number {
  if (entryPrice <= 0 || stopPrice <= 0 || notionalUsd <= 0) {
    return 0;
  }

  const stopDistancePct =
    direction === "long"
      ? Math.max(0, (entryPrice - stopPrice) / entryPrice)
      : Math.max(0, (stopPrice - entryPrice) / entryPrice);

  return Number((notionalUsd * stopDistancePct).toFixed(2));
}

function buildTradeRecord(input: SaveActionableTradeInput, now: Date): TradeRecord | null {
  if (!isActionableVerdict(input.analysis.finalVerdict)) {
    return null;
  }

  const setup = input.analysis.tradeSetups[0];
  if (!setup) {
    return null;
  }

  const direction = toTradeDirection(setup.direction);
  const notionalUsd = input.filters.notionalUsd;
  if (!direction || notionalUsd == null || notionalUsd <= 0) {
    return null;
  }

  const entryPrice = midpointFromZone(setup.entryZone);
  const stopPrice = midpointFromZone(setup.invalidationZone);
  const target1Price = midpointFromZone(setup.target1);
  const target2Price = midpointFromZone(setup.target2);
  if (entryPrice == null || stopPrice == null || target1Price == null || target2Price == null) {
    return null;
  }

  const timestamp = now.toISOString();

  return {
    id: randomUUID(),
    createdAt: timestamp,
    updatedAt: timestamp,
    date: toLocalDateString(now),
    pair: input.pair,
    asset: input.analysis.asset,
    mode: "demo",
    market: "spot",
    provider: config.demoExchangeProvider,
    status: "open",
    source: "manual_pair",
    direction,
    timeframe: setup.timeframe,
    entryPrice,
    stopPrice,
    target1Price,
    target2Price,
    notionalUsd,
    riskPct: input.filters.riskPct,
    riskAtOpenUsd: riskAtOpenUsd(direction, entryPrice, stopPrice, notionalUsd),
    verdict: input.analysis.finalVerdict,
    confidenceScore: input.analysis.confidenceScore,
    convictionScore: input.analysis.convictionScore,
    rationale: setup.rationale,
    filters: input.filters,
    remainingNotionalUsd: notionalUsd,
    openFeeUsd: 0,
    allocatedOpenFeeUsd: 0,
    feesPaidUsd: 0,
    realizedPnlUsd: 0,
    fills: []
  };
}

export async function saveActionableTradeFromAnalysis(input: SaveActionableTradeInput): Promise<TradeRecord | null> {
  const trade = buildTradeRecord(input, new Date());
  if (!trade) {
    return null;
  }

  await saveTrade(trade, input.userId);
  return trade;
}
