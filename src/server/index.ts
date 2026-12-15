/**
 * File Overview: src/server/index.ts
 * What: Handles HTTP server startup and API route orchestration for the backend.
 * Why: Centralizes the backend surface area so transport concerns stay separate from domain services.
 * How: Wires HTTP requests to typed agents and services, then normalizes responses and error handling.
 */

console.error(
  "[error] Legacy API server has been retired. Start the NestJS service in apps/api instead."
);
process.exitCode = 1;
