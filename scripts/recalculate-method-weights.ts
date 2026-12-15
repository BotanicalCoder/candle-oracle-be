import { recalculateAdaptiveMethodWeights } from "../src/services/adaptiveMethodWeights";

const result = await recalculateAdaptiveMethodWeights();
console.log(JSON.stringify(result, null, 2));
