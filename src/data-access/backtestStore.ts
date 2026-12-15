import {
  DataTypes,
} from "sequelize";

import { ensureDatabaseConnection, getDatabase } from "./database";
import { BacktestRunModel } from "../entities/sequelize";

let initialized = false;
let syncPromise: Promise<void> | null = null;

async function ensureStoreReady(): Promise<void> {
  await ensureDatabaseConnection();

  if (!initialized) {
    BacktestRunModel.init(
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
        configData: {
          type: DataTypes.JSONB,
          allowNull: false,
          field: "config_data",
        },
        resultData: {
          type: DataTypes.JSONB,
          allowNull: false,
          field: "result_data",
        },
      },
      {
        sequelize: getDatabase(),
        modelName: "BacktestRun",
        tableName: "backtest_runs",
        timestamps: false,
        indexes: [{ fields: ["created_at"] }],
      },
    );
    initialized = true;
  }

  if (!syncPromise) {
    syncPromise = BacktestRunModel.sync().then(() => undefined);
  }

  await syncPromise;
}

export async function persistBacktestRun(input: {
  config: unknown;
  result: unknown;
}): Promise<number | null> {
  try {
    await ensureStoreReady();
    const record = await BacktestRunModel.create({
      configData: JSON.parse(JSON.stringify(input.config)),
      resultData: JSON.parse(JSON.stringify(input.result)),
    });
    return record.id;
  } catch {
    return null;
  }
}
