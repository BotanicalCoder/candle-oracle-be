import { DataTypes } from "sequelize";

import { ensureDatabaseConnection, getDatabase } from "./database";
import { addColumnIfMissing, addIndexIfMissing } from "./schemaUtils";
import { DeepResearchRecordModel } from "../entities/sequelize";
import { formatDeepResearchText } from "../services/formatDeepResearchText";
import type { DeepResearchReport, SavedDeepResearchEntry } from "../types/research";

type SaveDeepResearchRecordInput = {
  userId: number;
  report: DeepResearchReport;
};

type ListSavedDeepResearchOptions = {
  userId: number;
  limit?: number;
};

let initialized = false;
let syncPromise: Promise<void> | null = null;
let evolutionPromise: Promise<void> | null = null;

function toIsoTimestamp(value: unknown): string {
  if (value instanceof Date) {
    return value.toISOString();
  }

  const parsed = new Date(String(value ?? ""));
  return Number.isNaN(parsed.getTime()) ? new Date(0).toISOString() : parsed.toISOString();
}

function buildTitle(report: DeepResearchReport): string {
  const lead = report.candidates[0];
  if (!lead) {
    return `${report.marketScope} deep research`;
  }

  return `${lead.symbol} lead - ${report.marketScope} deep research`;
}

function toSavedEntry(record: DeepResearchRecordModel): SavedDeepResearchEntry {
  return {
    id: record.id,
    createdAt: toIsoTimestamp(record.createdAt),
    title: record.title,
    focus: record.focus,
    marketScope: record.marketScope,
    asOfDate: record.asOfDate,
    summary: record.summary,
    textReport: record.textReport,
    report: record.reportData,
  };
}

async function ensureStoreReady(): Promise<void> {
  await ensureDatabaseConnection();

  if (!initialized) {
    DeepResearchRecordModel.init(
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
        title: {
          type: DataTypes.STRING,
          allowNull: false,
        },
        focus: {
          type: DataTypes.TEXT,
          allowNull: false,
        },
        marketScope: {
          type: DataTypes.STRING,
          allowNull: false,
          field: "market_scope",
        },
        asOfDate: {
          type: DataTypes.STRING,
          allowNull: false,
          field: "as_of_date",
        },
        summary: {
          type: DataTypes.TEXT,
          allowNull: false,
        },
        textReport: {
          type: DataTypes.TEXT,
          allowNull: false,
          field: "text_report",
        },
        reportData: {
          type: DataTypes.JSONB,
          allowNull: false,
          field: "report_data",
        },
      },
      {
        sequelize: getDatabase(),
        modelName: "DeepResearchRecord",
        tableName: "deep_research_records",
        timestamps: false,
        indexes: [{ fields: ["user_id", "created_at"] }, { fields: ["as_of_date"] }],
      },
    );

    initialized = true;
  }

  if (!syncPromise) {
    syncPromise = DeepResearchRecordModel.sync().then(() => undefined);
  }

  await syncPromise;

  if (!evolutionPromise) {
    evolutionPromise = ensureDeepResearchEvolutionColumns();
  }

  await evolutionPromise;
}

async function ensureDeepResearchEvolutionColumns(): Promise<void> {
  const queryInterface = getDatabase().getQueryInterface();
  const table = await queryInterface.describeTable("deep_research_records");

  await addColumnIfMissing(queryInterface, "deep_research_records", table, "user_id", {
    type: DataTypes.INTEGER,
    allowNull: true,
  });
  await addColumnIfMissing(queryInterface, "deep_research_records", table, "title", {
    type: DataTypes.STRING,
    allowNull: false,
    defaultValue: "Deep research memo",
  });
  await addColumnIfMissing(queryInterface, "deep_research_records", table, "focus", {
    type: DataTypes.TEXT,
    allowNull: false,
    defaultValue: "",
  });
  await addColumnIfMissing(queryInterface, "deep_research_records", table, "market_scope", {
    type: DataTypes.STRING,
    allowNull: false,
    defaultValue: "multi_asset",
  });
  await addColumnIfMissing(queryInterface, "deep_research_records", table, "as_of_date", {
    type: DataTypes.STRING,
    allowNull: false,
    defaultValue: "",
  });
  await addColumnIfMissing(queryInterface, "deep_research_records", table, "summary", {
    type: DataTypes.TEXT,
    allowNull: false,
    defaultValue: "",
  });
  await addColumnIfMissing(queryInterface, "deep_research_records", table, "text_report", {
    type: DataTypes.TEXT,
    allowNull: false,
    defaultValue: "",
  });
  await addColumnIfMissing(queryInterface, "deep_research_records", table, "report_data", {
    type: DataTypes.JSONB,
    allowNull: false,
    defaultValue: {},
  });
  await addIndexIfMissing(queryInterface, "deep_research_records", {
    name: "deep_research_records_user_id_created_at",
    fields: ["user_id", "created_at"],
  });
}

export async function ensureDeepResearchStoreReady(): Promise<void> {
  await ensureStoreReady();
}

export async function saveDeepResearchRecord(
  input: SaveDeepResearchRecordInput,
): Promise<SavedDeepResearchEntry> {
  await ensureStoreReady();

  const created = await DeepResearchRecordModel.create({
    createdAt: new Date(),
    userId: input.userId,
    title: buildTitle(input.report),
    focus: input.report.focus,
    marketScope: input.report.marketScope,
    asOfDate: input.report.asOfDate,
    summary: input.report.summary,
    textReport: formatDeepResearchText(input.report),
    reportData: input.report,
  });

  return toSavedEntry(created);
}

export async function listSavedDeepResearch(
  options: ListSavedDeepResearchOptions,
): Promise<SavedDeepResearchEntry[]> {
  await ensureStoreReady();

  const rows = await DeepResearchRecordModel.findAll({
    where: {
      userId: options.userId,
    },
    order: [["createdAt", "DESC"]],
    limit: options.limit ?? 20,
  });

  return rows.map(toSavedEntry);
}
