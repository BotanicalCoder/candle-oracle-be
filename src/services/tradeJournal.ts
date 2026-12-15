/**
 * File Overview: src/services/tradeJournal.ts
 * What: Provides reusable domain logic used by the backend and agent workflows.
 * Why: Keeps business rules and persistence details out of routes, tools, and orchestration code.
 * How: Exposes typed helpers that compose calculations, storage, formatting, and workflow-specific rules around one service concern.
 */

import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";

import { readTextIfExists, writeTextAtomic } from "./atomicFile";
import type { TradeRecord } from "../types/trade";

const REPORTS_DIR = path.resolve(process.cwd(), "reports/trades");

type JournalAction = "opened" | "closed" | "cancelled";

function journalFilePath(date: string): string {
  return path.join(REPORTS_DIR, `${date}.md`);
}

function buildHeader(date: string): string {
  return `# Trade Journal - ${date}\n\n`;
}

function buildEventId(trade: TradeRecord, action: JournalAction): string {
  const fingerprint = [
    trade.id,
    action,
    trade.status,
    trade.updatedAt,
    trade.closedAt ?? "",
    String(trade.closePrice ?? ""),
    String(trade.remainingNotionalUsd ?? trade.notionalUsd)
  ].join("|");

  return createHash("sha256").update(fingerprint).digest("hex").slice(0, 24);
}

function buildEntry(trade: TradeRecord, action: JournalAction): string {
  const eventId = buildEventId(trade, action);
  const lines = [
    `<!-- journal:event:${eventId} -->`,
    `## ${new Date().toISOString()} - ${action.toUpperCase()} - ${trade.pair}`,
    `- Trade ID: ${trade.id}`,
    `- Mode: ${trade.mode}`,
    `- Market: ${trade.market}`,
    `- Status: ${trade.status}`,
    `- Source: ${trade.source}`,
    `- Direction: ${trade.direction}`,
    `- Timeframe: ${trade.timeframe}`,
    `- Entry: ${trade.entryPrice}`,
    `- Stop: ${trade.stopPrice}`,
    `- Target 1: ${trade.target1Price}`,
    `- Target 2: ${trade.target2Price}`,
    `- Notional (USD): ${trade.notionalUsd}`,
    `- Risk %: ${trade.riskPct}`,
    `- Risk at Open (USD): ${trade.riskAtOpenUsd}`,
    `- Remaining Notional (USD): ${trade.remainingNotionalUsd ?? trade.notionalUsd}`,
    `- Realized PnL (USD): ${trade.realizedPnlUsd ?? 0}`,
    `- Fees Paid (USD): ${trade.feesPaidUsd ?? trade.openFeeUsd ?? 0}`,
    `- Verdict: ${trade.verdict}`,
    `- Confidence: ${trade.confidenceScore}`,
    `- Conviction: ${trade.convictionScore}`,
    `- Rationale: ${trade.rationale}`
  ];

  if (trade.decisionAuditId) {
    lines.push(`- Decision Audit ID: ${trade.decisionAuditId}`);
  }
  if (trade.fills && trade.fills.length > 0) {
    const latestFill = trade.fills[trade.fills.length - 1];
    lines.push(`- Latest Fill Venue: ${latestFill.venue}`);
    lines.push(`- Latest Fill Side: ${latestFill.side}`);
    lines.push(`- Latest Fill Price: ${latestFill.price}`);
    lines.push(`- Latest Fill Notional (USD): ${latestFill.notionalUsd}`);
    lines.push(`- Latest Fill Fee (USD): ${latestFill.feeUsd}`);
    lines.push(`- Latest Fill Slippage (bps): ${latestFill.slippageBps}`);
    lines.push(`- Latest Fill Dry Run: ${latestFill.dryRun}`);
    lines.push(`- Latest Client Order ID: ${latestFill.clientOrderId}`);
    lines.push(`- Latest Exchange Order ID: ${latestFill.exchangeOrderId}`);
  }

  if (trade.closePrice !== undefined) {
    lines.push(`- Close Price: ${trade.closePrice}`);
  }
  if (trade.pnlUsd !== undefined) {
    lines.push(`- Realized PnL (USD): ${trade.pnlUsd}`);
  }
  if (trade.closedAt !== undefined) {
    lines.push(`- Closed At: ${trade.closedAt}`);
  }
  if (trade.closeReason !== undefined) {
    lines.push(`- Close Reason: ${trade.closeReason}`);
  }
  if (trade.closeNote !== undefined && trade.closeNote.trim().length > 0) {
    lines.push(`- Close Note: ${trade.closeNote}`);
  }
  if (trade.postTrade) {
    lines.push(`- Profitability Class: ${trade.postTrade.profitabilityClass}`);
    lines.push(`- Realized R Multiple: ${trade.postTrade.realizedRMultiple}`);
    lines.push(`- Market Regime Tag: ${trade.postTrade.regimeTag}`);
    lines.push(`- Setup Bucket: ${trade.postTrade.setupBucket}`);
    lines.push(
      `- Root-Cause Tags: ${trade.postTrade.rootCauseTags.length > 0 ? trade.postTrade.rootCauseTags.join(", ") : "none"}`
    );
  }

  return `${lines.join("\n")}\n\n`;
}

export async function appendTradeJournalEntry(
  trade: TradeRecord,
  action: JournalAction
): Promise<string> {
  await mkdir(REPORTS_DIR, { recursive: true });
  const filePath = journalFilePath(trade.date);
  const marker = `<!-- journal:event:${buildEventId(trade, action)} -->`;
  const existing = await readTextIfExists(filePath);

  if (existing && existing.includes(marker)) {
    return filePath;
  }

  const base = existing ?? buildHeader(trade.date);
  const next = `${base}${buildEntry(trade, action)}`;
  await writeTextAtomic(filePath, next);
  return filePath;
}
