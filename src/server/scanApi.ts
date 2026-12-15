import { config } from "../config";
import { scanMarketWithAgent } from "../agents/tradingGatewayAgent";
import type { ScanStrategy } from "../types/trade";

export type ScanRequest = {
  strategy?: unknown;
  limit?: unknown;
};

function normalizeScanStrategy(input: unknown): ScanStrategy {
  if (input === "newest" || input === "hottest") {
    return input;
  }

  if (input === "volume") {
    return input;
  }

  return config.defaultScanStrategy;
}

function normalizeLimit(input: unknown): number {
  if (input == null || input === "") {
    return 10;
  }

  const numeric = typeof input === "number" ? input : Number.parseInt(String(input), 10);
  if (!Number.isFinite(numeric)) {
    throw new Error("limit must be a number between 1 and 50.");
  }

  const normalized = Math.floor(numeric);
  if (normalized < 1 || normalized > 50) {
    throw new Error("limit must be between 1 and 50.");
  }

  return normalized;
}

export async function scanMarket(input: ScanRequest = {}) {
  const strategy = normalizeScanStrategy(input.strategy);
  const limit = normalizeLimit(input.limit);

  return scanMarketWithAgent({
    strategy,
    limit
  });
}
