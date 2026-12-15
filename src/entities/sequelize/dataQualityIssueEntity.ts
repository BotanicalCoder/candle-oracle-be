import {
  Model,
  type CreationOptional,
  type InferAttributes,
  type InferCreationAttributes,
} from "sequelize";

import type { AssetMarket, DataQualityIssue } from "../../types/analysis";

export class DataQualityIssueModel extends Model<
  InferAttributes<DataQualityIssueModel>,
  InferCreationAttributes<DataQualityIssueModel>
> {
  declare id: CreationOptional<number>;
  declare createdAt: CreationOptional<Date>;
  declare userId: number | null;
  declare pair: string;
  declare marketType: AssetMarket;
  declare issueData: DataQualityIssue;
}
