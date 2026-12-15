/**
 * File Overview: src/agents/riskAgent.ts
 * What: Converts a setup into suitability decisions and a concrete risk plan.
 * Why: Setup quality is not enough if the downside profile is poor.
 */

import type {
  ConfluenceReport,
  MarketDataBundle,
  RegimeReport,
  RiskAppetite,
  RiskPlan,
  SpecialistNote,
  TradeSetup,
  TradeSuitability
} from "../types/analysis";
import { clampScore } from "../utils/scoring";

type RiskInputs = {
  confluence: ConfluenceReport;
  regime: RegimeReport;
  setup: TradeSetup | undefined;
  notionalUsd?: number;
  riskPct?: number;
  maxDailyLossUsd?: number;
  riskAppetite?: RiskAppetite;
};

type SizeImpactAssessment = {
  provided: boolean;
  participationPct: number | null;
  penalty: number;
  blockScalp: boolean;
  blockSwing: boolean;
  blockAll: boolean;
  note: string;
};

const DEFAULT_RISK_APPETITE: RiskAppetite = "balanced";

function normalizeRiskAppetite(value?: RiskAppetite): RiskAppetite {
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  return value === "conservative" || value === "aggressive" ? value : DEFAULT_RISK_APPETITE;
}

function parseZoneMidpoint(zone: string): number | null {
  const matches = zone.match(/-?\d+(?:\.\d+)?/g);
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (!matches || matches.length === 0) {
    return null;
  }

  const values = matches.map((value) => Number(value)).filter((value) => Number.isFinite(value));
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (values.length === 0) {
    return null;
  }

  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function assessSizeImpact(
  bundle: MarketDataBundle,
  notionalUsd: number | undefined,
  riskAppetite: RiskAppetite
): SizeImpactAssessment {
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const thresholdScale = riskAppetite === "conservative" ? 0.8 : riskAppetite === "aggressive" ? 1.2 : 1;
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const penaltyBias = riskAppetite === "conservative" ? 3 : riskAppetite === "aggressive" ? -2 : 0;

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (typeof notionalUsd !== "number" || !Number.isFinite(notionalUsd) || notionalUsd <= 0) {
    return {
      provided: false,
      participationPct: null,
      penalty: 0,
      blockScalp: false,
      blockSwing: false,
      blockAll: false,
      note: `No trade amount was provided, so size impact stayed neutral for a ${riskAppetite} risk posture.`
    };
  }

  const volume24hUsd = bundle.priceContext.volume24h;
  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (typeof volume24hUsd !== "number" || !Number.isFinite(volume24hUsd) || volume24hUsd <= 0) {
    return {
      provided: true,
      participationPct: null,
      penalty: Math.max(0, 4 + penaltyBias),
      blockScalp: false,
      blockSwing: false,
      blockAll: false,
      note: `Amount ${notionalUsd.toFixed(2)} USD was provided, but volume context is incomplete for a ${riskAppetite} risk posture.`
    };
  }

  const rawParticipationPct = (notionalUsd / volume24hUsd) * 100;
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const liquidityMultiplier =
    bundle.liquidity.liquidityScore >= 85
      ? 0.75
      : bundle.liquidity.liquidityScore >= 70
        ? 1
        : bundle.liquidity.liquidityScore >= 50
          ? 1.35
          : 1.8;
  const effectiveParticipationPct = rawParticipationPct * liquidityMultiplier;

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (effectiveParticipationPct <= 0.01 * thresholdScale) {
    return {
      provided: true,
      participationPct: effectiveParticipationPct,
      penalty: 0,
      blockScalp: false,
      blockSwing: false,
      blockAll: false,
      note: `Amount ${notionalUsd.toFixed(2)} USD is small relative to 24h volume for a ${riskAppetite} stance.`
    };
  }

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (effectiveParticipationPct <= 0.05 * thresholdScale) {
    return {
      provided: true,
      participationPct: effectiveParticipationPct,
      penalty: Math.max(0, 4 + penaltyBias),
      blockScalp: false,
      blockSwing: false,
      blockAll: false,
      note: `Amount ${notionalUsd.toFixed(2)} USD has moderate footprint relative to 24h volume.`
    };
  }

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (effectiveParticipationPct <= 0.12 * thresholdScale) {
    return {
      provided: true,
      participationPct: effectiveParticipationPct,
      penalty: Math.max(0, 10 + penaltyBias),
      blockScalp: true,
      blockSwing: false,
      blockAll: false,
      note: `Amount ${notionalUsd.toFixed(2)} USD is large enough to degrade intraday execution quality.`
    };
  }

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (effectiveParticipationPct <= 0.25 * thresholdScale) {
    return {
      provided: true,
      participationPct: effectiveParticipationPct,
      penalty: Math.max(0, 18 + penaltyBias),
      blockScalp: true,
      blockSwing: true,
      blockAll: false,
      note: `Amount ${notionalUsd.toFixed(2)} USD is high versus current liquidity.`
    };
  }

  return {
    provided: true,
    participationPct: effectiveParticipationPct,
    penalty: Math.max(0, 26 + penaltyBias),
    blockScalp: true,
    blockSwing: true,
    blockAll: true,
    note: `Amount ${notionalUsd.toFixed(2)} USD is excessive for the current liquidity profile.`
  };
}

function buildTradeSuitability(
  bundle: MarketDataBundle,
  confluence: ConfluenceReport,
  regime: RegimeReport,
  setupExists: boolean,
  sizeImpact: SizeImpactAssessment,
  riskAppetite: RiskAppetite
): TradeSuitability {
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const scalpLiquidityFloor = riskAppetite === "conservative" ? 75 : riskAppetite === "aggressive" ? 65 : 70;
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const scalpSpreadCap = riskAppetite === "conservative" ? 10 : riskAppetite === "aggressive" ? 15 : 12;
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const swingScoreFloor = riskAppetite === "conservative" ? 75 : riskAppetite === "aggressive" ? 65 : 70;
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const positionScoreFloor = riskAppetite === "conservative" ? 85 : riskAppetite === "aggressive" ? 75 : 80;
  // ( derive this decision flag and why to reuse the same rule consistently in later branches )
  const cleanLiquidity = bundle.liquidity.liquidityScore >= scalpLiquidityFloor && (bundle.liquidity.spreadBps ?? 999) <= scalpSpreadCap;
  // ( derive this decision flag and why to reuse the same rule consistently in later branches )
  const scalpSuitable =
    setupExists
    && cleanLiquidity
    && bundle.volatility.tradability !== "poor"
    && regime.marketRegime !== "low-liquidity"
    && regime.marketRegime !== "unclear"
    && sizeImpact.blockScalp === false
    && sizeImpact.blockAll === false;
  // ( derive this decision flag and why to reuse the same rule consistently in later branches )
  const swingSuitable =
    setupExists
    && confluence.totalScore >= swingScoreFloor
    && regime.marketRegime !== "low-liquidity"
    && sizeImpact.blockSwing === false
    && sizeImpact.blockAll === false;
  // ( derive this decision flag and why to reuse the same rule consistently in later branches )
  const positionSuitable =
    setupExists
    && confluence.totalScore >= positionScoreFloor
    && regime.marketRegime === "trending"
    && bundle.volatility.tradability !== "poor"
    && sizeImpact.blockAll === false;

  return {
    scalp: {
      suitable: scalpSuitable,
      rationale: scalpSuitable
        ? "Liquidity and setup quality are strong enough for an intraday execution window."
        : sizeImpact.blockScalp || sizeImpact.blockAll
          ? "Requested size is too large for clean intraday execution."
          : `Intraday execution is not clean enough for a ${riskAppetite} scalp profile.`
    },
    swing: {
      suitable: swingSuitable,
      rationale: swingSuitable
        ? "The setup has enough confluence and room for a higher-timeframe swing."
        : sizeImpact.blockSwing || sizeImpact.blockAll
          ? "Requested size is too large for acceptable swing execution."
          : `Swing conditions are not strong enough for a ${riskAppetite} risk posture after regime and confluence checks.`
    },
    position: {
      suitable: positionSuitable,
      rationale: positionSuitable
        ? "Trend and confluence are durable enough for a broader position trade."
        : sizeImpact.blockAll
          ? "Requested size is too large for the current liquidity profile."
          : `Higher timeframe durability is not strong enough for a ${riskAppetite} position profile.`
    }
  };
}

function buildRiskPlan(
  bundle: MarketDataBundle,
  setup: TradeSetup | undefined,
  notionalUsd?: number,
  riskPct = 1,
  maxDailyLossUsd?: number,
  riskAppetite: RiskAppetite = DEFAULT_RISK_APPETITE
): RiskPlan {
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const normalizedRiskPct = Number.isFinite(riskPct) && riskPct > 0 ? Number(riskPct.toFixed(2)) : 1;
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const normalizedMaxDailyLossUsd =
    typeof maxDailyLossUsd === "number" && Number.isFinite(maxDailyLossUsd) && maxDailyLossUsd > 0
      ? Number(maxDailyLossUsd.toFixed(2))
      : null;

  // ( evaluate this condition and why to route the decision flow toward the correct result )
  if (!setup) {
    return {
      riskPerTrade: `${normalizedRiskPct}%`,
      positionSize: null,
      maxLoss: null,
      // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
      riskWarning: typeof notionalUsd === "number" ? "normal" : "size_unspecified",
      notes: [`No setup passed the trade filters, so no concrete risk plan was produced for a ${riskAppetite} posture.`]
    };
  }

  const entry = parseZoneMidpoint(setup.entryZone);
  const stop = parseZoneMidpoint(setup.invalidationZone);
  const price = bundle.priceContext.lastPrice ?? entry ?? 0;
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const positionSize =
    typeof notionalUsd === "number" && notionalUsd > 0 && price > 0
      ? Number((notionalUsd / price).toFixed(6))
      : null;
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const stopDistancePct =
    entry !== null && stop !== null && entry > 0
      ? Math.abs((entry - stop) / entry) * 100
      : null;
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const maxLoss =
    typeof notionalUsd === "number" && notionalUsd > 0 && stopDistancePct !== null
      ? Number((notionalUsd * (stopDistancePct / 100)).toFixed(2))
      : null;

  // ( derive this decision flag and why to reuse the same rule consistently in later branches )
  const exceedsDailyLossCap = normalizedMaxDailyLossUsd !== null && maxLoss !== null && maxLoss > normalizedMaxDailyLossUsd;
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const riskWarning =
    bundle.volatility.volatilityRegime === "extreme"
      ? "abnormal_volatility"
      : exceedsDailyLossCap
        ? "overexposed"
      : stopDistancePct !== null && stopDistancePct < 0.35
        ? "tight_stop"
        : stopDistancePct !== null && stopDistancePct > 3.5
          ? "wide_stop"
          : typeof notionalUsd !== "number"
            ? "size_unspecified"
            : "normal";

  return {
    riskPerTrade: `${normalizedRiskPct}%`,
    positionSize,
    maxLoss,
    riskWarning,
    notes: [
      // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
      stopDistancePct === null ? "Stop distance could not be normalized from the generated setup." : `Stop distance is ${stopDistancePct.toFixed(2)}% from entry.`,
      `Configured risk target is ${normalizedRiskPct.toFixed(2)}% per trade.`,
      `Risk appetite is ${riskAppetite}.`,
      normalizedMaxDailyLossUsd === null
        ? "No max daily loss cap was configured."
        : `Configured max daily loss is ${normalizedMaxDailyLossUsd.toFixed(2)} USD.`,
      exceedsDailyLossCap
        ? "Estimated loss on this setup exceeds the configured max daily loss cap."
        : "Estimated loss stays within the configured max daily loss cap.",
      typeof notionalUsd === "number"
        ? `Requested notional is ${notionalUsd.toFixed(2)} USD.`
        : "No notional override was supplied, so size is shown as guidance only.",
      bundle.volatility.volatilityRegime === "extreme"
        ? "Volatility is abnormal, so even valid setups should be sized conservatively."
        : "Volatility is within a tradable range for defined risk."
    ]
  };
}

export function analyzeRisk(bundle: MarketDataBundle, input: RiskInputs): SpecialistNote & {
  tradeSuitability: TradeSuitability;
  setups: TradeSetup[];
  riskRewardQuality: number;
  riskPlan: RiskPlan;
} {
  const riskAppetite = normalizeRiskAppetite(input.riskAppetite);
  const sizeImpact = assessSizeImpact(bundle, input.notionalUsd, riskAppetite);
  const riskPlan = buildRiskPlan(
    bundle,
    input.setup,
    input.notionalUsd,
    input.riskPct,
    input.maxDailyLossUsd,
    riskAppetite
  );
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const setups =
    input.setup
    && input.regime.marketRegime !== "low-liquidity"
    && riskPlan.riskWarning !== "abnormal_volatility"
    && sizeImpact.blockAll === false
      ? [input.setup]
      : [];
  // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
  const rr = input.setup ? Number(input.setup.riskRewardEstimate.split("R")[0] ?? "0") : 0;
  const riskRewardQuality = clampScore(
    42
      + rr * 18
      + (input.confluence.totalScore - 60) * 0.35
      - sizeImpact.penalty
      // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
      + (riskAppetite === "aggressive" ? 3 : riskAppetite === "conservative" ? -4 : 0)
      // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
      - (riskPlan.riskWarning === "wide_stop" ? 10 : riskPlan.riskWarning === "tight_stop" ? 6 : 0)
      // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
      - (input.regime.marketRegime === "volatile" ? 8 : 0)
  );
  const tradeSuitability = buildTradeSuitability(
    bundle,
    input.confluence,
    input.regime,
    setups.length > 0,
    sizeImpact,
    riskAppetite
  );

  return {
    score: riskRewardQuality,
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    confidence: clampScore(bundle.dataCompleteness - (bundle.volatility.tradability === "poor" ? 20 : 10)),
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    directionBias:
      input.confluence.bias === "bullish"
        ? "long"
        : input.confluence.bias === "bearish"
          ? "short"
          : "neutral",
    // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
    summary:
      setups.length === 0
        ? "Risk controls block a trade even if some directional evidence exists."
        : `Risk is acceptable enough to keep the setup actionable for a ${riskAppetite} posture.`,
    details: [
      sizeImpact.note,
      `Risk warning: ${riskPlan.riskWarning}.`,
      // ( compare the available outcomes inline and why to choose the result that best matches the current signal )
      riskPlan.maxLoss === null ? "Estimated max loss: unavailable." : `Estimated max loss from the provided notional: ${riskPlan.maxLoss.toFixed(2)} USD.`,
      sizeImpact.participationPct == null
        ? "Estimated order footprint: unavailable."
        : `Estimated liquidity-adjusted order footprint: ${sizeImpact.participationPct.toFixed(4)}% of 24h volume.`
    ],
    tradeSuitability,
    setups,
    riskRewardQuality,
    riskPlan
  };
}
