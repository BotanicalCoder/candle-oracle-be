/**
 * File Overview: src/utils/logger.ts
 * What: Provides small utility helpers that support validation, scoring, and logging.
 * Why: Avoids repeating low-level plumbing across the codebase.
 * How: Packages focused shared helpers for cross-cutting concerns used by higher-level modules.
 */

export const logger = {
  info(_message: string): void {
    // Successful runs should stay quiet and write only to files by default.
  },
  warn(_message: string): void {
    // Non-fatal warnings are suppressed from the CLI by default.
  },
  error(message: string): void {
    console.error(`[error] ${message}`);
  }
};
