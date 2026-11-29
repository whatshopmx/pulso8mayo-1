/**
 * FIN-03.a — Servicio DB de validación e imputación explícita de centro de costo.
 */
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { costCenters } from "@/lib/db/schema";
import { ApiError } from "@/lib/api/error";
import {
  resolveExplicitCostCenter,
  type CostCenterCatalogEntry,
  type CostCenterImputationResult,
} from "./cost-center-imputation-rules";

export async function validateExplicitCostCenterInDb(params: {
  companyId: string;
  requestedCostCenterId?: string | null;
}): Promise<CostCenterImputationResult> {
  const rawId = params.requestedCostCenterId?.trim() || null;
  const catalogById = new Map<string, CostCenterCatalogEntry>();

  if (rawId) {
    const [row] = await db
      .select({
        id: costCenters.id,
        companyId: costCenters.companyId,
        code: costCenters.code,
        name: costCenters.name,
        accountingLine: costCenters.accountingLine,
        active: costCenters.active,
      })
      .from(costCenters)
      .where(and(eq(costCenters.id, rawId), eq(costCenters.companyId, params.companyId)))
      .limit(1);
    if (row) {
      catalogById.set(row.id, {
        ...row,
        active: row.active !== false,
      });
    }
  }

  const res = resolveExplicitCostCenter({
    companyId: params.companyId,
    requestedCostCenterId: rawId,
    catalogById,
  });
  if ("error" in res) {
    throw res.statusCode === 409 ? ApiError.conflict(res.error) : ApiError.notFound(res.error);
  }
  return res.imputation;
}
