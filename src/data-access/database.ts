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

function getConnectionString(): string {
  if (!config.databaseSsl) {
    return config.databaseUrl;
  }

  // pg-connection-string can use sslmode from the URL to replace the explicit
  // `ssl` object below. Keep SSL enabled through dialectOptions so the intended
  // certificate policy is applied consistently for hosted Postgres providers.
  try {
    const connectionUrl = new URL(config.databaseUrl);
    connectionUrl.searchParams.delete("sslmode");
    return connectionUrl.toString();
  } catch {
    return config.databaseUrl;
  }
}

export function getDatabase(): Sequelize {
  if (!config.databaseUrl) {
    throw new Error(
      "DATABASE_URL is not configured. Set DATABASE_URL to a Postgres connection string."
    );
  }

  if (!sequelize) {
    const dialectOptions = buildDialectOptions();
    sequelize = new Sequelize(getConnectionString(), {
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
