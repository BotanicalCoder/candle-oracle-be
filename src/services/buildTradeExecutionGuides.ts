import type {
  ConfluenceReport,
  FinalVerdict,
  MarketDataBundle,
  TradeExecutionGuide,
  TradeSetup,
} from "../types/analysis";
import { midpointFromZone } from "./tradeMath";

type BuildTradeExecutionGuidesInput = {
  bundle: MarketDataBundle;
  finalVerdict: FinalVerdict;
  confluence: ConfluenceReport;
  tradeSetups: TradeSetup[];
  invalidationLevels: string[];
  supportLevels: string[];
  resistanceLevels: string[];
};

function resolveBias(
  setup: TradeSetup | undefined,
  confluence: ConfluenceReport,
): TradeExecutionGuide["setupBias"] {
  if (setup?.direction === "long" || setup?.direction === "short") {
    return setup.direction;
  }

  if (confluence.bias === "bullish") {
    return "long";
  }

  if (confluence.bias === "bearish") {
    return "short";
  }

  return "neutral";
}

function resolveStance(
  finalVerdict: FinalVerdict,
  setup: TradeSetup | undefined,
): TradeExecutionGuide["stance"] {
  if (
    setup &&
    (finalVerdict === "strong long setup"
      || finalVerdict === "strong short setup"
      || finalVerdict === "moderate long setup"
      || finalVerdict === "moderate short setup")
  ) {
    return "wait_for_trigger";
  }

  if (finalVerdict === "watchlist only" || finalVerdict === "range trade only") {
    return "wait_for_trigger";
  }

  return "stand_aside";
}

function describeMarketCondition(input: BuildTradeExecutionGuidesInput, bias: TradeExecutionGuide["setupBias"]): string {
  const price = input.bundle.priceContext.lastPrice;
  const regime = input.bundle.volatility.volatilityRegime;
  const liquidity = input.bundle.liquidity.orderBookQuality;
  const priceLabel = typeof price === "number" ? price.toFixed(price >= 100 ? 2 : 4) : "n/a";

  return `Bias is ${bias}, last price is ${priceLabel}, volatility is ${regime}, and order-book quality is ${liquidity}.`;
}

function describeWaitTrigger(
  input: BuildTradeExecutionGuidesInput,
  setup: TradeSetup | undefined,
  bias: TradeExecutionGuide["setupBias"],
): string {
  if (setup) {
    return setup.confirmationTrigger;
  }

  if (bias === "long") {
    return `Wait for price to reclaim support around ${input.supportLevels[0] ?? "the nearest support zone"} and hold it on a closing candle before considering entry.`;
  }

  if (bias === "short") {
    return `Wait for price to reject resistance around ${input.resistanceLevels[0] ?? "the nearest resistance zone"} and fail to reclaim it before considering entry.`;
  }

  return "Wait for a clear breakout or rejection at a major level before planning any leveraged entry.";
}

function describeEntryMethod(
  market: TradeExecutionGuide["market"],
  setup: TradeSetup | undefined,
  stance: TradeExecutionGuide["stance"],
  bias: TradeExecutionGuide["setupBias"],
): string {
  if (!setup || stance === "stand_aside") {
    return market === "margin"
      ? "Do not borrow funds yet. Keep the order ticket empty until a clean trigger appears."
      : "Keep the futures account flat until the trigger prints; there is no edge to force here.";
  }

  const action = bias === "short" ? "sell" : "buy";

  return market === "margin"
    ? `Use isolated ${bias === "short" ? "margin short" : "margin long"} mode. Stage a ${action} limit order inside ${setup.entryZone}, then arm a stop order only after the trigger confirms.`
    : `Use one-way futures mode with a ${action} limit entry in ${setup.entryZone}. If price is breaking out fast, place a stop-limit trigger instead of chasing a market order.`;
}

function buildOrderPlan(
  market: TradeExecutionGuide["market"],
  setup: TradeSetup | undefined,
  stance: TradeExecutionGuide["stance"],
): string[] {
  if (!setup || stance === "stand_aside") {
    return [
      "No entry order yet.",
      "Create an alert at the nearest support and resistance zone.",
      "Re-run analysis after the alert triggers.",
    ];
  }

  const stopType = market === "margin" ? "stop-limit" : "stop-market";

  return [
    `Entry: limit order in ${setup.entryZone}.`,
    `Protection: ${stopType} order just beyond ${setup.invalidationZone}.`,
    `Targets: scale partial profits at ${setup.target1} and let the remainder work toward ${setup.target2}.`,
  ];
}

function describeStopLossPlan(
  setup: TradeSetup | undefined,
  invalidationLevels: string[],
  stance: TradeExecutionGuide["stance"],
): string {
  if (!setup || stance === "stand_aside") {
    return `No live stop should be placed because no trade should be active. The current invalidation reference is ${invalidationLevels[0] ?? "not available"}.`;
  }

  const stopMid = midpointFromZone(setup.invalidationZone);
  const stopLabel = stopMid == null ? setup.invalidationZone : stopMid.toFixed(stopMid >= 100 ? 2 : 4);

  return `Place the hard stop at ${stopLabel} and do not widen it after entry. If price closes through that zone, exit immediately.`;
}

function describeTakeProfitPlan(
  setup: TradeSetup | undefined,
  stance: TradeExecutionGuide["stance"],
): string {
  if (!setup || stance === "stand_aside") {
    return "Do not set profit targets yet; wait for a valid setup first.";
  }

  return `Take 50% off near ${setup.target1}, move the stop toward breakeven after that fill, and trail the rest toward ${setup.target2} only if momentum stays aligned.`;
}

function describeExit(
  market: TradeExecutionGuide["market"],
  setup: TradeSetup | undefined,
  stance: TradeExecutionGuide["stance"],
): string {
  if (!setup || stance === "stand_aside") {
    return "The correct exit is no entry. Preserve capital and wait for structure to improve.";
  }

  return market === "margin"
    ? "Exit the full position if the stop is hit, if the trigger candle is fully invalidated, or if volume dries up before target 1."
    : "Exit immediately on stop hit, on a full invalidation candle against the position, or after target 1 if follow-through stalls and funding/liquidation pressure turns hostile.";
}

function buildChecklist(
  market: TradeExecutionGuide["market"],
  setup: TradeSetup | undefined,
  stance: TradeExecutionGuide["stance"],
): string[] {
  const shared = [
    "Confirm the pair and direction before placing any order.",
    "Set the stop loss first, then size the trade.",
    "Never add to a losing leveraged position out of hope.",
  ];

  if (!setup || stance === "stand_aside") {
    return [
      "Do not place an order until the trigger appears.",
      "Create a price alert instead of forcing a trade.",
      ...shared,
    ];
  }

  return market === "margin"
    ? [
        "Use isolated margin, not cross margin.",
        "Keep borrowed exposure small enough that one stopped trade is routine.",
        "Double-check interest costs and repayment rules before opening.",
        ...shared,
      ]
    : [
        "Use one-way mode and low leverage.",
        "Check liquidation price before submitting the order.",
        "Avoid entering during sudden spikes that skip your stop placement.",
        ...shared,
      ];
}

function leverageNote(market: TradeExecutionGuide["market"]): string {
  return market === "margin"
    ? "If you are new, keep margin leverage modest. Isolated exposure around 1.5x to 2x is easier to manage than aggressive borrowing."
    : "If you are new, keep futures leverage low. Staying around 1x to 3x reduces liquidation risk and gives the stop room to work.";
}

function caution(input: BuildTradeExecutionGuidesInput, stance: TradeExecutionGuide["stance"]): string {
  if (stance === "stand_aside") {
    return `Current verdict is ${input.finalVerdict}, so these instructions are educational rather than a signal to force a trade.`;
  }

  return `Respect the setup only while the present verdict remains ${input.finalVerdict}. Re-run analysis if price reaches the zone without confirmation.`;
}

function buildGuide(
  market: TradeExecutionGuide["market"],
  input: BuildTradeExecutionGuidesInput,
): TradeExecutionGuide {
  const setup = input.tradeSetups[0];
  const setupBias = resolveBias(setup, input.confluence);
  const stance = resolveStance(input.finalVerdict, setup);

  return {
    market,
    stance,
    setupBias,
    marketCondition: describeMarketCondition(input, setupBias),
    whenToEnter: describeWaitTrigger(input, setup, setupBias),
    howToEnter: describeEntryMethod(market, setup, stance, setupBias),
    orderPlan: buildOrderPlan(market, setup, stance),
    stopLossPlan: describeStopLossPlan(setup, input.invalidationLevels, stance),
    takeProfitPlan: describeTakeProfitPlan(setup, stance),
    howToExit: describeExit(market, setup, stance),
    beginnerChecklist: buildChecklist(market, setup, stance),
    leverageNote: leverageNote(market),
    caution: caution(input, stance),
  };
}

export function buildTradeExecutionGuides(
  input: BuildTradeExecutionGuidesInput,
): TradeExecutionGuide[] {
  return [
    buildGuide("margin", input),
    buildGuide("futures", input),
  ];
}
