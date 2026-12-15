import {
  DataTypes,
  Model,
  type CreationOptional,
  type InferAttributes,
  type InferCreationAttributes,
} from "sequelize";

import { config } from "../config";
import { featureFlags } from "../config";
import { ensureDatabaseConnection, getDatabase } from "./database";
import { listCalibrationHistoryRecords } from "./analysisStore";
import { outcomeForMethodVote } from "./calibrationTracking";
import type { AdaptiveWeightMultipliers } from "../domain/analysis/orchestrator";
import type { DetectedRegime, MethodName } from "../types/analysis";

class MethodWeightAuditModel extends Model<
  InferAttributes<MethodWeightAuditModel>,
  InferCreationAttributes<MethodWeightAuditModel>
> {
  declare id: CreationOptional<number>;
  declare createdAt: CreationOptional<Date>;
  declare regime: DetectedRegime;
  declare method: MethodName;
  declare oldWeight: number;
  declare newWeight: number;
  declare sampleSize: number;
}

let initialized = false;
let syncPromise: Promise<void> | null = null;

const DEFAULT_MULTIPLIER = 1;
const METHODS: MethodName[] = [
  "trend_following",
  "mean_reversion",
  "momentum",
  "volume_orderflow",
  "sentiment_news",
];

function clampMultiplier(value: number, sampleSize: number): number {
  const bounded = Math.max(0.65, Math.min(1.35, value));
  if (sampleSize < config.adaptiveWeightMinSampleSize * 2) {
    return Number((1 + (bounded - 1) * 0.5).toFixed(4));
  }

  return Number(bounded.toFixed(4));
}

async function ensureStoreReady(): Promise<void> {
  await ensureDatabaseConnection();

  if (!initialized) {
    MethodWeightAuditModel.init(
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
        regime: {
          type: DataTypes.STRING,
          allowNull: false,
        },
        method: {
          type: DataTypes.STRING,
          allowNull: false,
        },
        oldWeight: {
          type: DataTypes.FLOAT,
          allowNull: false,
          field: "old_weight",
        },
        newWeight: {
          type: DataTypes.FLOAT,
          allowNull: false,
          field: "new_weight",
        },
        sampleSize: {
          type: DataTypes.INTEGER,
          allowNull: false,
          field: "sample_size",
        },
      },
      {
        sequelize: getDatabase(),
        modelName: "MethodWeightAudit",
        tableName: "method_weight_audits",
        timestamps: false,
        indexes: [
          { fields: ["regime", "method", "created_at"] },
          { fields: ["created_at"] },
        ],
      },
    );

    initialized = true;
  }

  if (!syncPromise) {
    syncPromise = MethodWeightAuditModel.sync().then(() => undefined);
  }

  await syncPromise;
}

async function latestMultiplier(
  regime: DetectedRegime,
  method: MethodName,
): Promise<number> {
  const audit = await MethodWeightAuditModel.findOne({
    where: {
      regime,
      method,
    },
    order: [["id", "DESC"]],
  });

  return audit?.newWeight ?? DEFAULT_MULTIPLIER;
}

export async function getAdaptiveMethodWeightMultipliers(): Promise<AdaptiveWeightMultipliers> {
  if (!featureFlags.isAdaptiveWeightingEnabled()) {
    return {};
  }

  try {
    await ensureStoreReady();
    const audits = await MethodWeightAuditModel.findAll({
      order: [["id", "ASC"]],
    });
    const multipliers: AdaptiveWeightMultipliers = {};

    for (const audit of audits) {
      multipliers[audit.regime] = {
        ...(multipliers[audit.regime] ?? {}),
        [audit.method]: audit.newWeight,
      };
    }

    return multipliers;
  } catch {
    return {};
  }
}

export async function recalculateAdaptiveMethodWeights(): Promise<{
  evaluated: number;
  updated: number;
}> {
  await ensureStoreReady();
  const records = await listCalibrationHistoryRecords();
  let evaluated = 0;
  let updated = 0;

  for (const regime of [
    "trending_up",
    "trending_down",
    "ranging",
    "high_volatility",
    "low_volatility",
  ] as DetectedRegime[]) {
    for (const method of METHODS) {
      const samples = records
        .map((record) => {
          const methodVote = record.methodBreakdown?.find(
            (entry) => entry.method === method,
          );
          const methodOutcome = methodVote
            ? outcomeForMethodVote(record, methodVote.verdict)
            : null;

          return {
            record,
            methodOutcome,
          };
        })
        .filter(
          (sample) =>
            sample.record.regime?.regime === regime &&
            sample.methodOutcome !== null &&
            sample.methodOutcome !== "flat",
        );
      evaluated += 1;

      if (samples.length < config.adaptiveWeightMinSampleSize) {
        continue;
      }

      const wins = samples.filter((sample) => sample.methodOutcome === "win").length;
      const winRate = wins / samples.length;
      const target = clampMultiplier(0.7 + winRate * 0.6, samples.length);
      const oldWeight = await latestMultiplier(regime, method);

      if (Math.abs(target - oldWeight) < 0.01) {
        continue;
      }

      await MethodWeightAuditModel.create({
        regime,
        method,
        oldWeight,
        newWeight: target,
        sampleSize: samples.length,
      });
      updated += 1;
    }
  }

  return {
    evaluated,
    updated,
  };
}
