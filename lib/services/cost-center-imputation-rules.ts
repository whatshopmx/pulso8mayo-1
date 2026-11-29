/**
 * FIN-03.a — Reglas puras de imputación explícita a centro de costo.
 *
 * Garantías:
 * 1. Si no existe centro explícito (`costCenterId === null/undefined`), la fuente
 *    se clasifica en `UNASSIGNED` ("Sin imputar").
 * 2. NUNCA se infiere un centro de costo a partir de nombre, descripción,
 *    categoría textual o cuenta bancaria.
 * 3. Cuando sí viene `costCenterId`, se valida pertenencia a la empresa y
 *    vigencia (`active === true`).
 */

export const UNASSIGNED_COST_CENTER_CODE = "UNASSIGNED" as const;
export const UNASSIGNED_COST_CENTER_NAME = "Sin imputar" as const;

export interface CostCenterCatalogEntry {
  id: string;
  companyId: string;
  code: string;
  name: string;
  accountingLine?: string | null;
  active: boolean;
}

export interface CostCenterImputationResult {
  costCenterId: string | null;
  code: string;
  name: string;
  isUnassigned: boolean;
  inferred: false;
}

export function resolveExplicitCostCenter(params: {
  companyId: string;
  requestedCostCenterId?: string | null;
  catalogById: Map<string, CostCenterCatalogEntry>;
}):
  | { ok: true; imputation: CostCenterImputationResult }
  | { ok: false; statusCode: 404 | 409; error: string } {
  const rawId = params.requestedCostCenterId?.trim() || null;
  if (!rawId) {
    return {
      ok: true,
      imputation: {
        costCenterId: null,
        code: UNASSIGNED_COST_CENTER_CODE,
        name: UNASSIGNED_COST_CENTER_NAME,
        isUnassigned: true,
        inferred: false,
      },
    };
  }

  const cc = params.catalogById.get(rawId);
  if (!cc || cc.companyId !== params.companyId) {
    return {
      ok: false,
      statusCode: 404,
      error: "Centro de costo no encontrado para esta empresa.",
    };
  }

  if (!cc.active) {
    return {
      ok: false,
      statusCode: 409,
      error: `El centro de costo ${cc.code} (${cc.name}) no está vigente/activo.`,
    };
  }

  return {
    ok: true,
    imputation: {
      costCenterId: cc.id,
      code: cc.code,
      name: cc.name,
      isUnassigned: false,
      inferred: false,
    },
  };
}
