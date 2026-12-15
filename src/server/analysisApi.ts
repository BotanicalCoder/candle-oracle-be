import type { AnalyzeRequestInput } from "../application/analysis/contracts";
import { analyzePair as analyzePairFromPresentation, getHealthPayload, getStatusPayload } from "../presentation/http/analysisApi";

export type AnalyzeRequest = AnalyzeRequestInput;

export { getHealthPayload, getStatusPayload };

export async function analyzePair(body: AnalyzeRequest, context: { userId: number }) {
  return analyzePairFromPresentation(body, context);
}
