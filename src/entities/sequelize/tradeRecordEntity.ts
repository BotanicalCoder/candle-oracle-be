import {
  Model,
  type CreationOptional,
  type InferAttributes,
  type InferCreationAttributes,
} from "sequelize";

import type { AnalysisFilterSnapshot } from "../../types/analysis";
import type { TradeRecord } from "../../types/trade";

export class TradeRecordModel extends Model<
  InferAttributes<TradeRecordModel>,
  InferCreationAttributes<TradeRecordModel>
> {
  declare id: string;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;
  declare userId: number | null;
  declare tradeDate: string;
  declare pair: string;
  declare status: string;
  declare mode: string;
  declare market: string;
  declare provider: string;
  declare filtersData: AnalysisFilterSnapshot | null;
  declare tradeData: TradeRecord;
}
