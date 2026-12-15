/**
 * File Overview: src/data-access/analysisStore.ts
 * What: Persists completed analysis runs and raw model payloads through Sequelize on Postgres.
 */

import {
  DataTypes,
  Op,
  col,
  fn,
  literal,
  where as sequelizeWhere,
  type InferAttributes,
  type WhereOptions,
} from 'sequelize';

import { config } from '../config';
import { ensureDatabaseConnection, getDatabase } from './database';
import { addColumnIfMissing, addIndexIfMissing } from './schemaUtils';
import { AnalysisRunModel } from '../entities/sequelize';
import type {
  AnalysisFilterSnapshot,
  AnalysisHistoryEntry,
  AnalysisMode,
  AnalysisResult,
  AnalysisTrace,
  ConvictionLevel,
  EnsembleVerdict,
  AssetMarket,
  FinalVerdict,
  HistoricalRange,
  MethodBreakdownEntry,
  OpenAIConfirmation,
  RegimeDetection,
  RiskAdjustedMetrics,
  RiskAppetite,
  TimeframeBreakdownEntry,
  UserAnalysisComment,
  VerdictConfig,
} from '../types/analysis';

type PersistAnalysisRecordInput = {
  userId: number;
  pair: string;
  marketType: AssetMarket;
  mode: AnalysisMode;
  notionalUsd: number | null;
  riskPct: number;
  maxDailyLossUsd: number | null;
  riskAppetite: RiskAppetite;
  enableNewsContext: boolean;
  filters: AnalysisFilterSnapshot;
  verdictConfig?: VerdictConfig;
  analysis: AnalysisResult;
  trace: AnalysisTrace;
};

export type CalibrationHistoryRecord = {
  id: number;
  createdAt: string;
  pair: string;
  finalVerdict: string;
  confidenceScore: number;
  regime: RegimeDetection | null;
  ensembleVerdict: EnsembleVerdict | null;
  conviction: ConvictionLevel | null;
  methodBreakdown: MethodBreakdownEntry[] | null;
  resolved: boolean;
  outcome: 'win' | 'loss' | 'flat' | null;
  realizedReturnPct: number | null;
  maxAdverseExcursionPct: number | null;
  maxFavorableExcursionPct: number | null;
  resolvedAt: string | null;
};

export type PendingOutcomeRecord = {
  id: number;
  createdAt: Date;
  pair: string;
  marketType: AssetMarket;
  finalVerdict: string;
  ensembleVerdict: EnsembleVerdict | null;
  analysisData: AnalysisResult | null;
};

type ListAnalysisHistoryOptions = {
  userId?: number;
  limit?: number;
  includeRawResponse?: boolean;
  pairSearch?: string;
  marketType?: AssetMarket;
  mode?: AnalysisMode;
  riskAppetite?: RiskAppetite;
  historyRange?: HistoricalRange;
  enableNewsContext?: boolean;
  finalVerdict?: FinalVerdict;
  openAIConfirmationStatus?: OpenAIConfirmation['status'];
  createdFrom?: Date;
  createdTo?: Date;
};

let initialized = false;
let syncPromise: Promise<void> | null = null;
let evolutionPromise: Promise<void> | null = null;

export async function ensureAnalysisStoreReady(): Promise<void> {
  await ensureStoreReady();
}

function sanitizeJson<T>(value: T): T {
  return JSON.parse(
    JSON.stringify(value, (_key, nestedValue) => {
      if (typeof nestedValue === 'bigint') {
        return nestedValue.toString();
      }

      if (nestedValue instanceof Error) {
        return {
          name: nestedValue.name,
          message: nestedValue.message,
          stack: nestedValue.stack,
        };
      }

      return nestedValue;
    }),
  ) as T;
}

function toIsoTimestamp(value: unknown): string {
  if (value instanceof Date) {
    return value.toISOString();
  }

  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = new Date(value);

    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
  }

  return new Date(0).toISOString();
}

function isAnalysisFilterSnapshot(
  value: unknown,
): value is AnalysisFilterSnapshot {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const item = value as Partial<AnalysisFilterSnapshot>;
  return (
    (item.marketType === 'crypto' || item.marketType === 'forex') &&
    (item.mode === 'single' || item.mode === 'specialist') &&
    (item.historyRange === '30d' ||
      item.historyRange === '90d' ||
      item.historyRange === '180d') &&
    (item.startDate === null || typeof item.startDate === 'string') &&
    (item.endDate === null || typeof item.endDate === 'string') &&
    (item.notionalUsd === null || typeof item.notionalUsd === 'number') &&
    typeof item.riskPct === 'number' &&
    (item.maxDailyLossUsd === null ||
      typeof item.maxDailyLossUsd === 'number') &&
    (item.riskAppetite === 'conservative' ||
      item.riskAppetite === 'balanced' ||
      item.riskAppetite === 'aggressive') &&
    typeof item.enableNewsContext === 'boolean' &&
    (item.verdictConfig === null || typeof item.verdictConfig === 'object')
  );
}

async function ensureStoreReady(): Promise<void> {
  await ensureDatabaseConnection();

  if (!initialized) {
    AnalysisRunModel.init(
      {
        id: {
          type: DataTypes.INTEGER,
          autoIncrement: true,
          primaryKey: true,
        },
        createdAt: {
          type: DataTypes.DATE,
          allowNull: false,
          defaultValue: DataTypes.NOW,
          field: 'created_at',
        },
        userId: {
          type: DataTypes.INTEGER,
          allowNull: true,
          field: 'user_id',
        },
        pair: {
          type: DataTypes.STRING,
          allowNull: false,
        },
        marketType: {
          type: DataTypes.STRING,
          allowNull: false,
          field: 'market_type',
        },
        mode: {
          type: DataTypes.STRING,
          allowNull: false,
        },
        notionalUsd: {
          type: DataTypes.FLOAT,
          allowNull: true,
          field: 'notional_usd',
        },
        riskPct: {
          type: DataTypes.FLOAT,
          allowNull: false,
          field: 'risk_pct',
        },
        maxDailyLossUsd: {
          type: DataTypes.FLOAT,
          allowNull: true,
          field: 'max_daily_loss_usd',
        },
        riskAppetite: {
          type: DataTypes.STRING,
          allowNull: false,
          field: 'risk_appetite',
        },
        enableNewsContext: {
          type: DataTypes.BOOLEAN,
          allowNull: false,
          field: 'enable_news_context',
        },
        analysisFilterData: {
          type: DataTypes.JSONB,
          allowNull: false,
          field: 'analysis_filter_data',
        },
        verdictConfigData: {
          type: DataTypes.JSONB,
          allowNull: true,
          field: 'verdict_config_data',
        },
        finalVerdict: {
          type: DataTypes.STRING,
          allowNull: false,
          field: 'final_verdict',
        },
        confidenceScore: {
          type: DataTypes.FLOAT,
          allowNull: false,
          field: 'confidence_score',
        },
        convictionScore: {
          type: DataTypes.FLOAT,
          allowNull: false,
          field: 'conviction_score',
        },
        openAIModel: {
          type: DataTypes.STRING,
          allowNull: true,
          field: 'openai_model',
        },
        openAIReviewAttempted: {
          type: DataTypes.BOOLEAN,
          allowNull: false,
          field: 'openai_review_attempted',
        },
        openAIConfirmationStatus: {
          type: DataTypes.STRING,
          allowNull: false,
          field: 'openai_confirmation_status',
        },
        analysisData: {
          type: DataTypes.JSONB,
          allowNull: true,
          field: 'analysis_data',
        },
        rawResponseData: {
          type: DataTypes.JSONB,
          allowNull: true,
          field: 'raw_response_data',
        },
        regimeData: {
          type: DataTypes.JSONB,
          allowNull: true,
          field: 'regime_data',
        },
        ensembleVerdict: {
          type: DataTypes.STRING,
          allowNull: true,
          field: 'ensemble_verdict',
        },
        convictionLevel: {
          type: DataTypes.STRING,
          allowNull: true,
          field: 'conviction_level',
        },
        methodBreakdownData: {
          type: DataTypes.JSONB,
          allowNull: true,
          field: 'method_breakdown_data',
        },
        timeframeAlignment: {
          type: DataTypes.FLOAT,
          allowNull: true,
          field: 'timeframe_alignment',
        },
        timeframeBreakdownData: {
          type: DataTypes.JSONB,
          allowNull: true,
          field: 'timeframe_breakdown_data',
        },
        confidenceCalibrated: {
          type: DataTypes.FLOAT,
          allowNull: true,
          field: 'confidence_calibrated',
        },
        riskAdjustedData: {
          type: DataTypes.JSONB,
          allowNull: true,
          field: 'risk_adjusted_data',
        },
        orchestratorVersion: {
          type: DataTypes.STRING,
          allowNull: true,
          field: 'orchestrator_version',
        },
        dataQualityIssueData: {
          type: DataTypes.JSONB,
          allowNull: true,
          field: 'data_quality_issue_data',
        },
        resolved: {
          type: DataTypes.BOOLEAN,
          allowNull: false,
          defaultValue: false,
        },
        outcome: {
          type: DataTypes.STRING,
          allowNull: true,
        },
        realizedReturnPct: {
          type: DataTypes.FLOAT,
          allowNull: true,
          field: 'realized_return_pct',
        },
        maxAdverseExcursionPct: {
          type: DataTypes.FLOAT,
          allowNull: true,
          field: 'max_adverse_excursion_pct',
        },
        maxFavorableExcursionPct: {
          type: DataTypes.FLOAT,
          allowNull: true,
          field: 'max_favorable_excursion_pct',
        },
        resolvedAt: {
          type: DataTypes.DATE,
          allowNull: true,
          field: 'resolved_at',
        },
        userComment: {
          type: DataTypes.TEXT,
          allowNull: true,
          field: 'user_comment',
        },
      },
      {
        sequelize: getDatabase(),
        modelName: 'AnalysisRun',
        tableName: 'analysis_runs',
        timestamps: false,
        indexes: [{ fields: ['pair'] }, { fields: ['created_at'] }],
      },
    );

    initialized = true;
  }

  if (!syncPromise) {
    syncPromise = AnalysisRunModel.sync().then(() => undefined);
  }

  await syncPromise;

  if (!evolutionPromise) {
    evolutionPromise = ensureAnalysisEvolutionColumns();
  }

  await evolutionPromise;
}

async function ensureAnalysisEvolutionColumns(): Promise<void> {
  const queryInterface = getDatabase().getQueryInterface();
  const table = await queryInterface.describeTable('analysis_runs');

  await addColumnIfMissing(queryInterface, 'analysis_runs', table, 'analysis_filter_data', {
    type: DataTypes.JSONB,
    allowNull: false,
    defaultValue: {},
  });
  await addColumnIfMissing(queryInterface, 'analysis_runs', table, 'user_id', {
    type: DataTypes.INTEGER,
    allowNull: true,
  });
  await addColumnIfMissing(queryInterface, 'analysis_runs', table, 'regime_data', {
    type: DataTypes.JSONB,
    allowNull: true,
  });
  await addColumnIfMissing(queryInterface, 'analysis_runs', table, 'ensemble_verdict', {
    type: DataTypes.STRING,
    allowNull: true,
  });
  await addColumnIfMissing(queryInterface, 'analysis_runs', table, 'conviction_level', {
    type: DataTypes.STRING,
    allowNull: true,
  });
  await addColumnIfMissing(queryInterface, 'analysis_runs', table, 'method_breakdown_data', {
    type: DataTypes.JSONB,
    allowNull: true,
  });
  await addColumnIfMissing(queryInterface, 'analysis_runs', table, 'timeframe_alignment', {
    type: DataTypes.FLOAT,
    allowNull: true,
  });
  await addColumnIfMissing(queryInterface, 'analysis_runs', table, 'timeframe_breakdown_data', {
    type: DataTypes.JSONB,
    allowNull: true,
  });
  await addColumnIfMissing(queryInterface, 'analysis_runs', table, 'confidence_calibrated', {
    type: DataTypes.FLOAT,
    allowNull: true,
  });
  await addColumnIfMissing(queryInterface, 'analysis_runs', table, 'risk_adjusted_data', {
    type: DataTypes.JSONB,
    allowNull: true,
  });
  await addColumnIfMissing(queryInterface, 'analysis_runs', table, 'orchestrator_version', {
    type: DataTypes.STRING,
    allowNull: true,
  });
  await addColumnIfMissing(queryInterface, 'analysis_runs', table, 'data_quality_issue_data', {
    type: DataTypes.JSONB,
    allowNull: true,
  });
  await addColumnIfMissing(queryInterface, 'analysis_runs', table, 'resolved', {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: false,
  });
  await addColumnIfMissing(queryInterface, 'analysis_runs', table, 'outcome', {
    type: DataTypes.STRING,
    allowNull: true,
  });
  await addColumnIfMissing(queryInterface, 'analysis_runs', table, 'realized_return_pct', {
    type: DataTypes.FLOAT,
    allowNull: true,
  });
  await addColumnIfMissing(queryInterface, 'analysis_runs', table, 'max_adverse_excursion_pct', {
    type: DataTypes.FLOAT,
    allowNull: true,
  });
  await addColumnIfMissing(queryInterface, 'analysis_runs', table, 'max_favorable_excursion_pct', {
    type: DataTypes.FLOAT,
    allowNull: true,
  });
  await addColumnIfMissing(queryInterface, 'analysis_runs', table, 'resolved_at', {
    type: DataTypes.DATE,
    allowNull: true,
  });
  await addColumnIfMissing(queryInterface, 'analysis_runs', table, 'user_comment', {
    type: DataTypes.TEXT,
    allowNull: true,
  });
  await addIndexIfMissing(queryInterface, 'analysis_runs', {
    name: 'analysis_runs_user_id_created_at',
    fields: ['user_id', 'created_at'],
  });
}

function toHistoryEntry(record: AnalysisRunModel): AnalysisHistoryEntry {
  const fallbackFilters: AnalysisFilterSnapshot = {
    marketType: record.marketType,
    mode: record.mode,
    historyRange: '30d',
    startDate: null,
    endDate: null,
    notionalUsd: record.notionalUsd,
    riskPct: record.riskPct,
    maxDailyLossUsd: record.maxDailyLossUsd,
    riskAppetite: record.riskAppetite,
    enableNewsContext: record.enableNewsContext,
    verdictConfig: record.verdictConfigData,
  };

  return {
    id: record.id,
    createdAt: toIsoTimestamp(record.createdAt),
    pair: record.pair,
    marketType: record.marketType,
    mode: record.mode,
    notionalUsd: record.notionalUsd,
    riskPct: record.riskPct,
    maxDailyLossUsd: record.maxDailyLossUsd,
    riskAppetite: record.riskAppetite,
    enableNewsContext: record.enableNewsContext,
    filters: isAnalysisFilterSnapshot(record.analysisFilterData)
      ? record.analysisFilterData
      : fallbackFilters,
    verdictConfig: record.verdictConfigData,
    finalVerdict: record.finalVerdict,
    confidenceScore: record.confidenceScore,
    convictionScore: record.convictionScore,
    openAIModel: record.openAIModel,
    openAIReviewAttempted: record.openAIReviewAttempted,
    openAIConfirmationStatus: record.openAIConfirmationStatus,
    analysis: record.analysisData,
    rawResponse: record.rawResponseData ?? null,
    regime: record.regimeData ?? null,
    ensembleVerdict: record.ensembleVerdict ?? null,
    conviction: record.convictionLevel ?? null,
    methodBreakdown: record.methodBreakdownData ?? null,
    timeframeAlignment: record.timeframeAlignment ?? null,
    timeframeBreakdown: record.timeframeBreakdownData ?? null,
    confidenceCalibrated: record.confidenceCalibrated ?? null,
    riskAdjusted: record.riskAdjustedData ?? null,
    orchestratorVersion: record.orchestratorVersion ?? null,
    dataQualityIssue: record.dataQualityIssueData ?? null,
    resolved: record.resolved ?? false,
    outcome:
      record.outcome === 'win' ||
      record.outcome === 'loss' ||
      record.outcome === 'flat'
        ? record.outcome
        : null,
    realizedReturnPct: record.realizedReturnPct ?? null,
    maxAdverseExcursionPct: record.maxAdverseExcursionPct ?? null,
    maxFavorableExcursionPct: record.maxFavorableExcursionPct ?? null,
    resolvedAt: record.resolvedAt ? toIsoTimestamp(record.resolvedAt) : null,
    userComment: record.userComment ?? null,
  };
}

export async function persistAnalysisRecord(
  input: PersistAnalysisRecordInput,
): Promise<void> {
  await ensureStoreReady();

  await AnalysisRunModel.create({
    userId: input.userId,
    pair: input.pair,
    marketType: input.marketType,
    mode: input.mode,
    notionalUsd: input.notionalUsd,
    riskPct: input.riskPct,
    maxDailyLossUsd: input.maxDailyLossUsd,
    riskAppetite: input.riskAppetite,
    enableNewsContext: input.enableNewsContext,
    analysisFilterData: sanitizeJson(input.filters),
    verdictConfigData: input.verdictConfig
      ? sanitizeJson(input.verdictConfig)
      : null,
    finalVerdict: input.analysis.finalVerdict,
    confidenceScore: input.analysis.confidenceScore,
    convictionScore: input.analysis.convictionScore,
    openAIModel: input.trace.openAIModel,
    openAIReviewAttempted: input.trace.openAIReviewAttempted,
    openAIConfirmationStatus: input.analysis.openAIConfirmation.status,
    analysisData: sanitizeJson(input.analysis),
    rawResponseData:
      config.storeAnalysisRawResponses && input.trace.rawOpenAIResponse != null
        ? sanitizeJson(input.trace.rawOpenAIResponse)
        : null,
    regimeData: input.analysis.regime
      ? sanitizeJson(input.analysis.regime)
      : null,
    ensembleVerdict: input.analysis.ensemble_verdict ?? null,
    convictionLevel: input.analysis.conviction ?? null,
    methodBreakdownData: input.analysis.method_breakdown
      ? sanitizeJson(input.analysis.method_breakdown)
      : null,
    timeframeAlignment: input.analysis.timeframe_alignment ?? null,
    timeframeBreakdownData: input.analysis.timeframe_breakdown
      ? sanitizeJson(input.analysis.timeframe_breakdown)
      : null,
    confidenceCalibrated: input.analysis.confidence_calibrated ?? null,
    riskAdjustedData: input.analysis.risk_adjusted
      ? sanitizeJson(input.analysis.risk_adjusted)
      : null,
    orchestratorVersion: input.analysis.orchestrator_version ?? null,
    dataQualityIssueData: input.analysis.data_quality_issue
      ? sanitizeJson(input.analysis.data_quality_issue)
      : null,
    resolved: false,
    outcome: null,
    realizedReturnPct: null,
    maxAdverseExcursionPct: null,
    maxFavorableExcursionPct: null,
    resolvedAt: null,
    userComment: null,
  });
}

function parseUserComment(value: unknown): string | null {
  if (value == null) {
    return null;
  }

  if (typeof value !== 'string') {
    throw new Error('userComment must be a string when provided.');
  }

  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, 5000) : null;
}

export async function updateAnalysisUserComment(input: {
  userId?: unknown;
  analysisRunId?: unknown;
  userComment?: unknown;
}): Promise<UserAnalysisComment> {
  if (
    typeof input.userId !== 'number' ||
    !Number.isInteger(input.userId) ||
    input.userId <= 0
  ) {
    throw new Error('userId must be a positive integer.');
  }

  if (
    typeof input.analysisRunId !== 'number' ||
    !Number.isInteger(input.analysisRunId) ||
    input.analysisRunId <= 0
  ) {
    throw new Error('analysisRunId must be a positive integer.');
  }

  await ensureStoreReady();

  const record = await AnalysisRunModel.findOne({
    where: {
      id: input.analysisRunId,
      userId: input.userId,
    },
  });
  if (!record) {
    throw new Error('Analysis run not found.');
  }

  await record.update({
    userComment: parseUserComment(input.userComment),
  });

  return {
    analysisRunId: record.id,
    userComment: record.userComment ?? null,
  };
}

export async function listAnalysisHistory(
  options: ListAnalysisHistoryOptions = {},
): Promise<AnalysisHistoryEntry[]> {
  await ensureStoreReady();

  const limit = Math.max(1, Math.min(options.limit ?? 50, 200));
  const includeRawResponse = options.includeRawResponse ?? false;
  const where: WhereOptions<InferAttributes<AnalysisRunModel>> = {};
  const andFilters: WhereOptions<InferAttributes<AnalysisRunModel>>[] = [];

  if (options.pairSearch?.trim()) {
    const rawPairSearch = options.pairSearch.trim().toUpperCase();
    const compactPairSearch = rawPairSearch.replace(/[^A-Z0-9]/g, '');
    const pairFilters: WhereOptions<InferAttributes<AnalysisRunModel>>[] = [
      {
        pair: {
          [Op.iLike]: `%${rawPairSearch}%`,
        },
      },
    ];

    if (compactPairSearch) {
      pairFilters.push(
        sequelizeWhere(
          fn(
            'regexp_replace',
            fn('upper', col('pair')),
            '[^A-Z0-9]',
            '',
            'g',
          ),
          {
            [Op.like]: `%${compactPairSearch}%`,
          },
        ),
      );
    }

    andFilters.push({
      [Op.or]: pairFilters,
    });
  }

  if (options.marketType) {
    where.marketType = options.marketType;
  }

  if (typeof options.userId === 'number') {
    where.userId = options.userId;
  }

  if (options.mode) {
    where.mode = options.mode;
  }

  if (options.riskAppetite) {
    where.riskAppetite = options.riskAppetite;
  }

  if (typeof options.enableNewsContext === 'boolean') {
    where.enableNewsContext = options.enableNewsContext;
  }

  if (options.finalVerdict) {
    where.finalVerdict = options.finalVerdict;
  }

  if (options.openAIConfirmationStatus) {
    where.openAIConfirmationStatus = options.openAIConfirmationStatus;
  }

  if (options.createdFrom || options.createdTo) {
    where.createdAt = {
      ...(options.createdFrom ? { [Op.gte]: options.createdFrom } : {}),
      ...(options.createdTo ? { [Op.lte]: options.createdTo } : {}),
    };
  }

  if (options.historyRange) {
    andFilters.push(
      sequelizeWhere(
        literal(`"analysis_filter_data"->>'historyRange'`),
        options.historyRange,
      ),
    );
  }

  const queryWhere: WhereOptions<InferAttributes<AnalysisRunModel>> =
    andFilters.length > 0 ? { [Op.and]: [where, ...andFilters] } : where;

  const records = await AnalysisRunModel.findAll({
    where: queryWhere,
    order: [['id', 'DESC']],
    limit,
    ...(includeRawResponse
      ? {}
      : {
          attributes: {
            exclude: ['rawResponseData'],
          },
        }),
  });

  return records.map((record) => toHistoryEntry(record));
}

function toCalibrationRecord(record: AnalysisRunModel): CalibrationHistoryRecord {
  return {
    id: record.id,
    createdAt: toIsoTimestamp(record.createdAt),
    pair: record.pair,
    finalVerdict: record.finalVerdict,
    confidenceScore: record.confidenceScore,
    regime: record.regimeData ?? null,
    ensembleVerdict: record.ensembleVerdict ?? null,
    conviction: record.convictionLevel ?? null,
    methodBreakdown: record.methodBreakdownData ?? null,
    resolved: record.resolved ?? false,
    outcome:
      record.outcome === 'win' ||
      record.outcome === 'loss' ||
      record.outcome === 'flat'
        ? record.outcome
        : null,
    realizedReturnPct: record.realizedReturnPct ?? null,
    maxAdverseExcursionPct: record.maxAdverseExcursionPct ?? null,
    maxFavorableExcursionPct: record.maxFavorableExcursionPct ?? null,
    resolvedAt: record.resolvedAt ? toIsoTimestamp(record.resolvedAt) : null,
  };
}

export async function listCalibrationHistoryRecords(userId?: number): Promise<CalibrationHistoryRecord[]> {
  await ensureStoreReady();

  const records = await AnalysisRunModel.findAll({
    where: {
      ...(typeof userId === 'number' ? { userId } : {}),
      resolved: true,
    },
    order: [['id', 'ASC']],
  });

  return records.map((record) => toCalibrationRecord(record));
}

export async function listPendingOutcomeRecords(
  horizonHours: number,
  limit = 50,
): Promise<PendingOutcomeRecord[]> {
  await ensureStoreReady();

  const cutoff = new Date(Date.now() - horizonHours * 60 * 60 * 1000);
  const records = await AnalysisRunModel.findAll({
    where: {
      resolved: false,
      createdAt: {
        [Op.lte]: cutoff,
      },
    },
    order: [['id', 'ASC']],
    limit: Math.max(1, Math.min(limit, 200)),
  });

  return records.map((record) => ({
    id: record.id,
    createdAt: record.createdAt,
    pair: record.pair,
    marketType: record.marketType,
    finalVerdict: record.finalVerdict,
    ensembleVerdict: record.ensembleVerdict ?? null,
    analysisData: record.analysisData,
  }));
}

export async function markAnalysisOutcomeResolved(input: {
  id: number;
  outcome: 'win' | 'loss' | 'flat';
  realizedReturnPct: number;
  maxAdverseExcursionPct?: number | null;
  maxFavorableExcursionPct?: number | null;
  resolvedAt?: Date;
}): Promise<void> {
  await ensureStoreReady();

  await AnalysisRunModel.update(
    {
      resolved: true,
      outcome: input.outcome,
      realizedReturnPct: input.realizedReturnPct,
      maxAdverseExcursionPct: input.maxAdverseExcursionPct ?? null,
      maxFavorableExcursionPct: input.maxFavorableExcursionPct ?? null,
      resolvedAt: input.resolvedAt ?? new Date(),
    },
    {
      where: {
        id: input.id,
      },
    },
  );
}
