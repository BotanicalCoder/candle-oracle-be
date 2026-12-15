/**
 * File Overview: src/services/modeManager.ts
 * What: Provides reusable domain logic used by the backend and agent workflows.
 * Why: Keeps business rules and persistence details out of routes, tools, and orchestration code.
 * How: Exposes typed helpers that compose calculations, storage, formatting, and workflow-specific rules around one service concern.
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { config, parseExchangeProvider, resolveExchangeRuntimeConfig } from "../config";
import type { ExchangeProvider, ModeState, TradeMarket, TradeMode } from "../types/trade";

const MODE_FILE_PATH = path.resolve(process.cwd(), "data/system/mode.json");

type SetModeOptions = {
  confirmLive?: boolean;
};

function defaultModeState(): ModeState {
  return {
    mode: "demo",
    market: "spot",
    provider: config.demoExchangeProvider,
    updatedAt: new Date().toISOString()
  };
}

function normalizeMode(value: unknown): TradeMode {
  return value === "live" ? "live" : "demo";
}

function normalizeMarket(value: unknown): TradeMarket {
  return value === "futures" ? "futures" : "spot";
}

function defaultProviderForMode(mode: TradeMode): ExchangeProvider {
  return mode === "live" ? config.liveExchangeProvider : config.demoExchangeProvider;
}

function normalizeProvider(value: unknown, mode: TradeMode): ExchangeProvider {
  // Runtime mode state is locked to Binance so only trade environment switches remain.
  if (typeof value !== "string") {
    return defaultProviderForMode(mode);
  }

  return parseExchangeProvider(value) === "binance"
    ? "binance"
    : defaultProviderForMode(mode);
}

async function ensureModeDir(): Promise<void> {
  await mkdir(path.dirname(MODE_FILE_PATH), { recursive: true });
}

export async function getModeState(): Promise<ModeState> {
  await ensureModeDir();

  try {
    const raw = await readFile(MODE_FILE_PATH, "utf8");
    const parsed = JSON.parse(raw) as Partial<ModeState>;
    const mode = normalizeMode(parsed.mode);
    return {
      // Normalize persisted values so the rest of the app can trust the shape of the state.
      mode,
      market: normalizeMarket(parsed.market),
      provider: normalizeProvider(parsed.provider, mode),
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : new Date().toISOString()
    };
  } catch {
    // Fall through to default.
  }

  const state = defaultModeState();
  await writeFile(MODE_FILE_PATH, JSON.stringify(state, null, 2), "utf8");
  return state;
}

export async function getTradeMode(): Promise<TradeMode> {
  const state = await getModeState();
  return state.mode;
}

export async function setTradeMode(
  input: { mode: TradeMode; market: TradeMarket; provider: ExchangeProvider },
  options: SetModeOptions = {}
): Promise<ModeState> {
  const provider: ExchangeProvider = "binance";
  const currentState = await getModeState();

  if (input.mode === "live") {
    // Gate live trading behind both config and an explicit confirmation step.
    if (config.liveTradingEnabled !== true) {
      throw new Error("Live mode is disabled. Set LIVE_TRADING_ENABLED=true to allow switching to live.");
    }

    const switchingIntoLive = currentState.mode !== "live";
    if (switchingIntoLive && options.confirmLive !== true) {
      throw new Error("Live mode requires explicit confirmation. Pass confirmLive=true.");
    }

    const resolved = resolveExchangeRuntimeConfig(provider, "live", input.market);
    const hasCredentials = Boolean(resolved.apiKey && resolved.apiSecret);

    // Refuse the switch early if the selected live venue is not fully configured.
    if (!hasCredentials) {
      throw new Error(
        input.market === "futures"
          ? "Binance live futures API credentials are required."
          : "Binance live spot API credentials are required."
      );
    }
  }

  const nextState: ModeState = {
    mode: input.mode,
    market: input.market,
    provider,
    updatedAt: new Date().toISOString()
  };

  // Persist the full normalized snapshot so future reads do not depend on transient process state.
  await ensureModeDir();
  await writeFile(MODE_FILE_PATH, JSON.stringify(nextState, null, 2), "utf8");
  return nextState;
}
