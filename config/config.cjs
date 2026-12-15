const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');

function isProductionEnv() {
  if (process.env.NODE_ENV === 'production') {
    return true;
  }

  const envFlagIndex = process.argv.indexOf('--env');
  return envFlagIndex >= 0 && process.argv[envFlagIndex + 1] === 'production';
}

function getPreferredEnvPaths() {
  const cwd = process.cwd();
  const baseEnvPath = path.resolve(cwd, '.env');
  const productionEnvPath = path.resolve(cwd, '.env.production');

  return isProductionEnv()
    ? [baseEnvPath, productionEnvPath]
    : [baseEnvPath];
}

for (const envPath of getPreferredEnvPaths()) {
  if (!fs.existsSync(envPath)) {
    continue;
  }

  dotenv.config({
    path: envPath,
    override: true,
  });
}

const enableSsl = process.env.DATABASE_SSL === 'true';

const sharedConfig = {
  use_env_variable: 'DATABASE_URL',
  dialect: 'postgres',
  logging: false,
  ...(enableSsl
    ? {
        dialectOptions: {
          ssl: {
            require: true,
            rejectUnauthorized: false,
          },
        },
      }
    : {}),
};

// This repo is using a single Postgres database during beta, so every
// Sequelize CLI environment points at the same DATABASE_URL.
module.exports = {
  development: sharedConfig,
  test: sharedConfig,
  production: sharedConfig,
};
