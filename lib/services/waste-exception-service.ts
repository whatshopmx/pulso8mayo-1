/**
 * EXC-04.merma — Servicio canónico de excepciones de merma con umbral versionado,
 * responsable determinista (`ownerId`), idempotencia por hecho y cierre obligatorio
 * con evidencia verificada + auditoría `AUD-02` en la misma transacción.
 */
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  branches,
  evidence,
  exceptions,
  inventoryPeriodSnapshots,
  inventoryWaste,
  users,
} from "@/lib/db/schema";
import { ApiError } from "@/lib/api/error";
import { AuditService } from "./audit-service";
import { isTerminal } from "./exception-lifecycle";
import {
  ExceptionService,
  type DbExecutor,
  type ExceptionRow,
} from "./exception-service";
import {
  DEFAULT_WASTE_EVENT_THRESHOLD_CENTS,
  DEFAULT_WASTE_PERIOD_THRESHOLD_BPS,
  DEFAULT_WASTE_RULE_VERSION,
  WASTE_THRESHOLD_SUBJECT_TYPE,
  buildWasteEventSubjectId,
  buildWasteExceptionInput,
  buildWastePeriodSubjectId,
  evaluatePeriodWasteThreshold,
  evaluateWasteEventThreshold,
  resolveWasteExceptionOwnerId,
  validateWasteExceptionClosure,
  type WasteThresholdEvaluation,
} from "./waste-exception-rules";

export interface RaiseWasteExceptionResult {
  exception: ExceptionRow | null;
  created: boolean;
  preservedTerminal: boolean;
}

export async function resolveWasteOwnerInDb(
  params: { companyId: string; branchId: string; recordedBy?: string | null },
  executor: DbExecutor = db,
): Promise<string | null> {
  const [[branch], companyUsers] = await Promise.all([
    executor
      .select({ managerId: branches.managerId })
      .from(branches)
      .where(
        and(eq(branches.id, params.branchId), eq(branches.companyId, params.companyId)),
      )
      .limit(1),
    executor
      .select({
        id: users.id,
        role: users.role,
        branchId: users.branchId,
        active: users.active,
      })
      .from(users)
      .where(
        and(
          eq(users.companyId, params.companyId),
          eq(users.active, true),
          isNull(users.deletedAt),
        ),
      ),
  ]);

  return resolveWasteExceptionOwnerId(companyUsers, {
    branchId: params.branchId,
    branchManagerId: branch?.managerId ?? null,
    recordedBy: params.recordedBy ?? null,
  });
}

async function raiseIdempotentWasteException(
  params: {
    companyId: string;
    branchId: string;
    subjectId: string;
    recordedBy?: string | null;
    evaluation: WasteThresholdEvaluation;
    title: string;
    description?: string | null;
  },
  executor: DbExecutor = db,
): Promise<RaiseWasteExceptionResult> {
  if (!params.evaluation.exceeded || !params.evaluation.ruleSnapshot) {
    return { exception: null, created: false, preservedTerminal: false };
  }

  const existing = await ExceptionService.getBySubject(
    params.companyId,
    WASTE_THRESHOLD_SUBJECT_TYPE,
    params.subjectId,
    executor,
  );

  if (existing) {
    if (isTerminal(existing.status)) {
      return { exception: existing, created: false, preservedTerminal: true };
    }
    // Preservar ownerId, ruleVersion y ruleSnapshot originales sin duplicar.
    return { exception: existing, created: false, preservedTerminal: false };
  }

  const ownerId = await resolveWasteOwnerInDb(
    {
      companyId: params.companyId,
      branchId: params.branchId,
      recordedBy: params.recordedBy,
    },
    executor,
  );

  const input = buildWasteExceptionInput({
    companyId: params.companyId,
    branchId: params.branchId,
    subjectId: params.subjectId,
    ownerId,
    severity: params.evaluation.severity,
    ruleSnapshot: params.evaluation.ruleSnapshot,
    title: params.title,
    description: params.description,
  });

  const raised = await ExceptionService.raise(input, executor);
  return { exception: raised, created: true, preservedTerminal: false };
}

/**
 * Evalúa un snapshot congelado `INV-04` y crea/sincroniza idempotentemente su
 * excepción canónica de merma por período (`period:{branchId}:{start}:{end}`).
 */
export async function raisePeriodWasteException(
  params: {
    companyId: string;
    branchId: string;
    snapshotId: string;
    snapshotVersion: number;
    periodStart: string;
    periodEnd: string;
    wastePercentBps: number;
    wasteCostCents: number;
    closedBy?: string | null;
    thresholdPercentBps?: number;
    ruleVersion?: number;
  },
  executor: DbExecutor = db,
): Promise<RaiseWasteExceptionResult> {
  const evaluation = evaluatePeriodWasteThreshold({
    snapshotId: params.snapshotId,
    snapshotVersion: params.snapshotVersion,
    periodStart: params.periodStart,
    periodEnd: params.periodEnd,
    wastePercentBps: params.wastePercentBps,
    wasteCostCents: params.wasteCostCents,
    thresholdPercentBps: params.thresholdPercentBps,
    ruleVersion: params.ruleVersion,
  });

  const pctLabel = (params.wastePercentBps / 100).toFixed(2);
  const thrLabel = (
    (params.thresholdPercentBps ?? DEFAULT_WASTE_PERIOD_THRESHOLD_BPS) / 100
  ).toFixed(2);
  const subjectId = buildWastePeriodSubjectId(
    params.branchId,
    params.periodStart,
    params.periodEnd,
  );

  return raiseIdempotentWasteException(
    {
      companyId: params.companyId,
      branchId: params.branchId,
      subjectId,
      recordedBy: params.closedBy,
      evaluation,
      title: `Merma del período ${params.periodStart}..${params.periodEnd} excede umbral (${pctLabel}% > ${thrLabel}%)`,
      description: `Snapshot INV-04 v${params.snapshotVersion} con merma congelada de $${(
        params.wasteCostCents / 100
      ).toFixed(2)} MXN.`,
    },
    executor,
  );
}

/**
 * Evalúa un evento de `inventory_waste` y crea/sincroniza idempotentemente su
 * excepción canónica (`waste:{wasteId}`).
 */
export async function raiseEventWasteException(
  params: {
    companyId: string;
    branchId: string;
    wasteId: string;
    reason: string;
    totalLossCents: number | null;
    yieldFlagged?: boolean | null;
    recordedBy?: string | null;
    thresholdLossCents?: number;
    ruleVersion?: number;
  },
  executor: DbExecutor = db,
): Promise<RaiseWasteExceptionResult> {
  const evaluation = evaluateWasteEventThreshold({
    wasteId: params.wasteId,
    reason: params.reason,
    totalLossCents: params.totalLossCents,
    yieldFlagged: params.yieldFlagged,
    thresholdLossCents: params.thresholdLossCents,
    ruleVersion: params.ruleVersion,
  });

  const subjectId = buildWasteEventSubjectId(params.wasteId);
  const lossMxn = ((params.totalLossCents ?? 0) / 100).toFixed(2);

  return raiseIdempotentWasteException(
    {
      companyId: params.companyId,
      branchId: params.branchId,
      subjectId,
      recordedBy: params.recordedBy,
      evaluation,
      title: evaluation.ruleSnapshot?.ruleCode === "WASTE_YIELD_FLAGGED"
        ? `Merma fuera de rendimiento esperado ($${lossMxn} MXN)`
        : `Merma individual excede umbral ($${lossMxn} MXN)`,
      description: `Motivo registrado: ${params.reason}.`,
    },
    executor,
  );
}

/**
 * Sincroniza idempotentemente las excepciones de merma de una empresa:
 * 1. Snapshots activos de `INV-04` (`inventory_period_snapshots`).
 * 2. Eventos de `inventory_waste` elegibles (excluyendo `STAFF`/`COURTESY`).
 */
export async function syncCompanyWasteExceptions(params: {
  companyId: string;
  branchId?: string;
  thresholdPercentBps?: number;
  thresholdLossCents?: number;
  ruleVersion?: number;
}): Promise<{ checked: number; raised: number }> {
  const thresholdBps = params.thresholdPercentBps ?? DEFAULT_WASTE_PERIOD_THRESHOLD_BPS;
  const thresholdCents = params.thresholdLossCents ?? DEFAULT_WASTE_EVENT_THRESHOLD_CENTS;
  const ruleVersion = params.ruleVersion ?? DEFAULT_WASTE_RULE_VERSION;

  let checked = 0;
  let raised = 0;

  // 1. Snapshots congelados INV-04 activos
  try {
    const snapshots = await db
      .select()
      .from(inventoryPeriodSnapshots)
      .where(
        and(
          eq(inventoryPeriodSnapshots.companyId, params.companyId),
          eq(inventoryPeriodSnapshots.status, "ACTIVE"),
          params.branchId ? eq(inventoryPeriodSnapshots.branchId, params.branchId) : undefined,
        ),
      );
    for (const s of snapshots) {
      checked++;
      const res = await raisePeriodWasteException({
        companyId: params.companyId,
        branchId: s.branchId,
        snapshotId: s.id,
        snapshotVersion: s.version,
        periodStart: s.periodStart,
        periodEnd: s.periodEnd,
        wastePercentBps: s.wastePercentBps,
        wasteCostCents: s.wasteCostCents,
        closedBy: s.closedBy,
        thresholdPercentBps: thresholdBps,
        ruleVersion,
      });
      if (res.created) raised++;
    }
  } catch {
    // Si la migración 0171 aún no existe en un entorno mínimo, continuar con eventos.
  }

  // 2. Eventos de merma individual aprobados/AUTO
  const wasteRows = await db
    .select({
      id: inventoryWaste.id,
      branchId: inventoryWaste.branchId,
      reason: inventoryWaste.reason,
      totalLoss: inventoryWaste.totalLoss,
      yieldFlagged: inventoryWaste.yieldFlagged,
      recordedBy: inventoryWaste.recordedBy,
      approvalStatus: inventoryWaste.approvalStatus,
    })
    .from(inventoryWaste)
    .where(
      and(
        eq(inventoryWaste.companyId, params.companyId),
        params.branchId ? eq(inventoryWaste.branchId, params.branchId) : undefined,
      ),
    );

  for (const w of wasteRows) {
    if (w.approvalStatus === "PENDING_APPROVAL" || w.approvalStatus === "REJECTED") {
      continue;
    }
    checked++;
    const res = await raiseEventWasteException({
      companyId: params.companyId,
      branchId: w.branchId,
      wasteId: w.id,
      reason: w.reason,
      totalLossCents: w.totalLoss,
      yieldFlagged: w.yieldFlagged,
      recordedBy: w.recordedBy,
      thresholdLossCents: thresholdCents,
      ruleVersion,
    });
    if (res.created) raised++;
  }

  return { checked, raised };
}

/**
 * Cierre obligatorio con evidencia verificada + auditoría `AUD-02` atómica.
 *
 * - Sin `evidenceId` válido en la misma empresa → `409 Conflict` (no cierra).
 * - Si la excepción ya está `CLOSED`, devuelve idempotentemente sin duplicar auditoría.
 * - Si la auditoría falla, revierte toda la transacción.
 */
export async function closeWasteExceptionWithEvidence(params: {
  companyId: string;
  exceptionId: string;
  actorId: string;
  evidenceId?: string | null;
  reason?: string | null;
}): Promise<{ exception: ExceptionRow; alreadyClosed: boolean }> {
  const check = validateWasteExceptionClosure({
    evidenceId: params.evidenceId,
    reason: params.reason,
  });
  if ("error" in check) {
    throw check.statusCode === 409
      ? ApiError.conflict(check.error)
      : ApiError.badRequest(check.error);
  }

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(exceptions)
      .where(
        and(
          eq(exceptions.id, params.exceptionId),
          eq(exceptions.companyId, params.companyId),
          eq(exceptions.subjectType, WASTE_THRESHOLD_SUBJECT_TYPE),
        ),
      )
      .for("update");

    if (!existing) {
      throw ApiError.notFound("Excepción de merma no encontrada.");
    }

    if (existing.status === "CLOSED") {
      return { exception: existing, alreadyClosed: true };
    }

    // Verificar evidencia real dentro de la misma empresa y no eliminada.
    const [ev] = await tx
      .select({
        id: evidence.id,
        companyId: evidence.companyId,
        entityType: evidence.entityType,
        entityId: evidence.entityId,
        kind: evidence.kind,
      })
      .from(evidence)
      .where(
        and(
          eq(evidence.id, check.evidenceId),
          eq(evidence.companyId, params.companyId),
          isNull(evidence.deletedAt),
        ),
      )
      .limit(1);

    if (!ev) {
      throw ApiError.conflict(
        "La evidencia indicada no existe o no pertenece a la empresa; la excepción de merma permanece abierta (EXC-04.merma).",
      );
    }

    const now = new Date();
    const prevMeta = (existing.metadata as Record<string, unknown> | null) ?? {};
    const nextMeta = {
      ...prevMeta,
      closureEvidenceId: ev.id,
      closureEvidenceKind: ev.kind,
      closure: {
        closedBy: params.actorId,
        closedAt: now.toISOString(),
        evidenceId: ev.id,
        reason: check.reason,
      },
    };

    const [updated] = await tx
      .update(exceptions)
      .set({
        status: "CLOSED",
        resolvedBy: existing.resolvedBy ?? params.actorId,
        resolvedAt: existing.resolvedAt ?? now,
        closedAt: now,
        resolution: check.reason,
        evidenceId: ev.id,
        metadata: nextMeta,
        updatedAt: now,
      })
      .where(eq(exceptions.id, existing.id))
      .returning();

    await AuditService.logCriticalInventoryAction(
      {
        companyId: params.companyId,
        branchId: existing.branchId ?? undefined,
        action: "UPDATE",
        entityType: "WASTE",
        entityId: existing.id,
        oldValue: {
          status: existing.status,
          ownerId: existing.ownerId,
          ruleVersion: prevMeta.ruleVersion ?? null,
        },
        newValue: {
          status: "CLOSED",
          closedBy: params.actorId,
          closureEvidenceId: ev.id,
          reason: check.reason,
        },
        performedBy: params.actorId,
        reason: check.reason,
        metadata: {
          source: "EXC-04_WASTE_CLOSE_WITH_EVIDENCE",
          exceptionId: existing.id,
          subjectId: existing.subjectId,
          evidenceId: ev.id,
          ruleVersion: prevMeta.ruleVersion ?? null,
        },
      },
      tx,
    );

    return { exception: updated, alreadyClosed: false };
  });
}
