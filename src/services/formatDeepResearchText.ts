import type {
  DeepResearchCandidate,
  DeepResearchReport,
  DeepResearchTimeframeSignal,
} from "../types/research";

function renderSignal(signal: DeepResearchTimeframeSignal): string {
  return [
    `- ${signal.timeframe} | ${signal.bias} | ${signal.confidence}% confidence`,
    `  Entry zone: ${signal.entryZone}`,
    `  Confirmation: ${signal.confirmationTrigger}`,
    `  Take profit: ${signal.takeProfitZone}`,
    `  Stop loss: ${signal.stopLossZone}`,
    `  Exit plan: ${signal.exitPlan}`,
  ].join("\n");
}

function renderCandidate(candidate: DeepResearchCandidate): string {
  return [
    `## ${candidate.symbol} - ${candidate.assetName}`,
    `Market: ${candidate.market}`,
    `Strategic lens: ${candidate.strategicLens}`,
    "",
    `Primary thesis: ${candidate.primaryThesis}`,
    `Catalyst summary: ${candidate.catalystSummary}`,
    `Technical summary: ${candidate.technicalSummary}`,
    `Liquidity summary: ${candidate.liquiditySummary}`,
    `Rumor/news edge: ${candidate.rumorNewsEdge}`,
    `Alternative edge: ${candidate.alternativeEdge}`,
    "",
    "Key catalysts:",
    ...candidate.keyCatalysts.map((item) => `- ${item}`),
    "",
    "Invalidation signals:",
    ...candidate.invalidationSignals.map((item) => `- ${item}`),
    "",
    "Entry checklist:",
    ...candidate.entryChecklist.map((item) => `- ${item}`),
    "",
    "Exit checklist:",
    ...candidate.exitChecklist.map((item) => `- ${item}`),
    "",
    "Timeframe signals:",
    ...candidate.timeframeSignals.map(renderSignal),
    "",
    "Sources:",
    ...candidate.supportingSources.map((source) => `- ${source.title}: ${source.url}`),
  ].join("\n");
}

export function formatDeepResearchText(report: DeepResearchReport): string {
  return [
    `# Deep Research Memo`,
    `Generated: ${report.generatedAt}`,
    `As of date: ${report.asOfDate}`,
    `Market scope: ${report.marketScope}`,
    `Focus: ${report.focus}`,
    "",
    `Summary: ${report.summary}`,
    `Market narrative: ${report.marketNarrative}`,
    `Baseline principle: ${report.baselinePrinciple}`,
    "",
    "Operating principles:",
    ...report.operatingPrinciples.map((item) => `- ${item}`),
    "",
    ...(report.candidates.length > 0
      ? report.candidates.map(renderCandidate)
      : ["No confirmed candidates met the multi-site evidence threshold."]),
    "",
    `Disclaimer: ${report.disclaimer}`,
  ].join("\n");
}
