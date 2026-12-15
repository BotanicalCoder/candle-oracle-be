import {
  Model,
  type CreationOptional,
  type InferAttributes,
  type InferCreationAttributes,
} from "sequelize";

import type { DeepResearchMarket, DeepResearchReport } from "../../types/research";

export class DeepResearchRecordModel extends Model<
  InferAttributes<DeepResearchRecordModel>,
  InferCreationAttributes<DeepResearchRecordModel>
> {
  declare id: CreationOptional<number>;
  declare createdAt: CreationOptional<Date>;
  declare userId: number | null;
  declare title: string;
  declare focus: string;
  declare marketScope: DeepResearchMarket;
  declare asOfDate: string;
  declare summary: string;
  declare textReport: string;
  declare reportData: DeepResearchReport;
}
