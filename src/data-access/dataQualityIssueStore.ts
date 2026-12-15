import {
  DataTypes,
} from "sequelize";

import { ensureDatabaseConnection, getDatabase } from "./database";
import { addColumnIfMissing, addIndexIfMissing } from "./schemaUtils";
import { DataQualityIssueModel } from "../entities/sequelize";
import type { AssetMarket, DataQualityIssue } from "../types/analysis";

let initialized = false;
let syncPromise: Promise<void> | null = null;
let userIdColumnPromise: Promise<void> | null = null;
let indexPromise: Promise<void> | null = null;

async function ensureStoreReady(): Promise<void> {
  await ensureDatabaseConnection();

  if (!initialized) {
    DataQualityIssueModel.init(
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
        pair: {
          type: DataTypes.STRING,
          allowNull: false,
        },
        marketType: {
          type: DataTypes.STRING,
          allowNull: false,
          field: "market_type",
        },
        issueData: {
          type: DataTypes.JSONB,
          allowNull: false,
          field: "issue_data",
        },
      },
      {
        sequelize: getDatabase(),
        modelName: "DataQualityIssue",
        tableName: "data_quality_issues",
        timestamps: false,
        indexes: [
          { fields: ["pair", "created_at"] },
          { fields: ["market_type", "created_at"] },
        ],
      },
    );
    initialized = true;
  }

  if (!syncPromise) {
    syncPromise = DataQualityIssueModel.sync().then(() => undefined);
  }

  await syncPromise;

  if (!userIdColumnPromise) {
    userIdColumnPromise = ensureDataQualityUserIdColumn();
  }

  await userIdColumnPromise;

  if (!indexPromise) {
    indexPromise = ensureDataQualityIndexes();
  }

  await indexPromise;
}

async function ensureDataQualityUserIdColumn(): Promise<void> {
  const queryInterface = getDatabase().getQueryInterface();
  const table = await queryInterface.describeTable("data_quality_issues");

  await addColumnIfMissing(queryInterface, "data_quality_issues", table, "user_id", {
    type: DataTypes.INTEGER,
    allowNull: true,
  });
}

async function ensureDataQualityIndexes(): Promise<void> {
  const queryInterface = getDatabase().getQueryInterface();

  await addIndexIfMissing(queryInterface, "data_quality_issues", {
    name: "data_quality_issues_user_id_created_at",
    fields: ["user_id", "created_at"],
  });
}

export async function logDataQualityIssue(input: {
  userId?: number;
  pair: string;
  marketType: AssetMarket;
  issue: DataQualityIssue;
}): Promise<void> {
  await ensureStoreReady();
  await DataQualityIssueModel.create({
    userId: typeof input.userId === "number" ? input.userId : null,
    pair: input.pair,
    marketType: input.marketType,
    issueData: JSON.parse(JSON.stringify(input.issue)) as DataQualityIssue,
  });
}
