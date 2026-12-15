import {
  Model,
  type CreationOptional,
  type InferAttributes,
  type InferCreationAttributes,
} from "sequelize";

import type { UserAnalysisFeedback } from "../../types/analysis";

type FeedbackAction = UserAnalysisFeedback["action"];
type FeedbackOutcome = NonNullable<UserAnalysisFeedback["userOutcome"]>;

export class UserAnalysisFeedbackModel extends Model<
  InferAttributes<UserAnalysisFeedbackModel>,
  InferCreationAttributes<UserAnalysisFeedbackModel>
> {
  declare id: CreationOptional<number>;
  declare createdAt: CreationOptional<Date>;
  declare userId: number | null;
  declare analysisRunId: number;
  declare action: FeedbackAction;
  declare userOutcome: FeedbackOutcome | null;
  declare realizedReturnPct: number | null;
  declare notes: string | null;
}
