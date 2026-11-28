import { WASTE_THRESHOLD_SUBJECT_TYPE } from "../waste-exception-rules";
import { syncCompanyWasteExceptions } from "../waste-exception-service";
import type { AdapterScope, ExceptionAdapter } from "./types";

/** EXC-04.merma: snapshots congelados INV-04 y mermas fuera de umbral → `exceptions`. */
export const wasteThresholdAdapter: ExceptionAdapter = {
  subjectType: WASTE_THRESHOLD_SUBJECT_TYPE,
  async run({ companyId, branchId }: AdapterScope): Promise<number> {
    const res = await syncCompanyWasteExceptions({ companyId, branchId });
    return res.raised;
  },
};
