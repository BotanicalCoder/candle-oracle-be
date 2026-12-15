import type { AnalysisHistoryRepository } from "../../application/analysis/contracts";
import { persistAnalysisRecord } from "../../data-access/analysisStore";

export const sequelizeAnalysisHistoryRepository: AnalysisHistoryRepository = {
  persist(record) {
    return persistAnalysisRecord(record);
  }
};
