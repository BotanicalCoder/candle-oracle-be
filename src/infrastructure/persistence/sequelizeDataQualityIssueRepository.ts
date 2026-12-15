import type { DataQualityIssueRepository } from "../../application/analysis/contracts";
import { logDataQualityIssue } from "../../data-access/dataQualityIssueStore";

export const sequelizeDataQualityIssueRepository: DataQualityIssueRepository = {
  log(input) {
    return logDataQualityIssue(input);
  },
};
