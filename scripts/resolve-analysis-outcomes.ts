import { resolvePendingAnalysisOutcomes } from "../src/services/calibrationTracking";

const result = await resolvePendingAnalysisOutcomes();
console.log(JSON.stringify(result, null, 2));
