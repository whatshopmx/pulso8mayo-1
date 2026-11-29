/**
 * FIN-02.a — Reglas puras del contrato de cierre financiero.
 *
 * - Distingue explícitamente datos faltantes **bloqueantes** (impiden cerrar)
 *   de datos faltantes **provisionales** (permiten cerrar únicamente declarando
 *   `provisionality = "PROVISIONAL"`).
 * - Valida ventana (año/mes), motivo de reapertura (10..500 chars) y rol >= ADMIN.
 */
import { roleIsAtLeast } from "@/lib/permissions";
import type {
  FinancialCloseMissingItem,
  FinancialCloseProvisionality,
} from "@/lib/db/schema/financial-period-closes";

export const FINANCIAL_CLOSE_REOPEN_MIN_ROLE = "ADMIN" as const;

export interface FinancialCloseReadinessInput {
  pendingStockCountCount?: number;
  unapprovedPayrollCount?: number;
  unreconciledCriticalBankCount?: number;
  estimatedFoodCostBranches?: number;
  estimatedCommissionBranches?: number;
  unassignedCostCenterExpenseCount?: number;
}

export interface FinancialCloseReadiness {
  canClose: boolean;
  provisionality: FinancialCloseProvisionality;
  blocking: FinancialCloseMissingItem[];
  provisional: FinancialCloseMissingItem[];
  missingData: FinancialCloseMissingItem[];
}

export function validateYearMonth(
  year: number,
  month: number,
): { ok: true } | { ok: false; error: string } {
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    return { ok: false, error: `Año financiero inválido: ${year}` };
  }
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    return { ok: false, error: `Mes financiero inválido: ${month}` };
  }
  return { ok: true };
}

export function evaluateFinancialCloseReadiness(
  input: FinancialCloseReadinessInput,
): FinancialCloseReadiness {
  const blocking: FinancialCloseMissingItem[] = [];
  const provisional: FinancialCloseMissingItem[] = [];

  if ((input.pendingStockCountCount ?? 0) > 0) {
    blocking.push({
      code: "PENDING_STOCK_COUNTS",
      severity: "BLOCKING",
      message: `Existen ${input.pendingStockCountCount} conteo(s) físico(s) sin aprobar (INV-03).`,
    });
  }
  if ((input.unapprovedPayrollCount ?? 0) > 0) {
    blocking.push({
      code: "UNAPPROVED_PAYROLL",
      severity: "BLOCKING",
      message: `Existen ${input.unapprovedPayrollCount} corrida(s) de nómina sin aprobar en el período.`,
    });
  }
  if ((input.unreconciledCriticalBankCount ?? 0) > 0) {
    blocking.push({
      code: "UNRECONCILED_CRITICAL_BANK",
      severity: "BLOCKING",
      message: `Existen ${input.unreconciledCriticalBankCount} partida(s) bancaria(s) crítica(s) sin conciliar.`,
    });
  }

  if ((input.estimatedFoodCostBranches ?? 0) > 0) {
    provisional.push({
      code: "ESTIMATED_FOOD_COST",
      severity: "PROVISIONAL",
      message: `${input.estimatedFoodCostBranches} sucursal(es) usan costo de alimentos estimado/fallback.`,
    });
  }
  if ((input.estimatedCommissionBranches ?? 0) > 0) {
    provisional.push({
      code: "ESTIMATED_COMMISSIONS",
      severity: "PROVISIONAL",
      message: `${input.estimatedCommissionBranches} sucursal(es) tienen comisiones estimadas pendientes de conciliación.`,
    });
  }
  if ((input.unassignedCostCenterExpenseCount ?? 0) > 0) {
    provisional.push({
      code: "UNASSIGNED_COST_CENTERS",
      severity: "PROVISIONAL",
      message: `${input.unassignedCostCenterExpenseCount} egreso(s) permanecen en categoría "Sin imputar".`,
    });
  }

  const canClose = blocking.length === 0;
  const provisionality: FinancialCloseProvisionality =
    provisional.length > 0 ? "PROVISIONAL" : "FIRM";

  return {
    canClose,
    provisionality,
    blocking,
    provisional,
    missingData: [...blocking, ...provisional],
  };
}

export function validateFinancialCloseReopen(params: {
  actorRole: string;
  reason?: string | null;
}): { ok: true; reason: string } | { ok: false; statusCode: 400 | 403; error: string } {
  if (!roleIsAtLeast(params.actorRole, FINANCIAL_CLOSE_REOPEN_MIN_ROLE)) {
    return {
      ok: false,
      statusCode: 403,
      error: `Reabrir un cierre financiero exige rol >= ${FINANCIAL_CLOSE_REOPEN_MIN_ROLE}.`,
    };
  }
  const trimmed = (params.reason ?? "").trim();
  if (trimmed.length < 10 || trimmed.length > 500) {
    return {
      ok: false,
      statusCode: 400,
      error: "El motivo de reapertura es obligatorio (10 a 500 caracteres).",
    };
  }
  return { ok: true, reason: trimmed };
}
