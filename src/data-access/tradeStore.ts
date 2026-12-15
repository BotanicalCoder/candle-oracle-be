/**
 * File Overview: src/data-access/tradeStore.ts
 * What: Persists trade records through Sequelize on Postgres.
 */

import {
  DataTypes,
  Op,
  col,
  fn,
  where as sequelizeWhere,
} from 'sequelize';

import { config, parseExchangeProvider } from '../config';
import { ensureDatabaseConnection, getDatabase } from './database';
import { addColumnIfMissing, addIndexIfMissing } from './schemaUtils';
import { TradeRecordModel } from '../entities/sequelize';
import type { TradeQuery, TradeRecord } from '../types/trade';
import type { TradePostAnalysis } from '../types/analytics';

let initialized = false;
let syncPromise: Promise<void> | null = null;
let filtersColumnPromise: Promise<void> | null = null;
let userIdColumnPromise: Promise<void> | null = null;
let indexPromise: Promise<void> | null = null;

export async function ensureTradeStoreReady(): Promise<void> {
  await ensureStoreReady();
}

function isDateKey(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function sanitizeJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

async function ensureStoreReady(): Promise<void> {
  await ensureDatabaseConnection();

  if (!initialized) {
    TradeRecordModel.init(
      {
        id: {
          type: DataTypes.STRING,
          primaryKey: true,
        },
        createdAt: {
          type: DataTypes.DATE,
          allowNull: false,
          defaultValue: DataTypes.NOW,
          field: 'created_at',
        },
        updatedAt: {
          type: DataTypes.DATE,
          allowNull: false,
          defaultValue: DataTypes.NOW,
          field: 'updated_at',
        },
        userId: {
          type: DataTypes.INTEGER,
          allowNull: true,
          field: 'user_id',
        },
        tradeDate: {
          type: DataTypes.STRING,
          allowNull: false,
          field: 'trade_date',
        },
        pair: {
          type: DataTypes.STRING,
          allowNull: false,
        },
        status: {
          type: DataTypes.STRING,
          allowNull: false,
        },
        mode: {
          type: DataTypes.STRING,
          allowNull: false,
        },
        market: {
          type: DataTypes.STRING,
          allowNull: false,
        },
        provider: {
          type: DataTypes.STRING,
          allowNull: false,
        },
        filtersData: {
          type: DataTypes.JSONB,
          allowNull: true,
          field: 'filters_data',
        },
        tradeData: {
          type: DataTypes.JSONB,
          allowNull: false,
          field: 'trade_data',
        },
      },
      {
        sequelize: getDatabase(),
        modelName: 'TradeRecord',
        tableName: 'trade_records',
        timestamps: false,
        indexes: [
          { fields: ['trade_date'] },
          { fields: ['pair'] },
          { fields: ['status'] },
          { fields: ['mode'] },
          { fields: ['market'] },
          { fields: ['created_at'] },
        ],
      },
    );

    initialized = true;
  }

  if (!syncPromise) {
    syncPromise = TradeRecordModel.sync().then(() => undefined);
  }

  await syncPromise;

  if (!filtersColumnPromise) {
    filtersColumnPromise = ensureTradeFiltersColumn();
  }

  await filtersColumnPromise;

  if (!userIdColumnPromise) {
    userIdColumnPromise = ensureTradeUserIdColumn();
  }

  await userIdColumnPromise;

  if (!indexPromise) {
    indexPromise = ensureTradeIndexes();
  }

  await indexPromise;
}

async function ensureTradeFiltersColumn(): Promise<void> {
  const queryInterface = getDatabase().getQueryInterface();
  const table = await queryInterface.describeTable('trade_records');
  if (Object.prototype.hasOwnProperty.call(table, 'filters_data')) {
    return;
  }

  await queryInterface.addColumn('trade_records', 'filters_data', {
    type: DataTypes.JSONB,
    allowNull: true,
  });
}

async function ensureTradeUserIdColumn(): Promise<void> {
  const queryInterface = getDatabase().getQueryInterface();
  const table = await queryInterface.describeTable('trade_records');

  await addColumnIfMissing(queryInterface, 'trade_records', table, 'user_id', {
    type: DataTypes.INTEGER,
    allowNull: true,
  });
}

async function ensureTradeIndexes(): Promise<void> {
  const queryInterface = getDatabase().getQueryInterface();

  await addIndexIfMissing(queryInterface, 'trade_records', {
    name: 'trade_records_user_id_created_at',
    fields: ['user_id', 'created_at'],
  });
}

function normalizePostTrade(value: unknown): TradePostAnalysis | undefined {
  if (!value || typeof value !== 'object') {
    return undefined;
  }

  const item = value as Partial<TradePostAnalysis>;
  if (
    typeof item.profitabilityClass !== 'string' ||
    typeof item.realizedRMultiple !== 'number' ||
    !Array.isArray(item.rootCauseTags) ||
    typeof item.regimeTag !== 'string' ||
    typeof item.setupBucket !== 'string' ||
    typeof item.analyticsVersion !== 'string' ||
    typeof item.analyticsUpdatedAt !== 'string'
  ) {
    return undefined;
  }

  return {
    profitabilityClass: item.profitabilityClass,
    realizedRMultiple: Number(item.realizedRMultiple.toFixed(4)),
    rootCauseTags: item.rootCauseTags.filter(
      (tag): tag is TradePostAnalysis['rootCauseTags'][number] =>
        typeof tag === 'string',
    ),
    regimeTag: item.regimeTag,
    setupBucket: item.setupBucket,
    analyticsVersion: item.analyticsVersion,
    analyticsUpdatedAt: item.analyticsUpdatedAt,
  };
}

function normalizeTradeRecord(entry: unknown): TradeRecord | null {
  if (!entry || typeof entry !== 'object') {
    return null;
  }

  const record = entry as Partial<TradeRecord>;
  if (
    typeof record.id !== 'string' ||
    typeof record.date !== 'string' ||
    typeof record.pair !== 'string' ||
    typeof record.status !== 'string'
  ) {
    return null;
  }

  const status =
    record.status === 'open' ||
    record.status === 'partially_closed' ||
    record.status === 'closed' ||
    record.status === 'cancelled'
      ? record.status
      : null;
  if (!status) {
    return null;
  }

  const notionalUsd =
    typeof record.notionalUsd === 'number' ? record.notionalUsd : 0;
  const openFeeUsd =
    typeof record.openFeeUsd === 'number' ? record.openFeeUsd : 0;
  const feesPaidUsd =
    typeof record.feesPaidUsd === 'number' ? record.feesPaidUsd : openFeeUsd;
  const mode = record.mode === 'live' ? 'live' : 'demo';
  const market = record.market === 'futures' ? 'futures' : 'spot';
  const provider =
    typeof record.provider === 'string'
      ? parseExchangeProvider(record.provider)
      : mode === 'live'
        ? config.liveExchangeProvider
        : config.demoExchangeProvider;
  const remainingNotionalUsd =
    typeof record.remainingNotionalUsd === 'number'
      ? record.remainingNotionalUsd
      : status === 'closed' || status === 'cancelled'
        ? 0
        : notionalUsd;
  const postTrade = normalizePostTrade(record.postTrade);

  return {
    ...(record as TradeRecord),
    mode,
    market,
    provider,
    status,
    remainingNotionalUsd: Number(remainingNotionalUsd.toFixed(2)),
    openFeeUsd: Number(openFeeUsd.toFixed(8)),
    allocatedOpenFeeUsd: Number((record.allocatedOpenFeeUsd ?? 0).toFixed(8)),
    feesPaidUsd: Number(feesPaidUsd.toFixed(8)),
    realizedPnlUsd: Number((record.realizedPnlUsd ?? 0).toFixed(2)),
    fills: Array.isArray(record.fills) ? record.fills : [],
    ...(postTrade ? { postTrade } : {}),
  };
}

export async function loadDailyTrades(date: string, userId?: number): Promise<TradeRecord[]> {
  if (!isDateKey(date)) {
    throw new Error(`Invalid date format "${date}". Expected YYYY-MM-DD.`);
  }

  const trades = await listTrades({
    date,
    ...(typeof userId === 'number' ? { userId } : {}),
  });
  return trades.filter((trade) => trade.date === date);
}

export async function saveDailyTrades(
  date: string,
  trades: TradeRecord[],
  userId?: number,
): Promise<void> {
  if (!isDateKey(date)) {
    throw new Error(`Invalid date format "${date}". Expected YYYY-MM-DD.`);
  }

  for (const trade of trades) {
    if (trade.date !== date) {
      throw new Error(
        `Trade ${trade.id} has date ${trade.date} but is being saved under ${date}.`,
      );
    }
  }

  await ensureStoreReady();
  await TradeRecordModel.destroy({
    where: {
      ...(typeof userId === 'number' ? { userId } : {}),
      tradeDate: date,
      ...(trades.length > 0
        ? { id: { [Op.notIn]: trades.map((trade) => trade.id) } }
        : {}),
    },
  });
  await Promise.all(trades.map((trade) => saveTrade(trade, userId)));
}

export async function saveTrade(trade: TradeRecord, userId?: number): Promise<void> {
  const normalized = normalizeTradeRecord(trade);
  if (!normalized) {
    throw new Error(
      `Trade ${trade.id} is missing required fields and could not be normalized.`,
    );
  }

  await ensureStoreReady();

  await TradeRecordModel.upsert({
    id: normalized.id,
    createdAt: new Date(normalized.createdAt),
    updatedAt: new Date(normalized.updatedAt),
    userId: typeof userId === 'number' ? userId : null,
    tradeDate: normalized.date,
    pair: normalized.pair,
    status: normalized.status,
    mode: normalized.mode,
    market: normalized.market,
    provider: normalized.provider,
    filtersData: normalized.filters ? sanitizeJson(normalized.filters) : null,
    tradeData: sanitizeJson(normalized),
  });
}

export async function listTrades(
  query: TradeQuery = {},
): Promise<TradeRecord[]> {
  await ensureStoreReady();

  const limit = query.limit == null
    ? undefined
    : Math.max(1, Math.min(query.limit, 200));
  const where: Record<string, unknown> = {};
  if (query.date) {
    where.tradeDate = query.date;
  }
  if (typeof query.userId === 'number') {
    where.userId = query.userId;
  }
  if (query.status) {
    where.status = query.status;
  }
  if (query.mode) {
    where.mode = query.mode;
  }
  if (query.market) {
    where.market = query.market;
  }
  if (query.pair) {
    where.pair = query.pair.trim().toUpperCase();
  }
  if (query.hasFilters) {
    where.filtersData = { [Op.ne]: null };
  }

  const andFilters: unknown[] = [];
  if (query.pairSearch?.trim()) {
    const rawPairSearch = query.pairSearch.trim().toUpperCase();
    const compactPairSearch = rawPairSearch.replace(/[^A-Z0-9]/g, '');
    const pairFilters: unknown[] = [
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

  const records = await TradeRecordModel.findAll({
    where: andFilters.length > 0 ? { [Op.and]: [where, ...andFilters] } : where,
    order: [['createdAt', query.newestFirst ? 'DESC' : 'ASC']],
    ...(limit ? { limit } : {}),
  });

  return records
    .map((record) => normalizeTradeRecord(record.tradeData))
    .filter((item): item is TradeRecord => item !== null);
}

export async function findTradeById(
  tradeId: string,
  userId?: number,
): Promise<TradeRecord | null> {
  await ensureStoreReady();
  const record = await TradeRecordModel.findOne({
    where: {
      id: tradeId,
      ...(typeof userId === 'number' ? { userId } : {}),
    },
  });
  return record ? normalizeTradeRecord(record.tradeData) : null;
}

export async function updateTradeById(
  tradeId: string,
  userId: number | undefined,
  updater: (existing: TradeRecord) => TradeRecord,
): Promise<TradeRecord | null> {
  const existing = await findTradeById(tradeId, userId);
  if (!existing) {
    return null;
  }

  const updated = updater(existing);
  await saveTrade(updated, userId);
  return updated;
}
