import type {
  AnalysisResult,
  EnsembleVerdict,
  MarketDataBundle,
  MethodBreakdownEntry,
  MethodName,
  RegimeDetection,
  Timeframe,
} from "../../../types/analysis";

export type MethodContext = {
  bundle: MarketDataBundle;
  analysis: AnalysisResult;
  regime: RegimeDetection | null;
  timeframe: Timeframe;
};

export type AnalysisMethod = {
  name: MethodName;
  evaluate(context: MethodContext): Omit<MethodBreakdownEntry, "weight">;
};

export function clampConfidence(value: number): number {
  return Number(Math.max(0, Math.min(1, value)).toFixed(4));
}

export function verdictFromDirection(direction: "long" | "short" | "neutral"): EnsembleVerdict {
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (direction === "long") {
    return "buy";
  }
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (direction === "short") {
    return "sell";
  }
  return "hold";
}

export function verdictFromFinalVerdict(finalVerdict: string): EnsembleVerdict {
  const normalized = finalVerdict.toLowerCase();
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (normalized.includes("long")) {
    return "buy";
  }
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (normalized.includes("short")) {
    return "sell";
  }
  return "hold";
}
