/**
 * File Overview: src/server/api.ts
 * What: Exposes the minimal HTTP API for pair analysis.
 * Why: Keeps the runtime focused on analysis instead of scanning or execution.
 * How: Validates request input, runs the analyzer, and returns normalized JSON.
 */

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { URL } from "node:url";

import { config } from "../config";
import type { AnalyzeRequest } from "./analysisApi";
import { logger } from "../utils/logger";
import { buildCalibrationReport } from "../services/calibrationTracking";

type JsonBody = Record<string, unknown>;

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Content-Length", Buffer.byteLength(body));
  res.end(body);
}

async function parseJsonBody<T extends JsonBody>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];

  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  if (chunks.length === 0) {
    return {} as T;
  }

  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) {
    return {} as T;
  }

  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error("Request body must be valid JSON.");
  }
}

async function handleHealth(res: ServerResponse): Promise<void> {
  sendJson(res, 200, { ok: true });
}

async function handleAnalyzeAsset(req: IncomingMessage, res: ServerResponse): Promise<void> {
  await parseJsonBody<AnalyzeRequest>(req);
  sendJson(res, 501, {
    ok: false,
    error: "The legacy API server is retired. Use the NestJS API service.",
  });
}

async function handleCalibrationReport(res: ServerResponse): Promise<void> {
  try {
    sendJson(res, 200, {
      ok: true,
      data: await buildCalibrationReport(),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown calibration error.";
    sendJson(res, 500, { ok: false, error: message });
  }
}

async function handleHistoricalAnalysisVerdict(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== "POST") {
    sendJson(res, 405, { ok: false, error: "Method not allowed." });
    return;
  }

  await parseJsonBody<JsonBody>(req);
  sendJson(res, 501, {
    ok: false,
    error: "The legacy API server is retired. Use the NestJS API service.",
  });
}

async function handleAnalysisFeedback(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method === "GET" || req.method === "POST") {
    if (req.method === "POST") {
      await parseJsonBody<JsonBody>(req);
    }

    sendJson(res, 501, {
      ok: false,
      error: "The legacy API server is retired. Use the NestJS API service.",
    });
    return;
  }

  sendJson(res, 405, { ok: false, error: "Method not allowed." });
}

async function handleAnalysisComments(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== "POST") {
    sendJson(res, 405, { ok: false, error: "Method not allowed." });
    return;
  }

  await parseJsonBody<JsonBody>(req);
  sendJson(res, 501, {
    ok: false,
    error: "The legacy API server is retired. Use the NestJS API service.",
  });
}

async function routeRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const method = req.method ?? "GET";
  const requestUrl = new URL(req.url ?? "/", "http://127.0.0.1");
  const pathname = requestUrl.pathname;

  if (pathname === "/api/health" && method === "GET") {
    await handleHealth(res);
    return;
  }

  if (pathname === "/api/analyze" && method === "POST") {
    await handleAnalyzeAsset(req, res);
    return;
  }

  if (pathname === "/api/calibration-report" && method === "GET") {
    await handleCalibrationReport(res);
    return;
  }

  if (pathname === "/api/historical-analysis-verdict") {
    await handleHistoricalAnalysisVerdict(req, res);
    return;
  }

  if (pathname === "/api/analysis-feedback") {
    await handleAnalysisFeedback(req, res);
    return;
  }

  if (pathname === "/api/analysis-comments") {
    await handleAnalysisComments(req, res);
    return;
  }

  sendJson(res, 404, { error: `Route not found: ${method} ${pathname}` });
}

export async function startApiServer(port = config.apiPort): Promise<void> {
  const server = createServer((req, res) => {
    routeRequest(req, res).catch((error) => {
      const message = error instanceof Error ? error.message : "Unknown server error";
      logger.error(message);
      sendJson(res, 500, { error: message });
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(port, () => resolve());
  });
}
