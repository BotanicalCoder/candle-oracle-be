import { runCoordinatorDetailed } from "../../agents/coordinator";
import type { AnalysisReviewGateway } from "../../application/analysis/contracts";

export const coordinatorReviewGateway: AnalysisReviewGateway = {
  review(bundle, mode, scoreBreakdown, baseResult, sizingContext, runtimeOptions) {
    return runCoordinatorDetailed(bundle, mode, scoreBreakdown, baseResult, sizingContext, runtimeOptions);
  }
};
