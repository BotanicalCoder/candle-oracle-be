import { readFile } from "node:fs/promises";

import { runWalkForwardBacktest } from "../src/services/walkForwardBacktest";
import type { AssetMarket, Candle, Timeframe } from "../src/types/analysis";

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const inputPath = arg("input");
if (!inputPath) {
  throw new Error("Usage: npm run backtest:walk-forward -- --input candles.json --pair BTCUSDT --timeframe 1h");
}

const raw = JSON.parse(await readFile(inputPath, "utf8")) as {
  candles?: Candle[];
  pair?: string;
  marketType?: AssetMarket;
  timeframe?: Timeframe;
};

const candles = raw.candles;
if (!Array.isArray(candles) || candles.length === 0) {
  throw new Error("Input JSON must contain a non-empty candles array.");
}

const result = await runWalkForwardBacktest({
  config: {
    pair: arg("pair") ?? raw.pair ?? "BTCUSDT",
    marketType: (arg("marketType") as AssetMarket | undefined) ?? raw.marketType ?? "crypto",
    timeframe: (arg("timeframe") as Timeframe | undefined) ?? raw.timeframe ?? "1h",
    trainWindowBars: Number(arg("trainWindowBars") ?? 120),
    testWindowBars: Number(arg("testWindowBars") ?? 60),
  },
  candles,
});

console.log(JSON.stringify(result, null, 2));
