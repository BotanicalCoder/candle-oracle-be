/**
 * File Overview: src/index.ts
 * What: Provides the package entry point for the core runtime.
 * Why: Gives the runtime one stable place to start backend execution.
 * How: Loads config, boots the API server, and reports startup failures through a single entry path.
 */

import { config } from "./config";
import { startApiServer } from "./server/api";

startApiServer(config.apiPort).catch((error) => {
  const message = error instanceof Error ? error.message : "Unknown API startup error";
  console.error(`[error] ${message}`);
  process.exitCode = 1;
});
