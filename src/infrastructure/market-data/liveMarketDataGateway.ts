import { createAnalysisHistoryOptions, marketDataAdapter } from "../../tools/marketData";
import type { AssetMarket, HistoricalRange, MarketDataBundle } from "../../types/analysis";
import type { MarketDataGateway } from "../../application/analysis/contracts";

export const liveMarketDataGateway: MarketDataGateway = {
  fetchMarketDataBundle(
    assetInput: string,
    enableNewsContext: boolean,
    historyFilter: {
      historyRange: HistoricalRange;
      startDate: string | null;
      endDate: string | null;
    },
    marketType?: AssetMarket
  ): Promise<MarketDataBundle> {
    return marketDataAdapter.fetchMarketDataBundle(
      assetInput,
      enableNewsContext,
      createAnalysisHistoryOptions(
        historyFilter.historyRange,
        historyFilter.startDate,
        historyFilter.endDate
      ),
      marketType
    );
  }
};
