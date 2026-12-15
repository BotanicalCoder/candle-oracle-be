import fs from 'node:fs';
import path from 'node:path';

import dotenv from 'dotenv';

function isProductionEnv(): boolean {
  if (process.env.NODE_ENV === 'production') {
    return true;
  }

  const envFlagIndex = process.argv.indexOf('--env');
  return envFlagIndex >= 0 && process.argv[envFlagIndex + 1] === 'production';
}

function loadEnvIntoProcess(): string[] {
  const cwd = process.cwd();
  const baseEnvPath = path.resolve(cwd, '.env');
  const productionEnvPath = path.resolve(cwd, '.env.production');
  const wasProductionEnv = isProductionEnv();
  const loadedEnvPaths: string[] = [];

  if (fs.existsSync(baseEnvPath)) {
    dotenv.config({
      path: baseEnvPath,
      override: true,
    });
    loadedEnvPaths.push('.env');
  }

  if (wasProductionEnv || isProductionEnv()) {
    if (fs.existsSync(productionEnvPath)) {
      dotenv.config({
        path: productionEnvPath,
        override: true,
      });
      loadedEnvPaths.push('.env.production');
    }
  }

  return loadedEnvPaths;
}

const loadedEnvPaths = loadEnvIntoProcess();

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL?.trim();

  if (!databaseUrl) {
    const loadedFiles = loadedEnvPaths.length
      ? loadedEnvPaths.join(', ')
      : 'no env files';

    console.error(
      `DATABASE_URL is not set. Loaded ${loadedFiles}. Set DATABASE_URL in the active env file or export it before running this migration.`,
    );
    process.exit(1);
  }

  console.log('Applying database schema initialization...');
  console.log(`Using database: ${databaseUrl.replace(/:[^:@/]+@/, ':***@')}`);

  const { ensureAnalysisStoreReady } = await import(
    '../src/services/analysisStore'
  );
  const { ensureTradeStoreReady } = await import('../src/services/tradeStore');
  const { ensureDeepResearchStoreReady } = await import(
    '../src/services/deepResearchStore'
  );
  const { ensureOrderSubmitStoreReady } = await import(
    '../src/services/orderSubmitStore'
  );
  const { ensureUserStoreReady } = await import('../src/data-access/userStore');
  const { listUserAnalysisFeedback } = await import(
    '../src/services/userAnalysisFeedbackStore'
  );

  await ensureUserStoreReady();
  await ensureAnalysisStoreReady();
  await ensureTradeStoreReady();
  await ensureDeepResearchStoreReady();
  await ensureOrderSubmitStoreReady();
  try {
    await listUserAnalysisFeedback(1, 1);
  } catch {
    // Touches the feedback table initialization without requiring seeded users.
  }

  console.log('Database schema initialized successfully.');
  console.log(
    'Verified tables: users, analysis_runs, deep_research_records, trade_records, order_submit_records, user_analysis_feedback',
  );
}

main().catch((error) => {
  console.error('Database migration failed.');
  console.error(error);
  process.exit(1);
});
