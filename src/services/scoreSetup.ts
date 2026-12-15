/**
 * File Overview: src/services/scoreSetup.ts
 * What: Converts the richer workflow outputs into the stable legacy score breakdown.
 * Why: Existing callers and reports still rely on this compact score shape.
 */

import type {
  ConfluenceReport,
  DataQualityReport,
  Direction,
  IndicatorReport,
  RegimeReport,
  SpecialistNote,
  SetupScoreBreakdown,
  StructureReport,
  VolumeValidationReport
} from "../types/analysis";
import { clampScore, computeWeightedSetupScore } from "../utils/scoring";

function dominantDirectionFromBias(bias: ConfluenceReport["bias"]): Direction {
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (bias === "bullish") {
    return "long";
  }
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (bias === "bearish") {
    return "short";
  }
  return "neutral";
}

export function scoreSetupFromWorkflow(input: {
  dataQuality: DataQualityReport;
  structure: StructureReport;
  indicators: IndicatorReport;
  volumeValidation: VolumeValidationReport;
  regime: RegimeReport;
  confluence: ConfluenceReport;
  multiTimeframe: SpecialistNote;
  riskRewardQuality: number;
}): SetupScoreBreakdown {
  const volatilityExecutionQuality = clampScore(
    70
      // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
      - (input.dataQuality.status === "poor" ? 32 : input.dataQuality.status === "degraded" ? 14 : 0)
      // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
      - (input.regime.marketRegime === "low-liquidity" ? 22 : 0)
      // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
      - (input.regime.marketRegime === "volatile" ? 10 : 0)
  );
  const multiTimeframeAlignment = clampScore(
    input.multiTimeframe.score
      // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
      - (input.regime.marketRegime === "ranging" ? 6 : 0)
      // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
      - (input.indicators.momentum === "neutral" ? 6 : 0)
  );

  return computeWeightedSetupScore({
    marketStructure: input.structure.trendStrength,
    momentumAlignment: input.indicators.indicatorScore,
    volumeConfirmation: input.volumeValidation.score,
    multiTimeframeAlignment,
    volatilityExecutionQuality,
    riskRewardQuality: input.riskRewardQuality,
    dominantDirection: dominantDirectionFromBias(input.confluence.bias)
  });
}
