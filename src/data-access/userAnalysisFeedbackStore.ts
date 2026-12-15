import {
  DataTypes,
} from "sequelize";

import { featureFlags } from "../config";
import { ensureDatabaseConnection, getDatabase } from "./database";
import { addColumnIfMissing, addIndexIfMissing } from "./schemaUtils";
import { AnalysisRunModel, UserAnalysisFeedbackModel } from "../entities/sequelize";
import type { UserAnalysisFeedback } from "../types/analysis";

type FeedbackAction = UserAnalysisFeedback["action"];
type FeedbackOutcome = NonNullable<UserAnalysisFeedback["userOutcome"]>;

let initialized = false;
let syncPromise: Promise<void> | null = null;
let userIdColumnPromise: Promise<void> | null = null;
let indexPromise: Promise<void> | null = null;

function toIsoTimestamp(value: Date): string {
  return value.toISOString();
}

async function ensureStoreReady(): Promise<void> {
  await ensureDatabaseConnection();

  if (!initialized) {
    UserAnalysisFeedbackModel.init(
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
          field: "created_at",
        },
        userId: {
          type: DataTypes.INTEGER,
          allowNull: true,
          field: "user_id",
        },
        analysisRunId: {
          type: DataTypes.INTEGER,
          allowNull: false,
          field: "analysis_run_id",
        },
        action: {
          type: DataTypes.STRING,
          allowNull: false,
        },
        userOutcome: {
          type: DataTypes.STRING,
          allowNull: true,
          field: "user_outcome",
        },
        realizedReturnPct: {
          type: DataTypes.FLOAT,
          allowNull: true,
          field: "realized_return_pct",
        },
        notes: {
          type: DataTypes.TEXT,
          allowNull: true,
        },
      },
      {
        sequelize: getDatabase(),
        modelName: "UserAnalysisFeedback",
        tableName: "user_analysis_feedback",
        timestamps: false,
        indexes: [
          { fields: ["analysis_run_id"] },
          { fields: ["created_at"] },
        ],
      },
    );
    initialized = true;
  }

  if (!syncPromise) {
    syncPromise = UserAnalysisFeedbackModel.sync().then(() => undefined);
  }

  await syncPromise;

  if (!userIdColumnPromise) {
    userIdColumnPromise = ensureFeedbackUserIdColumn();
  }

  await userIdColumnPromise;

  if (!indexPromise) {
    indexPromise = ensureFeedbackIndexes();
  }

  await indexPromise;
}

async function ensureFeedbackUserIdColumn(): Promise<void> {
  const queryInterface = getDatabase().getQueryInterface();
  const table = await queryInterface.describeTable("user_analysis_feedback");

  await addColumnIfMissing(queryInterface, "user_analysis_feedback", table, "user_id", {
    type: DataTypes.INTEGER,
    allowNull: true,
  });
}

async function ensureFeedbackIndexes(): Promise<void> {
  const queryInterface = getDatabase().getQueryInterface();

  await addIndexIfMissing(queryInterface, "user_analysis_feedback", {
    name: "user_analysis_feedback_user_id_created_at",
    fields: ["user_id", "created_at"],
  });
}

function parseAction(value: unknown): FeedbackAction {
  if (value === "took_trade" || value === "skipped") {
    return value;
  }

  throw new Error("action must be either took_trade or skipped.");
}

function parseOutcome(value: unknown): FeedbackOutcome | null {
  if (value == null || value === "") {
    return null;
  }

  if (value === "win" || value === "loss" || value === "flat" || value === "open") {
    return value;
  }

  throw new Error("userOutcome must be win, loss, flat, or open when provided.");
}

function parseReturn(value: unknown): number | null {
  if (value == null || value === "") {
    return null;
  }

  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error("realizedReturnPct must be a finite number when provided.");
  }

  return Number(value.toFixed(4));
}

function parseNotes(value: unknown): string | null {
  if (value == null) {
    return null;
  }

  if (typeof value !== "string") {
    throw new Error("notes must be a string when provided.");
  }

  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, 2000) : null;
}

export async function recordUserAnalysisFeedback(input: {
  userId?: unknown;
  analysisRunId?: unknown;
  action?: unknown;
  userOutcome?: unknown;
  realizedReturnPct?: unknown;
  notes?: unknown;
}): Promise<UserAnalysisFeedback> {
  if (!featureFlags.isUserFeedbackLoopEnabled()) {
    throw new Error("User feedback loop is disabled.");
  }

  if (typeof input.userId !== "number" || !Number.isInteger(input.userId) || input.userId <= 0) {
    throw new Error("userId must be a positive integer.");
  }

  if (typeof input.analysisRunId !== "number" || !Number.isInteger(input.analysisRunId) || input.analysisRunId <= 0) {
    throw new Error("analysisRunId must be a positive integer.");
  }

  await ensureStoreReady();
  const analysisRun = await AnalysisRunModel.findOne({
    where: {
      id: input.analysisRunId,
      userId: input.userId,
    },
  });

  if (!analysisRun) {
    throw new Error("Analysis run not found.");
  }

  const record = await UserAnalysisFeedbackModel.create({
    userId: input.userId,
    analysisRunId: input.analysisRunId,
    action: parseAction(input.action),
    userOutcome: parseOutcome(input.userOutcome),
    realizedReturnPct: parseReturn(input.realizedReturnPct),
    notes: parseNotes(input.notes),
  });

  return {
    id: record.id,
    createdAt: toIsoTimestamp(record.createdAt),
    analysisRunId: record.analysisRunId,
    action: record.action,
    userOutcome: record.userOutcome,
    realizedReturnPct: record.realizedReturnPct,
    notes: record.notes,
  };
}

export async function listUserAnalysisFeedback(userId: number, limit = 100): Promise<UserAnalysisFeedback[]> {
  if (!Number.isInteger(userId) || userId <= 0) {
    throw new Error("userId must be a positive integer.");
  }

  await ensureStoreReady();
  const records = await UserAnalysisFeedbackModel.findAll({
    where: {
      userId,
    },
    order: [["id", "DESC"]],
    limit: Math.max(1, Math.min(limit, 200)),
  });

  return records.map((record) => ({
    id: record.id,
    createdAt: toIsoTimestamp(record.createdAt),
    analysisRunId: record.analysisRunId,
    action: record.action,
    userOutcome: record.userOutcome,
    realizedReturnPct: record.realizedReturnPct,
    notes: record.notes,
  }));
}
