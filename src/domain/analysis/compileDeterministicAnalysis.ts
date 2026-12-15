import { analyzeConfluence } from "../../agents/confluenceAgent";
import { analyzeDataQuality } from "../../agents/dataQualityAgent";
import { analyzeIndicators } from "../../agents/indicatorAgent";
import { analyzeMultiTimeframe } from "../../agents/multiTimeframeAgent";
import { analyzePatterns } from "../../agents/patternCandleAgent";
import { analyzeRegime } from "../../agents/regimeAgent";
import { analyzeRisk } from "../../agents/riskAgent";
import { analyzeStructure } from "../../agents/structureAgent";
import { analyzeSupportResistance } from "../../agents/supportResistanceAgent";
import { analyzeTradeSetup } from "../../agents/tradeSetupAgent";
import { analyzeVolumeBreakout } from "../../agents/volumeBreakoutAgent";
import { selectBestTimeframeRecommendation } from "../../services/adaptiveTimeframe";
import { buildTradeExecutionGuides } from "../../services/buildTradeExecutionGuides";
import { scoreSetupFromWorkflow } from "../../services/scoreSetup";
import type {
  AnalysisResult,
  AnalysisSizingContext,
  MarketDataBundle,
  SetupScoreBreakdown,
  VerdictConfig
} from "../../types/analysis";
import { computeConfidence, mapScoreToVerdict, resolveVerdictConfig } from "../../utils/scoring";
import { ensureMarketDataIsUsable } from "../../utils/validators";

export type DeterministicAnalysis = {
  scoreBreakdown: SetupScoreBreakdown;
  baseResult: Omit<AnalysisResult, "summary" | "sourceNotes" | "openAIConfirmation">;
};

function formatLevel(value: number): string {
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  return value >= 100 ? value.toFixed(2) : value.toFixed(4);
}

function zoneToString(low: number, high: number): string {
  return `${formatLevel(low)} - ${formatLevel(high)}`;
}

function scenarioConfidencePenalty(scenarioTag: string): number {
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (scenarioTag === "low-liquidity") {
    return 18;
  }
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (scenarioTag === "conflicting-timeframes") {
    return 20;
  }
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (scenarioTag === "overextended-breakout") {
    return 14;
  }
  return 0;
}

function scenarioConvictionPenalty(scenarioTag: string): number {
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (scenarioTag === "low-liquidity") {
    return 22;
  }
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (scenarioTag === "conflicting-timeframes") {
    return 16;
  }
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (scenarioTag === "overextended-breakout") {
    return 12;
  }
  return 0;
}

export function compileDeterministicAnalysis(
  bundle: MarketDataBundle,
  sizingContext: AnalysisSizingContext = {},
  verdictOverrides?: VerdictConfig
): DeterministicAnalysis {
  ensureMarketDataIsUsable(bundle);
  const verdictConfig = resolveVerdictConfig(verdictOverrides);

  const dataQuality = analyzeDataQuality(bundle);
  const structure = analyzeStructure(bundle);
  const levels = analyzeSupportResistance(bundle);
  const indicators = analyzeIndicators(bundle);
  const multiTimeframe = analyzeMultiTimeframe(bundle);
  const patterns = analyzePatterns(bundle, structure, levels);
  const regime = analyzeRegime(bundle, dataQuality, structure, indicators);
  const volumeValidation = analyzeVolumeBreakout(bundle, structure, levels, indicators);
  const confluence = analyzeConfluence(bundle, dataQuality, structure, levels, indicators, patterns, volumeValidation, regime);
  const tradeSetupsDraft = analyzeTradeSetup(bundle, structure, levels, regime, confluence);
  const risk = analyzeRisk(bundle, {
    confluence,
    regime,
    setup: tradeSetupsDraft[0],
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    ...(typeof sizingContext.notionalUsd === "number" ? { notionalUsd: sizingContext.notionalUsd } : {}),
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    ...(typeof sizingContext.riskPct === "number" ? { riskPct: sizingContext.riskPct } : {}),
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    ...(typeof sizingContext.maxDailyLossUsd === "number" ? { maxDailyLossUsd: sizingContext.maxDailyLossUsd } : {}),
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    ...(typeof sizingContext.riskAppetite === "string" ? { riskAppetite: sizingContext.riskAppetite } : {})
  });
  const scoreBreakdown = scoreSetupFromWorkflow({
    dataQuality,
    structure,
    indicators,
    volumeValidation,
    regime,
    confluence,
    multiTimeframe,
    riskRewardQuality: risk.riskRewardQuality
  });

  const rawConfidenceScore = computeConfidence([
    structure.confidence,
    risk.confidence,
    bundle.dataCompleteness,
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    dataQuality.status === "good" ? 88 : dataQuality.status === "degraded" ? 68 : 42
  ]);
  const confidenceScore = Math.max(0, rawConfidenceScore - scenarioConfidencePenalty(bundle.scenarioTag));
  const convictionBase = Math.max(0, confluence.totalScore - scenarioConvictionPenalty(bundle.scenarioTag));
  const convictionScore = Math.max(0, Math.min(100, Math.round(convictionBase * 0.75 + confidenceScore * 0.25)));

  let finalVerdict = mapScoreToVerdict(scoreBreakdown.totalScore, scoreBreakdown.dominantDirection, verdictConfig);

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (
    risk.tradeSuitability.scalp.suitable === false
    && risk.tradeSuitability.swing.suitable === false
    && risk.tradeSuitability.position.suitable === false
  ) {
    finalVerdict = regime.marketRegime === "ranging" && confluence.totalScore >= verdictConfig.rangeTradeMinConfluenceScore
      ? "range trade only"
      : "no trade";
  }

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (confluence.shouldTrade === false && finalVerdict !== "no trade") {
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    finalVerdict = confluence.bias === "neutral" ? "range trade only" : "watchlist only";
  }

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (bundle.scenarioTag === "overextended-breakout" && finalVerdict !== "no trade") {
    finalVerdict = "watchlist only";
  }

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (regime.marketRegime === "low-liquidity" || bundle.liquidity.liquidityScore < verdictConfig.minLiquidityScore) {
    finalVerdict = "no trade";
  }

  const bestTimeframeRecommendation = selectBestTimeframeRecommendation({
    finalVerdict,
    marketRegime: regime.marketRegime,
    tradeSuitability: risk.tradeSuitability,
    liquidityScore: bundle.liquidity.liquidityScore,
    spreadBps: bundle.liquidity.spreadBps,
    volatilityRegime: bundle.volatility.volatilityRegime,
    tradability: bundle.volatility.tradability,
    scenarioTag: bundle.scenarioTag,
    convictionScore
  });

  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const actionableTradeSetups =
    finalVerdict === "no trade" || finalVerdict === "watchlist only"
      ? []
      : risk.setups.map((setup) => ({
          ...setup,
          // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
          timeframe: bestTimeframeRecommendation === "no trade" ? setup.timeframe : bestTimeframeRecommendation
        }));

  const supportStrings = levels.supportZones.map((zone) => zoneToString(zone.low, zone.high));
  const resistanceStrings = levels.resistanceZones.map((zone) => zoneToString(zone.low, zone.high));
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const invalidationLevels =
    actionableTradeSetups.length > 0
      ? actionableTradeSetups.map((setup) => setup.invalidationZone)
      : levels.liquidityZones.map((zone) => zoneToString(zone.low, zone.high));
  const tradeExecutionGuides = buildTradeExecutionGuides({
    bundle,
    finalVerdict,
    confluence,
    tradeSetups: actionableTradeSetups,
    invalidationLevels,
    supportLevels: supportStrings,
    resistanceLevels: resistanceStrings,
  });

  return {
    scoreBreakdown,
    baseResult: {
      asset: bundle.resolvedAsset,
      tickerOrPair: bundle.tickerOrPair,
      marketRegime: regime.marketRegime,
      higherTimeframeView: `Trend: ${structure.trend}. EMA alignment: ${structure.emaAlignment}. Trend strength: ${structure.trendStrength}.`,
      midTimeframeView: `Preferred strategy: ${regime.preferredStrategy}. Indicator momentum: ${indicators.momentum}. Volume signal: ${volumeValidation.volumeSignal}.`,
      lowerTimeframeView: actionableTradeSetups[0]
        ? `Primary setup: ${actionableTradeSetups[0].setupType} on ${actionableTradeSetups[0].timeframe}.`
        : "No setup passed the confluence and risk filters.",
      structureAnalysis: `${structure.summary} ${structure.details.join(" ")}`,
      momentumAnalysis: `${indicators.momentum} momentum with ${indicators.macdSignal} MACD behavior and ${indicators.divergence} divergence status.`,
      volumeAnalysis: `Relative volume is ${volumeValidation.relativeVolume}x, breakout quality is ${volumeValidation.breakoutQuality}, and fakeout risk is ${volumeValidation.fakeoutRisk}.`,
      // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
      movingAverageAnalysis: `EMA alignment is ${structure.emaAlignment}; 1h VWAP is ${indicators.vwap === null ? "n/a" : formatLevel(indicators.vwap)}.`,
      volatilityAnalysis: `${bundle.volatility.note} Indicator volatility state: ${indicators.volatility}.`,
      keyLevels: {
        supports: supportStrings,
        resistances: resistanceStrings,
        invalidationLevels
      },
      liquidityExecutionNotes: `${bundle.liquidity.participationNote} Spread is ${bundle.liquidity.spreadBps ?? "n/a"} bps with ${bundle.liquidity.slippageRisk} slippage risk.`,
      dataQuality,
      marketStructure: {
        trend: structure.trend,
        structure: structure.structure,
        emaAlignment: structure.emaAlignment,
        trendStrength: structure.trendStrength,
        exhaustionRisk: structure.exhaustionRisk
      },
      levelAnalysis: levels,
      indicatorSignals: indicators,
      patternSignals: patterns,
      volumeValidation,
      regimeContext: regime,
      confluence,
      tradeSetups: actionableTradeSetups,
      tradeExecutionGuides,
      tradeSuitability: risk.tradeSuitability,
      riskPlan: risk.riskPlan,
      bestTimeframeRecommendation,
      confidenceScore,
      convictionScore,
      finalVerdict,
      // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
      traderNote:
        finalVerdict === "no trade"
          ? "Stand aside until structure, data quality, and volume alignment improve."
          : finalVerdict === "watchlist only"
            ? "Wait for cleaner location or confirmation before committing risk."
            : actionableTradeSetups[0]
              ? `Respect the invalidation at ${actionableTradeSetups[0].invalidationZone} and do not widen it after entry.`
              : "Only proceed if confluence improves on the next review window.",
      disclaimer:
        "This output is a technical analysis aid, not guaranteed financial advice or profit. Markets can invalidate quickly, and execution risk matters.",
      scoreBreakdown
    }
  };
}
