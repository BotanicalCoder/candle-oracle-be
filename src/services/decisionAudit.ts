/**
 * File Overview: src/services/decisionAudit.ts
 * What: Provides reusable domain logic used by the backend and agent workflows.
 * Why: Keeps business rules and persistence details out of routes, tools, and orchestration code.
 * How: Exposes typed helpers that compose calculations, storage, formatting, and workflow-specific rules around one service concern.
 */

import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";

import type { DecisionAuditPayload, DecisionAuditRecord } from "../types/trade";
import { readTextIfExists, writeJsonAtomic } from "./atomicFile";
import { toLocalDateString } from "./tradeMath";

const AUDIT_ROOT = path.resolve(process.cwd(), "data/decision-audit");

function dailyPath(date: string): string {
  return path.join(AUDIT_ROOT, `${date}.json`);
}

async function ensureAuditRoot(): Promise<void> {
  await mkdir(AUDIT_ROOT, { recursive: true });
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalize(item));
  }

  if (value !== null && typeof value === "object") {
    const source = value as Record<string, unknown>;
    const target: Record<string, unknown> = {};
    // Sort object keys recursively so equivalent payloads always hash to the same value.
    const keys = Object.keys(source).sort((left, right) => left.localeCompare(right));
    for (const key of keys) {
      target[key] = canonicalize(source[key]);
    }
    return target;
  }

  return value;
}

function payloadHash(payload: DecisionAuditPayload): string {
  const canonicalPayload = canonicalize(payload);
  const serialized = JSON.stringify(canonicalPayload);
  return createHash("sha256").update(serialized).digest("hex");
}

function normalizeEntry(entry: unknown): DecisionAuditRecord | null {
  if (!entry || typeof entry !== "object") {
    return null;
  }

  const candidate = entry as Partial<DecisionAuditRecord>;
  if (
    typeof candidate.decisionId !== "string"
    || typeof candidate.payloadHash !== "string"
    || typeof candidate.date !== "string"
    || typeof candidate.createdAt !== "string"
    || !candidate.payload
    || typeof candidate.payload !== "object"
  ) {
    return null;
  }

  return candidate as DecisionAuditRecord;
}

async function loadDailyDecisionAudit(date: string): Promise<DecisionAuditRecord[]> {
  await ensureAuditRoot();
  const raw = await readTextIfExists(dailyPath(date));
  if (!raw) {
    return [];
  }

  const parsed = JSON.parse(raw) as unknown;
  if (!Array.isArray(parsed)) {
    return [];
  }

  return parsed
    // Skip malformed historical entries instead of breaking audit reads for the whole day.
    .map((item) => normalizeEntry(item))
    .filter((item): item is DecisionAuditRecord => item !== null);
}

async function saveDailyDecisionAudit(date: string, records: DecisionAuditRecord[]): Promise<void> {
  await ensureAuditRoot();
  await writeJsonAtomic(dailyPath(date), records);
}

export async function recordDecisionAudit(
  payload: DecisionAuditPayload,
  now: Date = new Date()
): Promise<DecisionAuditRecord> {
  const date = toLocalDateString(now);
  const hash = payloadHash(payload);
  const records = await loadDailyDecisionAudit(date);
  const existing = records.find((record) => record.payloadHash === hash);

  // Reuse the existing record when the exact same decision payload was already captured.
  if (existing) {
    return existing;
  }

  const record: DecisionAuditRecord = {
    decisionId: hash.slice(0, 24),
    payloadHash: hash,
    date,
    createdAt: now.toISOString(),
    // Store the canonical form so the persisted payload matches the hashed payload.
    payload: canonicalize(payload) as DecisionAuditPayload
  };

  records.push(record);
  await saveDailyDecisionAudit(date, records);
  return record;
}
