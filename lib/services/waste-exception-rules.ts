/**
 * EXC-04.merma — Reglas puras para excepciones canónicas de merma (`waste_threshold`).
 *
 * Módulo sin acceso a DB:
 * - Evalúa umbrales versionados (`ruleVersion`) tanto sobre snapshots congelados
 *   de período (`INV-04`: `wastePercentBps` vs umbral) como sobre eventos de merma
 *   individual (`inventory_waste`: pérdida >= umbral o `yieldFlagged`).
 * - Construye claves deterministas por hecho (`period:...` / `waste:...`) para
 *   garantizar que eventos repetidos nunca dupliquen excepciones.
 * - Resuelve responsable determinista (`ownerId`) distinto de quien registró.
 * - Exige evidencia (`evidenceId`) + motivo auditado para cerrar la excepción.
 */
import { roleIsAtLeast } from "@/lib/permissions";
import type { ExceptionSeverity } from "./exception-types";
import type { RaiseExceptionInput } from "./exception-service";

export const WASTE_THRESHOLD_SUBJECT_TYPE = "waste_threshold" as const;
export const DEFAULT_WASTE_RULE_VERSION = 1 as const;
export const DEFAULT_WASTE_PERIOD_THRESHOLD_BPS = 300; // 3.00%
export const DEFAULT_WASTE_PERIOD_CRITICAL_BPS = 600; // 6.00%
export const DEFAULT_WASTE_EVENT_THRESHOLD_CENTS = 50_000; // $500.00 MXN
export const DEFAULT_WASTE_EVENT_CRITICAL_CENTS = 150_000; // $1,500.00 MXN
export const WASTE_OWNER_MIN_ROLE = "GERENTE" as const;

export type WasteRuleCode =
  | "WASTE_PERIOD_THRESHOLD_EXCEEDED"
  | "WASTE_EVENT_THRESHOLD_EXCEEDED"
  | "WASTE_YIELD_FLAGGED";

export interface WasteThresholdRuleSnapshot {
  ruleCode: WasteRuleCode;
  ruleVersion: number;
  sourceKind: "INV04_PERIOD_SNAPSHOT" | "WASTE_EVENT";
  thresholdPercentBps: number | null;
  observedWastePercentBps: number | null;
  thresholdLossCents: number | null;
  observedWasteCostCents: number;
  snapshotId: string | null;
  snapshotVersion: number | null;
  periodStart: string | null;
  periodEnd: string | null;
  wasteId: string | null;
  yieldFlagged: boolean;
}

export interface WasteThresholdEvaluation {
  exceeded: boolean;
  severity: ExceptionSeverity;
  ruleSnapshot: WasteThresholdRuleSnapshot | null;
}

export interface WasteOwnerCandidate {
  id: string;
  role: string | null;
  branchId: string | null;
  active?: boolean | null;
}

export function buildWastePeriodSubjectId(
  branchId: string,
  periodStart: string,
  periodEnd: string,
): string {
  return `period:${branchId}:${periodStart}:${periodEnd}`;
}

export function buildWasteEventSubjectId(wasteId: string): string {
  return `waste:${wasteId}`;
}

/**
 * Evalúa si un snapshot congelado de inventario (`INV-04`) supera el umbral
 * versionado de merma porcentual del período.
 */
export function evaluatePeriodWasteThreshold(params: {
  snapshotId: string;
  snapshotVersion: number;
  periodStart: string;
  periodEnd: string;
  wastePercentBps: number;
  wasteCostCents: number;
  thresholdPercentBps?: number;
  criticalPercentBps?: number;
  ruleVersion?: number;
}): WasteThresholdEvaluation {
  const thresholdBps = params.thresholdPercentBps ?? DEFAULT_WASTE_PERIOD_THRESHOLD_BPS;
  const criticalBps = params.criticalPercentBps ?? DEFAULT_WASTE_PERIOD_CRITICAL_BPS;
  const ruleVersion = params.ruleVersion ?? DEFAULT_WASTE_RULE_VERSION;

  if (params.wastePercentBps < thresholdBps || params.wasteCostCents <= 0) {
    return { exceeded: false, severity: "warning", ruleSnapshot: null };
  }

  const severity: ExceptionSeverity =
    params.wastePercentBps >= criticalBps ? "critical" : "high";

  return {
    exceeded: true,
    severity,
    ruleSnapshot: {
      ruleCode: "WASTE_PERIOD_THRESHOLD_EXCEEDED",
      ruleVersion,
      sourceKind: "INV04_PERIOD_SNAPSHOT",
      thresholdPercentBps: thresholdBps,
      observedWastePercentBps: params.wastePercentBps,
      thresholdLossCents: null,
      observedWasteCostCents: params.wasteCostCents,
      snapshotId: params.snapshotId,
      snapshotVersion: params.snapshotVersion,
      periodStart: params.periodStart,
      periodEnd: params.periodEnd,
      wasteId: null,
      yieldFlagged: false,
    },
  };
}

/**
 * Evalúa si un registro individual de merma real (excluyendo consumo interno
 * `STAFF`/`COURTESY`) supera el umbral versionado o dispara alerta de rendimiento.
 */
export function evaluateWasteEventThreshold(params: {
  wasteId: string;
  reason: string;
  totalLossCents: number | null;
  yieldFlagged?: boolean | null;
  thresholdLossCents?: number;
  criticalLossCents?: number;
  ruleVersion?: number;
}): WasteThresholdEvaluation {
  if (params.reason === "STAFF" || params.reason === "COURTESY") {
    return { exceeded: false, severity: "warning", ruleSnapshot: null };
  }

  const thresholdCents = params.thresholdLossCents ?? DEFAULT_WASTE_EVENT_THRESHOLD_CENTS;
  const criticalCents = params.criticalLossCents ?? DEFAULT_WASTE_EVENT_CRITICAL_CENTS;
  const ruleVersion = params.ruleVersion ?? DEFAULT_WASTE_RULE_VERSION;
  const lossCents = Math.max(0, params.totalLossCents ?? 0);
  const flagged = params.yieldFlagged === true;

  if (lossCents < thresholdCents && !flagged) {
    return { exceeded: false, severity: "warning", ruleSnapshot: null };
  }

  const ruleCode: WasteRuleCode =
    lossCents >= thresholdCents
      ? "WASTE_EVENT_THRESHOLD_EXCEEDED"
      : "WASTE_YIELD_FLAGGED";
  const severity: ExceptionSeverity =
    lossCents >= criticalCents ? "critical" : "high";

  return {
    exceeded: true,
    severity,
    ruleSnapshot: {
      ruleCode,
      ruleVersion,
      sourceKind: "WASTE_EVENT",
      thresholdPercentBps: null,
      observedWastePercentBps: null,
      thresholdLossCents: thresholdCents,
      observedWasteCostCents: lossCents,
      snapshotId: null,
      snapshotVersion: null,
      periodStart: null,
      periodEnd: null,
      wasteId: params.wasteId,
      yieldFlagged: flagged,
    },
  };
}

/**
 * Responsable determinista para excepciones de merma:
 * 1. Gerente asignado a la sucursal (si activo, rol >= GERENTE y distinto de quien registró).
 * 2. Usuario activo con rol >= GERENTE de la misma sucursal distinto de quien registró.
 * 3. Usuario activo corporativo >= ADMIN distinto de quien registró.
 */
export function resolveWasteExceptionOwnerId(
  candidates: WasteOwnerCandidate[],
  ctx: { branchId: string; branchManagerId?: string | null; recordedBy?: string | null },
): string | null {
  const eligible = candidates
    .filter(
      (u) =>
        u.active !== false &&
        !!u.role &&
        roleIsAtLeast(u.role, WASTE_OWNER_MIN_ROLE) &&
        u.id !== ctx.recordedBy,
    )
    .sort((a, b) => a.id.localeCompare(b.id));

  if (ctx.branchManagerId) {
    const mgr = eligible.find((u) => u.id === ctx.branchManagerId);
    if (mgr) return mgr.id;
  }

  const sameBranch = eligible.find((u) => u.branchId === ctx.branchId);
  if (sameBranch) return sameBranch.id;

  const corp = eligible.find((u) => u.role && roleIsAtLeast(u.role, "ADMIN"));
  return corp?.id ?? eligible[0]?.id ?? null;
}

export function buildWasteExceptionInput(params: {
  companyId: string;
  branchId: string;
  subjectId: string;
  ownerId: string | null;
  severity: ExceptionSeverity;
  ruleSnapshot: WasteThresholdRuleSnapshot;
  title: string;
  description?: string | null;
}): RaiseExceptionInput {
  return {
    companyId: params.companyId,
    branchId: params.branchId,
    domain: "inventario",
    qsrCategory: "ABASTO",
    severity: params.severity,
    subjectType: WASTE_THRESHOLD_SUBJECT_TYPE,
    subjectId: params.subjectId,
    ownerId: params.ownerId,
    reason: params.title,
    actionMeta: {
      type: "REVIEW_WASTE",
      label: "Revisar Merma",
      url: `/dashboard/inventory/waste`,
    },
    metadata: {
      title: params.title,
      description: params.description ?? null,
      ruleVersion: params.ruleSnapshot.ruleVersion,
      ruleSnapshot: params.ruleSnapshot,
      requiresEvidenceOnClose: true,
    },
  };
}

export function validateWasteExceptionClosure(params: {
  evidenceId?: string | null;
  reason?: string | null;
}):
  | { ok: true; evidenceId: string; reason: string }
  | { ok: false; statusCode: 400 | 409; error: string } {
  const evidenceId = (params.evidenceId ?? "").trim();
  if (!evidenceId) {
    return {
      ok: false,
      statusCode: 409,
      error:
        "No se puede cerrar una excepción de merma sin adjuntar evidencia verificada (EXC-04.merma).",
    };
  }
  const reason = (params.reason ?? "").trim();
  if (reason.length < 4 || reason.length > 500) {
    return {
      ok: false,
      statusCode: 400,
      error: "El motivo de cierre es obligatorio (4 a 500 caracteres).",
    };
  }
  return { ok: true, evidenceId, reason };
}
