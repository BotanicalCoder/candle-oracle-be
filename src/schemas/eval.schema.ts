/**
 * File Overview: src/schemas/eval.schema.ts
 * What: Defines schemas used to validate structured payloads at runtime.
 * Why: Protects system boundaries where external or AI-generated data must match an expected shape.
 * How: Declares reusable schema objects that parse, constrain, and normalize incoming payloads.
 */

import { z } from "zod";

import { FinalVerdictSchema } from "./analysis.schema";

export const EvalCaseSchema = z.object({
  id: z.string(),
  assetInput: z.string(),
  caseType: z.string(),
  description: z.string(),
  expectedRules: z.array(z.string()),
  expectedAllowedVerdicts: z.array(FinalVerdictSchema),
  expectedDisallowedVerdicts: z.array(FinalVerdictSchema),
  expectedTradeSuitability: z.object({
    scalp: z.boolean().optional(),
    swing: z.boolean().optional(),
    position: z.boolean().optional()
  }),
  confidenceRange: z.object({
    min: z.number().min(0).max(100),
    max: z.number().min(0).max(100)
  }),
  convictionRange: z.object({
    min: z.number().min(0).max(100),
    max: z.number().min(0).max(100)
  }),
  notes: z.string()
});

export const EvalSuiteSchema = z.array(EvalCaseSchema);
