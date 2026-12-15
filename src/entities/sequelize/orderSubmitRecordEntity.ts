import {
  Model,
  type InferAttributes,
  type InferCreationAttributes,
} from "sequelize";

export type SubmitState = "in_progress" | "completed" | "failed";

export class OrderSubmitRecordModel extends Model<
  InferAttributes<OrderSubmitRecordModel>,
  InferCreationAttributes<OrderSubmitRecordModel>
> {
  declare key: string;
  declare userId: number | null;
  declare state: SubmitState;
  declare attempts: number;
  declare createdAt: Date;
  declare updatedAt: Date;
  declare tradeId: string | null;
  declare lastError: string | null;
}
