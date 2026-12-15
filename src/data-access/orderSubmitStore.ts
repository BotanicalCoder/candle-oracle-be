/**
 * File Overview: src/data-access/orderSubmitStore.ts
 * What: Persists idempotent order submission records through Sequelize on Postgres.
 */

import { DataTypes } from 'sequelize';

import { ensureDatabaseConnection, getDatabase } from './database';
import { addColumnIfMissing, addIndexIfMissing } from './schemaUtils';
import { OrderSubmitRecordModel, type SubmitState } from '../entities/sequelize';

const SUBMIT_STATES = new Set(['in_progress', 'completed', 'failed'] as const);

type SubmitRecord = {
  key: string;
  userId: number | null;
  state: SubmitState;
  attempts: number;
  createdAt: string;
  updatedAt: string;
  tradeId?: string;
  lastError?: string;
};

export type BeginSubmitResult =
  | { state: 'ready'; attempts: number }
  | { state: 'completed'; tradeId: string }
  | { state: 'in_progress'; retryAfterMs: number }
  | { state: 'blocked'; reason: string; attempts: number };

type BeginOptions = {
  lockMs: number;
  maxRetries: number;
};

let initialized = false;
let syncPromise: Promise<void> | null = null;
let mutationQueue: Promise<unknown> = Promise.resolve();
let userIdColumnPromise: Promise<void> | null = null;
let indexPromise: Promise<void> | null = null;

export async function ensureOrderSubmitStoreReady(): Promise<void> {
  await ensureStoreReady();
}

function runSerialized<T>(task: () => Promise<T>): Promise<T> {
  const next = mutationQueue.then(task, task);
  mutationQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

async function ensureStoreReady(): Promise<void> {
  await ensureDatabaseConnection();

  if (!initialized) {
    OrderSubmitRecordModel.init(
      {
        key: {
          type: DataTypes.STRING,
          primaryKey: true,
        },
        userId: {
          type: DataTypes.INTEGER,
          allowNull: true,
          field: 'user_id',
        },
        state: {
          type: DataTypes.STRING,
          allowNull: false,
        },
        attempts: {
          type: DataTypes.INTEGER,
          allowNull: false,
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
        tradeId: {
          type: DataTypes.STRING,
          allowNull: true,
          field: 'trade_id',
        },
        lastError: {
          type: DataTypes.TEXT,
          allowNull: true,
          field: 'last_error',
        },
      },
      {
        sequelize: getDatabase(),
        modelName: 'OrderSubmitRecord',
        tableName: 'order_submit_records',
        timestamps: false,
        indexes: [{ fields: ['state'] }, { fields: ['updated_at'] }],
      },
    );

    initialized = true;
  }

  if (!syncPromise) {
    syncPromise = OrderSubmitRecordModel.sync().then(() => undefined);
  }

  await syncPromise;

  if (!userIdColumnPromise) {
    userIdColumnPromise = ensureOrderSubmitUserIdColumn();
  }

  await userIdColumnPromise;

  if (!indexPromise) {
    indexPromise = ensureOrderSubmitIndexes();
  }

  await indexPromise;
}

async function ensureOrderSubmitUserIdColumn(): Promise<void> {
  const queryInterface = getDatabase().getQueryInterface();
  const table = await queryInterface.describeTable('order_submit_records');

  await addColumnIfMissing(queryInterface, 'order_submit_records', table, 'user_id', {
    type: DataTypes.INTEGER,
    allowNull: true,
  });
}

async function ensureOrderSubmitIndexes(): Promise<void> {
  const queryInterface = getDatabase().getQueryInterface();

  await addIndexIfMissing(queryInterface, 'order_submit_records', {
    name: 'order_submit_records_user_id_updated_at',
    fields: ['user_id', 'updated_at'],
  });
}

function scopeIdempotencyKey(idempotencyKey: string, userId?: number): string {
  return typeof userId === 'number' ? `${userId}:${idempotencyKey}` : idempotencyKey;
}

function toSubmitRecord(record: OrderSubmitRecordModel): SubmitRecord {
  return {
    key: record.key,
    userId: record.userId ?? null,
    state: SUBMIT_STATES.has(record.state) ? record.state : 'failed',
    attempts: record.attempts,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    ...(record.tradeId ? { tradeId: record.tradeId } : {}),
    ...(record.lastError ? { lastError: record.lastError } : {}),
  };
}

async function loadRecord(key: string): Promise<SubmitRecord | null> {
  await ensureStoreReady();
  const record = await OrderSubmitRecordModel.findByPk(key);
  return record ? toSubmitRecord(record) : null;
}

async function saveRecord(record: SubmitRecord): Promise<void> {
  await ensureStoreReady();

  await OrderSubmitRecordModel.upsert({
    key: record.key,
    userId: record.userId,
    state: record.state,
    attempts: record.attempts,
    createdAt: new Date(record.createdAt),
    updatedAt: new Date(record.updatedAt),
    tradeId: record.tradeId ?? null,
    lastError: record.lastError ?? null,
  });
}

export async function beginOrderSubmit(
  idempotencyKey: string,
  options: BeginOptions,
  userId?: number,
): Promise<BeginSubmitResult> {
  return runSerialized(async () => {
    const now = new Date();
    const nowMs = now.getTime();
    const nowIso = now.toISOString();
    const scopedKey = scopeIdempotencyKey(idempotencyKey, userId);
    const existing = await loadRecord(scopedKey);

    if (!existing) {
      await saveRecord({
        key: scopedKey,
        userId: typeof userId === 'number' ? userId : null,
        state: 'in_progress',
        attempts: 1,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      return { state: 'ready', attempts: 1 };
    }

    if (existing.state === 'completed' && existing.tradeId) {
      return { state: 'completed', tradeId: existing.tradeId };
    }

    if (existing.state === 'in_progress') {
      const elapsedMs = nowMs - new Date(existing.updatedAt).getTime();
      if (elapsedMs < options.lockMs) {
        return {
          state: 'in_progress',
          retryAfterMs: Math.max(1000, options.lockMs - elapsedMs),
        };
      }
    }

    if (
      existing.state === 'failed' &&
      existing.attempts >= options.maxRetries
    ) {
      return {
        state: 'blocked',
        reason: `Idempotent order key exceeded max retries (${existing.attempts}/${options.maxRetries}).`,
        attempts: existing.attempts,
      };
    }

    const attempts = existing.attempts + 1;
    await saveRecord({
      ...existing,
      state: 'in_progress',
      attempts,
      updatedAt: nowIso,
    });
    return { state: 'ready', attempts };
  });
}

export async function completeOrderSubmit(
  idempotencyKey: string,
  tradeId: string,
  userId?: number,
): Promise<void> {
  await runSerialized(async () => {
    const existing = await loadRecord(scopeIdempotencyKey(idempotencyKey, userId));
    if (!existing) {
      return;
    }

    const nextRecord: SubmitRecord = {
      ...existing,
      state: 'completed',
      tradeId,
      updatedAt: new Date().toISOString(),
    };
    delete nextRecord.lastError;
    await saveRecord(nextRecord);
  });
}

export async function failOrderSubmit(
  idempotencyKey: string,
  errorMessage: string,
  userId?: number,
): Promise<void> {
  await runSerialized(async () => {
    const existing = await loadRecord(scopeIdempotencyKey(idempotencyKey, userId));
    if (!existing) {
      return;
    }

    await saveRecord({
      ...existing,
      state: 'failed',
      updatedAt: new Date().toISOString(),
      lastError: errorMessage,
    });
  });
}
