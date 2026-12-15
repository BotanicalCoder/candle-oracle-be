/**
 * File Overview: src/services/tradeMath.ts
 * What: Provides reusable domain logic used by the backend and agent workflows.
 * Why: Keeps business rules and persistence details out of routes, tools, and orchestration code.
 * How: Exposes typed helpers that compose calculations, storage, formatting, and workflow-specific rules around one service concern.
 */

import type { TradeDirection } from "../types/trade";

function extractNumbers(input: string): number[] {
  const matches = input.match(/-?\d+(?:\.\d+)?/g);
  if (!matches) {
    return [];
  }

  return matches
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value));
}

export function parseZoneBounds(zone: string): [number, number] | null {
  const numbers = extractNumbers(zone);
  if (numbers.length === 0) {
    return null;
  }

  const first = numbers[0];
  const second = numbers[1] ?? numbers[0];
  return [first, second];
}

export function midpointFromZone(zone: string): number | null {
  const bounds = parseZoneBounds(zone);
  if (!bounds) {
    return null;
  }

  return Number(((bounds[0] + bounds[1]) / 2).toFixed(8));
}

export function computePnlUsd(
  direction: TradeDirection,
  entryPrice: number,
  closePrice: number,
  notionalUsd: number
): number {
  if (entryPrice <= 0 || closePrice <= 0 || notionalUsd <= 0) {
    return 0;
  }

  const grossReturn =
    direction === "long"
      ? (closePrice - entryPrice) / entryPrice
      : (entryPrice - closePrice) / entryPrice;

  return Number((notionalUsd * grossReturn).toFixed(2));
}

export function toLocalDateString(value: Date = new Date()): string {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}
