/**
 * File Overview: src/types/eval.ts
 * Purpose: Defines shared TypeScript contracts used across the application.
 */

import type { FinalVerdict } from "./analysis";

export type EvalCase = {
  id: string;
  assetInput: string;
  caseType: string;
  description: string;
  expectedRules: string[];
  expectedAllowedVerdicts: FinalVerdict[];
  expectedDisallowedVerdicts: FinalVerdict[];
  expectedTradeSuitability: {
    scalp?: boolean;
    swing?: boolean;
    position?: boolean;
  };
  confidenceRange: {
    min: number;
    max: number;
  };
  convictionRange: {
    min: number;
    max: number;
  };
  notes: string;
};

export type EvalCaseResult = {
  id: string;
  passed: boolean;
  schemaValid: boolean;
  rulePassRate: number;
  score: number;
  messages: string[];
  verdict: FinalVerdict;
};

export type EvalRunResult = {
  mode: "single" | "specialist";
  passed: number;
  failed: number;
  averageScore: number;
  cases: EvalCaseResult[];
};
