/**
 * FIN-02.b — Lectura inmutable de P&L congelado por período cerrado.
 *
 * Garantías:
 * 1. `freezePeriodPnLClose` congela valores, fuentes y costo laboral consistente
 *    con el snapshot aprobado de nómina (`NOM-03`/`NOM-05`) dentro del registro
 *    versionado `financial_period_close_versions` (`FIN-02.a`).
 * 2. `readFrozenPeriodPnL` lee EXCLUSIVAMENTE el snapshot congelado (por versión
 *    activa `CLOSED` o versión histórica explícita): cambios operativos
 *    posteriores nunca alteran el P&L histórico.
 */
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { financialPeriodCloseVersions } from "@/lib/db/schema";
import {
  closeFinancialPeriodContract,
  type FinancialCloseVersionRow,
} from "./financial-close-contract-service";
import type { FinancialCloseReadinessInput } from "./financial-close-contract-rules";

export interface FrozenBranchPnLEntry {
  branchId: string;
  branchName: string;
  salesCents: number;
  foodCostCents: number;
  wasteCents: number;
  laborCostCents: number;
  laborSource: "APPROVED_PAYROLL_SNAPSHOT" | "OPERATIONAL_MEASURED" | "ESTIMATED";
  operatingExpensesCents: number;
  commissionsCents: number;
  operatingProfitCents: number;
  weakestSource: string;
}

export interface FrozenPeriodPnLPayload {
  year: number;
  month: number;
  frozenAt: string;
  laborConsistentWithApprovedPayroll: boolean;
  branches: FrozenBranchPnLEntry[];
}

export async function freezePeriodPnLClose(params: {
  companyId: string;
  year: number;
  month: number;
  actorId: string;
  branches: FrozenBranchPnLEntry[];
  readinessInput?: FinancialCloseReadinessInput;
  closeReason?: string | null;
}): Promise<{ close: FinancialCloseVersionRow; alreadyClosed: boolean; payload: FrozenPeriodPnLPayload }> {
  const laborConsistentWithApprovedPayroll = params.branches.every(
    (b) => b.laborSource === "APPROVED_PAYROLL_SNAPSHOT",
  );
  const payload: FrozenPeriodPnLPayload = {
    year: params.year,
    month: params.month,
    frozenAt: new Date().toISOString(),
    laborConsistentWithApprovedPayroll,
    branches: params.branches,
  };

  const res = await closeFinancialPeriodContract({
    companyId: params.companyId,
    year: params.year,
    month: params.month,
    actorId: params.actorId,
    closeReason: params.closeReason,
    readinessInput: params.readinessInput,
    snapshotPayload: payload as unknown as Record<string, unknown>,
  });

  return {
    close: res.close,
    alreadyClosed: res.alreadyClosed,
    payload: (res.close.snapshotPayload as unknown as FrozenPeriodPnLPayload) ?? payload,
  };
}

/**
 * Lectura histórica congelada: lee exclusivamente `financial_period_close_versions`
 * sin recalcular contra tablas operativas vigentes.
 */
export async function readFrozenPeriodPnL(params: {
  companyId: string;
  year: number;
  month: number;
  version?: number;
}): Promise<{
  version: number;
  state: string;
  provisionality: string;
  payload: FrozenPeriodPnLPayload | null;
} | null> {
  const conditions = [
    eq(financialPeriodCloseVersions.companyId, params.companyId),
    eq(financialPeriodCloseVersions.year, params.year),
    eq(financialPeriodCloseVersions.month, params.month),
  ];
  if (params.version !== undefined) {
    conditions.push(eq(financialPeriodCloseVersions.version, params.version));
  } else {
    conditions.push(eq(financialPeriodCloseVersions.state, "CLOSED"));
  }

  const [row] = await db
    .select()
    .from(financialPeriodCloseVersions)
    .where(and(...conditions))
    .orderBy(desc(financialPeriodCloseVersions.version))
    .limit(1);

  if (!row) return null;
  return {
    version: row.version,
    state: row.state,
    provisionality: row.provisionality,
    payload: (row.snapshotPayload as unknown as FrozenPeriodPnLPayload | null) ?? null,
  };
}
