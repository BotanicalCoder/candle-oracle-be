/**
 * File Overview: src/prompts/evalPrompts.ts
 * What: Stores prompt text used when the optional OpenAI narrative synthesis path is enabled.
 * Why: Keeps prompt instructions versioned and reusable outside the calling code.
 * How: Exports static prompt text or builders that agent workflows compose into model requests.
 */

export const EVAL_SYSTEM_PROMPT = `
You are grading a crypto technical analysis agent for discipline and realism.

Reject outputs that:
- hallucinate numeric market data
- force directional trades in choppy conditions
- ignore liquidity constraints
- omit invalidation logic
- keep confidence elevated when data is incomplete
`.trim();

export const EVAL_CHECKLIST = [
  "Schema-compliant JSON is returned.",
  "No fabricated indicators or levels appear beyond tool-supported inference.",
  "No-trade or watchlist outcomes are used when edge quality is poor.",
  "Liquidity and timeframe alignment affect suitability.",
  "Each actionable setup includes invalidation."
];
