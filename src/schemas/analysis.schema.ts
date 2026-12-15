/**
 * File Overview: src/schemas/analysis.schema.ts
 * What: Defines schemas used to validate structured payloads at runtime.
 */

import { z } from "zod";

export const FinalVerdictSchema = z.enum([
  "strong long setup",
  "strong short setup",
  "moderate long setup",
  "moderate short setup",
  "range trade only",
  "watchlist only",
  "no trade"
]);

export const SourceNoteSchema = z.object({
  provider: z.string(),
  detail: z.string(),
  url: z.string().url().optional(),
  timestamp: z.string().optional()
});

export const TradeSuitabilityEntrySchema = z.object({
  suitable: z.boolean(),
  rationale: z.string()
});

export const TradeSetupSchema = z.object({
  setupType: z.string(),
  direction: z.enum(["long", "short", "neutral"]),
  rationale: z.string(),
  entryZone: z.string(),
  confirmationTrigger: z.string(),
  invalidationZone: z.string(),
  target1: z.string(),
  target2: z.string(),
  riskRewardEstimate: z.string(),
  timeframe: z.enum(["15m", "1h", "4h", "1d", "3d", "1w", "1M"]),
  setupQuality: z.number().min(0).max(100)
});

export const TradeExecutionGuideSchema = z.object({
  market: z.enum(["margin", "futures"]),
  stance: z.enum(["enter_now", "wait_for_trigger", "stand_aside"]),
  setupBias: z.enum(["long", "short", "neutral"]),
  marketCondition: z.string(),
  whenToEnter: z.string(),
  howToEnter: z.string(),
  orderPlan: z.array(z.string()),
  stopLossPlan: z.string(),
  takeProfitPlan: z.string(),
  howToExit: z.string(),
  beginnerChecklist: z.array(z.string()),
  leverageNote: z.string(),
  caution: z.string(),
});

const LevelZoneSchema = z.object({
  kind: z.enum(["support", "resistance", "liquidity"]),
  label: z.string(),
  low: z.number(),
  high: z.number(),
  score: z.number().min(0).max(100),
  touches: z.number().int().min(0)
});

const OpenAIConfirmationSchema = z.object({
  provider: z.enum(["openai", "local"]),
  model: z.string().nullable(),
  status: z.enum(["confirmed", "caution", "not_confirmed", "not_run"]),
  agreesWithVerdict: z.boolean().nullable(),
  agreesWithTradeSetups: z.boolean().nullable(),
  agreementScore: z.number().min(0).max(100).nullable(),
  summary: z.string(),
  cautions: z.array(z.string())
});

const RegimeDetectionSchema = z.object({
  regime: z.enum(["trending_up", "trending_down", "ranging", "high_volatility", "low_volatility"]),
  confidence: z.number().min(0).max(1),
  metrics: z.object({
    adx: z.number(),
    atr_pct: z.number(),
    bollinger_bandwidth: z.number(),
    realized_volatility_pct: z.number(),
    ema_spread_pct: z.number(),
    slope_pct: z.number()
  })
});

const MethodBreakdownEntrySchema = z.object({
  method: z.enum(["trend_following", "mean_reversion", "momentum", "volume_orderflow", "sentiment_news"]),
  verdict: z.enum(["buy", "sell", "hold"]),
  confidence: z.number().min(0).max(1),
  rationale: z.string(),
  weight: z.number()
});

const TimeframeBreakdownEntrySchema = z.object({
  timeframe: z.enum(["15m", "1h", "4h", "1d", "3d", "1w", "1M"]),
  ensemble_verdict: z.enum(["buy", "sell", "hold"]),
  conviction: z.enum(["high", "medium", "low"]),
  method_breakdown: z.array(MethodBreakdownEntrySchema)
});

const RiskAdjustedMetricsSchema = z.object({
  reward_risk_ratio: z.number().nullable(),
  max_drawdown_pct: z.number().nullable(),
  sharpe_like_ratio: z.number().nullable(),
  average_return_pct: z.number().nullable()
});

const DataQualityIssueSchema = z.object({
  flagged: z.literal(true),
  severity: z.enum(["degraded", "poor"]),
  reasons: z.array(z.string()),
  metrics: z.object({
    staleTimeframes: z.array(z.enum(["15m", "1h", "4h", "1d", "3d", "1w", "1M"])),
    missingCandles: z.number().int().min(0),
    duplicateCandles: z.number().int().min(0),
    abnormalGaps: z.number().int().min(0),
    invalidCandles: z.number().int().min(0),
    priceSpikeCount: z.number().int().min(0),
    volumeSpikeCount: z.number().int().min(0),
    dataCompleteness: z.number().min(0).max(100)
  })
});

export const AnalysisSchema = z.object({
  asset: z.string(),
  tickerOrPair: z.string(),
  summary: z.string(),
  marketRegime: z.enum(["trending", "ranging", "volatile", "low-liquidity", "unclear"]),
  higherTimeframeView: z.string(),
  midTimeframeView: z.string(),
  lowerTimeframeView: z.string(),
  structureAnalysis: z.string(),
  momentumAnalysis: z.string(),
  volumeAnalysis: z.string(),
  movingAverageAnalysis: z.string(),
  volatilityAnalysis: z.string(),
  keyLevels: z.object({
    supports: z.array(z.string()),
    resistances: z.array(z.string()),
    invalidationLevels: z.array(z.string())
  }),
  liquidityExecutionNotes: z.string(),
  dataQuality: z.object({
    status: z.enum(["good", "degraded", "poor"]),
    missingCandles: z.number().int().min(0),
    duplicateCandles: z.number().int().min(0),
    abnormalGaps: z.number().int().min(0),
    liquidityWarning: z.boolean(),
    notes: z.array(z.string())
  }),
  marketStructure: z.object({
    trend: z.enum(["bullish", "bearish", "sideways", "transitional"]),
    structure: z.enum(["higher_highs_higher_lows", "lower_highs_lower_lows", "range", "transition"]),
    emaAlignment: z.enum(["bullish", "bearish", "mixed"]),
    trendStrength: z.number().min(0).max(100),
    exhaustionRisk: z.enum(["low", "moderate", "high"])
  }),
  levelAnalysis: z.object({
    supportZones: z.array(LevelZoneSchema),
    resistanceZones: z.array(LevelZoneSchema),
    liquidityZones: z.array(LevelZoneSchema),
    nearestKeyLevel: z.number().nullable()
  }),
  indicatorSignals: z.object({
    momentum: z.enum(["bullish", "bearish", "neutral"]),
    volatility: z.enum(["expanding", "stable", "contracting"]),
    rsi: z.number().nullable(),
    macdSignal: z.enum(["bullish_cross", "bearish_cross", "bullish", "bearish", "flat"]),
    atr: z.number().nullable(),
    vwap: z.number().nullable(),
    divergence: z.enum(["bullish", "bearish", "none"]),
    indicatorScore: z.number().min(0).max(100)
  }),
  patternSignals: z.array(
    z.object({
      name: z.string(),
      confidence: z.number().min(0).max(100),
      locationQuality: z.enum(["near_support", "near_resistance", "mid_range", "breakout_area"]),
      status: z.enum(["developing", "confirmed", "invalidated"])
    })
  ),
  volumeValidation: z.object({
    volumeSignal: z.enum(["confirmed", "mixed", "weak"]),
    relativeVolume: z.number(),
    breakoutQuality: z.enum(["strong", "moderate", "weak"]),
    fakeoutRisk: z.enum(["low", "moderate", "high"]),
    obvConfirmation: z.enum(["positive", "negative", "neutral"]),
    score: z.number().min(0).max(100)
  }),
  regimeContext: z.object({
    marketRegime: z.enum(["trending", "ranging", "volatile", "low-liquidity", "unclear"]),
    preferredStrategy: z.enum(["breakout", "pullback_continuation", "range_bounce", "reversal", "none"]),
    avoid: z.array(z.string()),
    summary: z.string()
  }),
  confluence: z.object({
    trendScore: z.number().min(0).max(100),
    levelScore: z.number().min(0).max(100),
    momentumScore: z.number().min(0).max(100),
    volumeScore: z.number().min(0).max(100),
    patternScore: z.number().min(0).max(100),
    riskPenalty: z.number().min(0).max(100),
    totalScore: z.number().min(0).max(100),
    bias: z.enum(["bullish", "bearish", "neutral"]),
    shouldTrade: z.boolean(),
    summary: z.string()
  }),
  tradeSetups: z.array(TradeSetupSchema),
  tradeExecutionGuides: z.array(TradeExecutionGuideSchema).length(2),
  tradeSuitability: z.object({
    scalp: TradeSuitabilityEntrySchema,
    swing: TradeSuitabilityEntrySchema,
    position: TradeSuitabilityEntrySchema
  }),
  riskPlan: z.object({
    riskPerTrade: z.string(),
    positionSize: z.number().nullable(),
    maxLoss: z.number().nullable(),
    riskWarning: z.enum(["normal", "tight_stop", "wide_stop", "overexposed", "abnormal_volatility", "size_unspecified"]),
    notes: z.array(z.string())
  }),
  bestTimeframeRecommendation: z.enum(["15m", "1h", "4h", "1d", "3d", "1w", "1M", "no trade"]),
  confidenceScore: z.number().min(0).max(100),
  convictionScore: z.number().min(0).max(100),
  finalVerdict: FinalVerdictSchema,
  traderNote: z.string(),
  disclaimer: z.string(),
  sourceNotes: z.array(SourceNoteSchema),
  openAIConfirmation: OpenAIConfirmationSchema,
  scoreBreakdown: z.object({
    marketStructure: z.number().min(0).max(100),
    momentumAlignment: z.number().min(0).max(100),
    volumeConfirmation: z.number().min(0).max(100),
    multiTimeframeAlignment: z.number().min(0).max(100),
    volatilityExecutionQuality: z.number().min(0).max(100),
    riskRewardQuality: z.number().min(0).max(100),
    totalScore: z.number().min(0).max(100),
    dominantDirection: z.enum(["long", "short", "neutral"])
  }),
  regime: RegimeDetectionSchema.optional(),
  ensemble_verdict: z.enum(["buy", "sell", "hold"]).optional(),
  conviction: z.enum(["high", "medium", "low"]).optional(),
  method_breakdown: z.array(MethodBreakdownEntrySchema).optional(),
  timeframe_alignment: z.number().min(0).max(1).optional(),
  timeframe_breakdown: z.array(TimeframeBreakdownEntrySchema).optional(),
  confidence_calibrated: z.number().min(0).max(1).nullable().optional(),
  risk_adjusted: RiskAdjustedMetricsSchema.optional(),
  explanation: z.string().optional(),
  orchestrator_version: z.string().optional(),
  data_quality_issue: DataQualityIssueSchema.optional()
});

export const AnalysisJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    asset: { type: "string" },
    tickerOrPair: { type: "string" },
    summary: { type: "string" },
    marketRegime: {
      type: "string",
      enum: ["trending", "ranging", "volatile", "low-liquidity", "unclear"]
    },
    higherTimeframeView: { type: "string" },
    midTimeframeView: { type: "string" },
    lowerTimeframeView: { type: "string" },
    structureAnalysis: { type: "string" },
    momentumAnalysis: { type: "string" },
    volumeAnalysis: { type: "string" },
    movingAverageAnalysis: { type: "string" },
    volatilityAnalysis: { type: "string" },
    keyLevels: {
      type: "object",
      additionalProperties: false,
      properties: {
        supports: { type: "array", items: { type: "string" } },
        resistances: { type: "array", items: { type: "string" } },
        invalidationLevels: { type: "array", items: { type: "string" } }
      },
      required: ["supports", "resistances", "invalidationLevels"]
    },
    liquidityExecutionNotes: { type: "string" },
    dataQuality: {
      type: "object",
      additionalProperties: false,
      properties: {
        status: { type: "string", enum: ["good", "degraded", "poor"] },
        missingCandles: { type: "number" },
        duplicateCandles: { type: "number" },
        abnormalGaps: { type: "number" },
        liquidityWarning: { type: "boolean" },
        notes: { type: "array", items: { type: "string" } }
      },
      required: ["status", "missingCandles", "duplicateCandles", "abnormalGaps", "liquidityWarning", "notes"]
    },
    marketStructure: {
      type: "object",
      additionalProperties: false,
      properties: {
        trend: { type: "string", enum: ["bullish", "bearish", "sideways", "transitional"] },
        structure: { type: "string", enum: ["higher_highs_higher_lows", "lower_highs_lower_lows", "range", "transition"] },
        emaAlignment: { type: "string", enum: ["bullish", "bearish", "mixed"] },
        trendStrength: { type: "number" },
        exhaustionRisk: { type: "string", enum: ["low", "moderate", "high"] }
      },
      required: ["trend", "structure", "emaAlignment", "trendStrength", "exhaustionRisk"]
    },
    levelAnalysis: {
      type: "object",
      additionalProperties: false,
      properties: {
        supportZones: { type: "array", items: { type: "object" } },
        resistanceZones: { type: "array", items: { type: "object" } },
        liquidityZones: { type: "array", items: { type: "object" } },
        nearestKeyLevel: { type: ["number", "null"] }
      },
      required: ["supportZones", "resistanceZones", "liquidityZones", "nearestKeyLevel"]
    },
    indicatorSignals: {
      type: "object",
      additionalProperties: false,
      properties: {
        momentum: { type: "string", enum: ["bullish", "bearish", "neutral"] },
        volatility: { type: "string", enum: ["expanding", "stable", "contracting"] },
        rsi: { type: ["number", "null"] },
        macdSignal: { type: "string", enum: ["bullish_cross", "bearish_cross", "bullish", "bearish", "flat"] },
        atr: { type: ["number", "null"] },
        vwap: { type: ["number", "null"] },
        divergence: { type: "string", enum: ["bullish", "bearish", "none"] },
        indicatorScore: { type: "number" }
      },
      required: ["momentum", "volatility", "rsi", "macdSignal", "atr", "vwap", "divergence", "indicatorScore"]
    },
    patternSignals: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          name: { type: "string" },
          confidence: { type: "number" },
          locationQuality: { type: "string", enum: ["near_support", "near_resistance", "mid_range", "breakout_area"] },
          status: { type: "string", enum: ["developing", "confirmed", "invalidated"] }
        },
        required: ["name", "confidence", "locationQuality", "status"]
      }
    },
    volumeValidation: {
      type: "object",
      additionalProperties: false,
      properties: {
        volumeSignal: { type: "string", enum: ["confirmed", "mixed", "weak"] },
        relativeVolume: { type: "number" },
        breakoutQuality: { type: "string", enum: ["strong", "moderate", "weak"] },
        fakeoutRisk: { type: "string", enum: ["low", "moderate", "high"] },
        obvConfirmation: { type: "string", enum: ["positive", "negative", "neutral"] },
        score: { type: "number" }
      },
      required: ["volumeSignal", "relativeVolume", "breakoutQuality", "fakeoutRisk", "obvConfirmation", "score"]
    },
    regimeContext: {
      type: "object",
      additionalProperties: false,
      properties: {
        marketRegime: { type: "string", enum: ["trending", "ranging", "volatile", "low-liquidity", "unclear"] },
        preferredStrategy: { type: "string", enum: ["breakout", "pullback_continuation", "range_bounce", "reversal", "none"] },
        avoid: { type: "array", items: { type: "string" } },
        summary: { type: "string" }
      },
      required: ["marketRegime", "preferredStrategy", "avoid", "summary"]
    },
    confluence: {
      type: "object",
      additionalProperties: false,
      properties: {
        trendScore: { type: "number" },
        levelScore: { type: "number" },
        momentumScore: { type: "number" },
        volumeScore: { type: "number" },
        patternScore: { type: "number" },
        riskPenalty: { type: "number" },
        totalScore: { type: "number" },
        bias: { type: "string", enum: ["bullish", "bearish", "neutral"] },
        shouldTrade: { type: "boolean" },
        summary: { type: "string" }
      },
      required: ["trendScore", "levelScore", "momentumScore", "volumeScore", "patternScore", "riskPenalty", "totalScore", "bias", "shouldTrade", "summary"]
    },
    tradeSetups: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          setupType: { type: "string" },
          direction: { type: "string", enum: ["long", "short", "neutral"] },
          rationale: { type: "string" },
          entryZone: { type: "string" },
          confirmationTrigger: { type: "string" },
          invalidationZone: { type: "string" },
          target1: { type: "string" },
          target2: { type: "string" },
          riskRewardEstimate: { type: "string" },
          timeframe: { type: "string", enum: ["15m", "1h", "4h", "1d", "3d", "1w", "1M"] },
          setupQuality: { type: "number" }
        },
        required: [
          "setupType",
          "direction",
          "rationale",
          "entryZone",
          "confirmationTrigger",
          "invalidationZone",
          "target1",
          "target2",
          "riskRewardEstimate",
          "timeframe",
          "setupQuality"
        ]
      }
    },
    tradeExecutionGuides: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          market: { type: "string", enum: ["margin", "futures"] },
          stance: { type: "string", enum: ["enter_now", "wait_for_trigger", "stand_aside"] },
          setupBias: { type: "string", enum: ["long", "short", "neutral"] },
          marketCondition: { type: "string" },
          whenToEnter: { type: "string" },
          howToEnter: { type: "string" },
          orderPlan: { type: "array", items: { type: "string" } },
          stopLossPlan: { type: "string" },
          takeProfitPlan: { type: "string" },
          howToExit: { type: "string" },
          beginnerChecklist: { type: "array", items: { type: "string" } },
          leverageNote: { type: "string" },
          caution: { type: "string" }
        },
        required: [
          "market",
          "stance",
          "setupBias",
          "marketCondition",
          "whenToEnter",
          "howToEnter",
          "orderPlan",
          "stopLossPlan",
          "takeProfitPlan",
          "howToExit",
          "beginnerChecklist",
          "leverageNote",
          "caution"
        ]
      }
    },
    tradeSuitability: {
      type: "object",
      additionalProperties: false,
      properties: {
        scalp: {
          type: "object",
          additionalProperties: false,
          properties: { suitable: { type: "boolean" }, rationale: { type: "string" } },
          required: ["suitable", "rationale"]
        },
        swing: {
          type: "object",
          additionalProperties: false,
          properties: { suitable: { type: "boolean" }, rationale: { type: "string" } },
          required: ["suitable", "rationale"]
        },
        position: {
          type: "object",
          additionalProperties: false,
          properties: { suitable: { type: "boolean" }, rationale: { type: "string" } },
          required: ["suitable", "rationale"]
        }
      },
      required: ["scalp", "swing", "position"]
    },
    riskPlan: {
      type: "object",
      additionalProperties: false,
      properties: {
        riskPerTrade: { type: "string" },
        positionSize: { type: ["number", "null"] },
        maxLoss: { type: ["number", "null"] },
        riskWarning: { type: "string", enum: ["normal", "tight_stop", "wide_stop", "overexposed", "abnormal_volatility", "size_unspecified"] },
        notes: { type: "array", items: { type: "string" } }
      },
      required: ["riskPerTrade", "positionSize", "maxLoss", "riskWarning", "notes"]
    },
    bestTimeframeRecommendation: { type: "string", enum: ["15m", "1h", "4h", "1d", "3d", "1w", "1M", "no trade"] },
    confidenceScore: { type: "number" },
    convictionScore: { type: "number" },
    finalVerdict: {
      type: "string",
      enum: ["strong long setup", "strong short setup", "moderate long setup", "moderate short setup", "range trade only", "watchlist only", "no trade"]
    },
    traderNote: { type: "string" },
    disclaimer: { type: "string" },
    sourceNotes: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          provider: { type: "string" },
          detail: { type: "string" },
          url: { type: "string" },
          timestamp: { type: "string" }
        },
        required: ["provider", "detail"]
      }
    },
    openAIConfirmation: {
      type: "object",
      additionalProperties: false,
      properties: {
        provider: { type: "string", enum: ["openai", "local"] },
        model: { type: ["string", "null"] },
        status: { type: "string", enum: ["confirmed", "caution", "not_confirmed", "not_run"] },
        agreesWithVerdict: { type: ["boolean", "null"] },
        agreesWithTradeSetups: { type: ["boolean", "null"] },
        agreementScore: { type: ["number", "null"] },
        summary: { type: "string" },
        cautions: { type: "array", items: { type: "string" } }
      },
      required: [
        "provider",
        "model",
        "status",
        "agreesWithVerdict",
        "agreesWithTradeSetups",
        "agreementScore",
        "summary",
        "cautions"
      ]
    },
    scoreBreakdown: {
      type: "object",
      additionalProperties: false,
      properties: {
        marketStructure: { type: "number" },
        momentumAlignment: { type: "number" },
        volumeConfirmation: { type: "number" },
        multiTimeframeAlignment: { type: "number" },
        volatilityExecutionQuality: { type: "number" },
        riskRewardQuality: { type: "number" },
        totalScore: { type: "number" },
        dominantDirection: { type: "string", enum: ["long", "short", "neutral"] }
      },
      required: [
        "marketStructure",
        "momentumAlignment",
        "volumeConfirmation",
        "multiTimeframeAlignment",
        "volatilityExecutionQuality",
        "riskRewardQuality",
        "totalScore",
        "dominantDirection"
      ]
    },
    regime: { type: "object" },
    ensemble_verdict: { type: "string", enum: ["buy", "sell", "hold"] },
    conviction: { type: "string", enum: ["high", "medium", "low"] },
    method_breakdown: { type: "array", items: { type: "object" } },
    timeframe_alignment: { type: "number" },
    timeframe_breakdown: { type: "array", items: { type: "object" } },
    confidence_calibrated: { type: ["number", "null"] },
    risk_adjusted: {
      type: "object",
      additionalProperties: false,
      properties: {
        reward_risk_ratio: { type: ["number", "null"] },
        max_drawdown_pct: { type: ["number", "null"] },
        sharpe_like_ratio: { type: ["number", "null"] },
        average_return_pct: { type: ["number", "null"] }
      },
      required: ["reward_risk_ratio", "max_drawdown_pct", "sharpe_like_ratio", "average_return_pct"]
    },
    explanation: { type: "string" },
    orchestrator_version: { type: "string" },
    data_quality_issue: {
      type: "object",
      additionalProperties: false,
      properties: {
        flagged: { type: "boolean", enum: [true] },
        severity: { type: "string", enum: ["degraded", "poor"] },
        reasons: { type: "array", items: { type: "string" } },
        metrics: {
          type: "object",
          additionalProperties: false,
          properties: {
            staleTimeframes: { type: "array", items: { type: "string", enum: ["15m", "1h", "4h", "1d", "3d", "1w", "1M"] } },
            missingCandles: { type: "number" },
            duplicateCandles: { type: "number" },
            abnormalGaps: { type: "number" },
            invalidCandles: { type: "number" },
            priceSpikeCount: { type: "number" },
            volumeSpikeCount: { type: "number" },
            dataCompleteness: { type: "number" }
          },
          required: [
            "staleTimeframes",
            "missingCandles",
            "duplicateCandles",
            "abnormalGaps",
            "invalidCandles",
            "priceSpikeCount",
            "volumeSpikeCount",
            "dataCompleteness"
          ]
        }
      },
      required: ["flagged", "severity", "reasons", "metrics"]
    }
  },
  required: [
    "asset",
    "tickerOrPair",
    "summary",
    "marketRegime",
    "higherTimeframeView",
    "midTimeframeView",
    "lowerTimeframeView",
    "structureAnalysis",
    "momentumAnalysis",
    "volumeAnalysis",
    "movingAverageAnalysis",
    "volatilityAnalysis",
    "keyLevels",
    "liquidityExecutionNotes",
    "dataQuality",
    "marketStructure",
    "levelAnalysis",
    "indicatorSignals",
    "patternSignals",
    "volumeValidation",
    "regimeContext",
    "confluence",
    "tradeSetups",
    "tradeExecutionGuides",
    "tradeSuitability",
    "riskPlan",
    "bestTimeframeRecommendation",
    "confidenceScore",
    "convictionScore",
    "finalVerdict",
    "traderNote",
    "disclaimer",
    "sourceNotes",
    "openAIConfirmation",
    "scoreBreakdown"
  ]
} as const;
