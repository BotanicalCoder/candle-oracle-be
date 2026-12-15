import { Sequelize } from "sequelize";

import { config } from "../config";

let sequelize: Sequelize | null = null;
let authenticatePromise: Promise<void> | null = null;

function buildDialectOptions(): Record<string, unknown> | undefined {
  if (!config.databaseSsl) {
    return undefined;
  }

  return {
    ssl: {
      require: true,
      rejectUnauthorized: false
    }
  };
}

export function getDatabase(): Sequelize {
  if (!config.databaseUrl) {
    throw new Error(
      "DATABASE_URL is not configured. Set DATABASE_URL to a Postgres connection string."
    );
  }

  if (!sequelize) {
    const dialectOptions = buildDialectOptions();
    sequelize = new Sequelize(config.databaseUrl, {
      dialect: "postgres",
      logging: config.databaseLogging ? console.log : false,
      ...(dialectOptions ? { dialectOptions } : {})
    });
  }

  return sequelize;
}

export async function ensureDatabaseConnection(): Promise<void> {
  const db = getDatabase();
  if (!authenticatePromise) {
    authenticatePromise = db.authenticate().then(() => undefined);
  }

  await authenticatePromise;
}
