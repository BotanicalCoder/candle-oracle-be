/**
 * File Overview: src/utils/validators.ts
 * What: Provides small utility helpers that support validation, scoring, and logging.
 * Why: Avoids repeating low-level plumbing across the codebase.
 * How: Packages focused shared helpers for cross-cutting concerns used by higher-level modules.
 */

import { AnalysisSchema } from "../schemas/analysis.schema";
import type { AnalysisResult, MarketDataBundle } from "../types/analysis";

export function normalizeAssetInput(assetInput: string): string {
  return assetInput.trim().toUpperCase();
}

export function ensureMarketDataIsUsable(bundle: MarketDataBundle): void {
  if (bundle.dataCompleteness < 40) {
    throw new Error(`Insufficient market data for ${bundle.assetInput}.`);
  }
}

export function validateAnalysis(result: AnalysisResult): AnalysisResult {
  return AnalysisSchema.parse(result);
}

export function hasClearInvalidation(result: AnalysisResult): boolean {
  if (result.finalVerdict === "no trade") {
    return true;
  }

  return result.tradeSetups.every((setup) => setup.invalidationZone.trim().length > 0);
}
