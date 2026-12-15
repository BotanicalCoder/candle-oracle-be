import {
  Model,
  type CreationOptional,
  type InferAttributes,
  type InferCreationAttributes,
} from "sequelize";

export class BacktestRunModel extends Model<
  InferAttributes<BacktestRunModel>,
  InferCreationAttributes<BacktestRunModel>
> {
  declare id: CreationOptional<number>;
  declare createdAt: CreationOptional<Date>;
  declare configData: unknown;
  declare resultData: unknown;
}
