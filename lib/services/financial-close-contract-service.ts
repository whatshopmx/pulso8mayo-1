/**
 * FIN-02.a — Servicio transaccional del contrato de cierre financiero
 * (`DRAFT` | `CLOSED` | `REOPENED`) con versionado, motivo, provisionalidad
 * explícita, idempotencia de doble cierre y auditoría `AUD-02`.
 */
import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { financialPeriodCloseVersions } from "@/lib/db/schema";
import { ApiError } from "@/lib/api/error";
import { AuditService } from "./audit-service";
import {
  evaluateFinancialCloseReadiness,
  validateFinancialCloseReopen,
  validateYearMonth,
  type FinancialCloseReadinessInput,
} from "./financial-close-contract-rules";

export type FinancialCloseVersionRow = typeof financialPeriodCloseVersions.$inferSelect;

function lockKey(companyId: string, year: number, month: number): string {
  return `fin02a:${companyId}:${year}:${month}`;
}

export async function createFinancialCloseDraft(params: {
  companyId: string;
  year: number;
  month: number;
  actorId: string;
  readinessInput?: FinancialCloseReadinessInput;
  closeReason?: string | null;
}): Promise<FinancialCloseVersionRow> {
  const ym = validateYearMonth(params.year, params.month);
  if ("error" in ym) throw ApiError.badRequest(ym.error);

  const readiness = evaluateFinancialCloseReadiness(params.readinessInput ?? {});

  return db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey(params.companyId, params.year, params.month)}))`,
    );

    const [closed] = await tx
      .select({ id: financialPeriodCloseVersions.id, version: financialPeriodCloseVersions.version })
      .from(financialPeriodCloseVersions)
      .where(
        and(
          eq(financialPeriodCloseVersions.companyId, params.companyId),
          eq(financialPeriodCloseVersions.year, params.year),
          eq(financialPeriodCloseVersions.month, params.month),
          eq(financialPeriodCloseVersions.state, "CLOSED"),
        ),
      )
      .limit(1);

    if (closed) {
      throw ApiError.conflict(
        `El período ${params.year}-${String(params.month).padStart(2, "0")} ya está cerrado (v${closed.version}). Reábrelo antes de crear un nuevo borrador.`,
      );
    }

    const [maxVer] = await tx
      .select({
        v: sql<number>`COALESCE(MAX(${financialPeriodCloseVersions.version}), 0)::int`,
      })
      .from(financialPeriodCloseVersions)
      .where(
        and(
          eq(financialPeriodCloseVersions.companyId, params.companyId),
          eq(financialPeriodCloseVersions.year, params.year),
          eq(financialPeriodCloseVersions.month, params.month),
        ),
      );
    const nextVersion = Number(maxVer?.v ?? 0) + 1;

    const [created] = await tx
      .insert(financialPeriodCloseVersions)
      .values({
        companyId: params.companyId,
        year: params.year,
        month: params.month,
        version: nextVersion,
        state: "DRAFT",
        provisionality: readiness.provisionality,
        missingData: readiness.missingData,
        closeReason: params.closeReason?.trim() || null,
        createdBy: params.actorId,
      })
      .returning();

    return created;
  });
}

/**
 * Cierra el período financiero bajo contrato `FIN-02.a`:
 * - Cerrar dos veces sobre un período ya `CLOSED` NO duplica: devuelve
 *   `{ close: existing, alreadyClosed: true }`.
 * - Si existen datos faltantes `BLOCKING` devuelve `409 Conflict`.
 * - Si existen datos faltantes `PROVISIONAL`, cierra declarando
 *   `provisionality = "PROVISIONAL"` y exige `allowProvisional !== false`.
 */
export async function closeFinancialPeriodContract(params: {
  companyId: string;
  year: number;
  month: number;
  actorId: string;
  closeReason?: string | null;
  readinessInput?: FinancialCloseReadinessInput;
  allowProvisional?: boolean;
  snapshotPayload?: Record<string, unknown> | null;
}): Promise<{ close: FinancialCloseVersionRow; alreadyClosed: boolean }> {
  const ym = validateYearMonth(params.year, params.month);
  if ("error" in ym) throw ApiError.badRequest(ym.error);

  const readiness = evaluateFinancialCloseReadiness(params.readinessInput ?? {});

  return db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey(params.companyId, params.year, params.month)}))`,
    );

    const [existingClosed] = await tx
      .select()
      .from(financialPeriodCloseVersions)
      .where(
        and(
          eq(financialPeriodCloseVersions.companyId, params.companyId),
          eq(financialPeriodCloseVersions.year, params.year),
          eq(financialPeriodCloseVersions.month, params.month),
          eq(financialPeriodCloseVersions.state, "CLOSED"),
        ),
      )
      .limit(1);

    if (existingClosed) {
      return { close: existingClosed, alreadyClosed: true };
    }

    if (!readiness.canClose) {
      throw ApiError.conflict(
        `No se puede cerrar el período ${params.year}-${String(params.month).padStart(2, "0")}: existen ${readiness.blocking.length} bloqueo(s) pendiente(s).`,
        { blocking: readiness.blocking },
      );
    }

    if (readiness.provisionality === "PROVISIONAL" && params.allowProvisional === false) {
      throw ApiError.conflict(
        "El cierre resultaría PROVISIONAL por datos incompletos y se solicitó cierre firme.",
        { provisional: readiness.provisional },
      );
    }

    // Reutilizar borrador más reciente si existe; de lo contrario asignar siguiente versión.
    const [draft] = await tx
      .select()
      .from(financialPeriodCloseVersions)
      .where(
        and(
          eq(financialPeriodCloseVersions.companyId, params.companyId),
          eq(financialPeriodCloseVersions.year, params.year),
          eq(financialPeriodCloseVersions.month, params.month),
          eq(financialPeriodCloseVersions.state, "DRAFT"),
        ),
      )
      .orderBy(desc(financialPeriodCloseVersions.version))
      .limit(1)
      .for("update");

    const now = new Date();
    const reason =
      params.closeReason && params.closeReason.trim().length >= 4
        ? params.closeReason.trim()
        : `Cierre financiero ${params.year}-${String(params.month).padStart(2, "0")} (${readiness.provisionality})`;

    let saved: FinancialCloseVersionRow;
    if (draft) {
      const [updated] = await tx
        .update(financialPeriodCloseVersions)
        .set({
          state: "CLOSED",
          provisionality: readiness.provisionality,
          missingData: readiness.missingData,
          closeReason: reason,
          closedBy: params.actorId,
          closedAt: now,
          snapshotPayload: params.snapshotPayload ?? draft.snapshotPayload ?? null,
          updatedAt: now,
        })
        .where(eq(financialPeriodCloseVersions.id, draft.id))
        .returning();
      saved = updated;
    } else {
      const [maxVer] = await tx
        .select({
          v: sql<number>`COALESCE(MAX(${financialPeriodCloseVersions.version}), 0)::int`,
        })
        .from(financialPeriodCloseVersions)
        .where(
          and(
            eq(financialPeriodCloseVersions.companyId, params.companyId),
            eq(financialPeriodCloseVersions.year, params.year),
            eq(financialPeriodCloseVersions.month, params.month),
          ),
        );
      const nextVersion = Number(maxVer?.v ?? 0) + 1;
      const [inserted] = await tx
        .insert(financialPeriodCloseVersions)
        .values({
          companyId: params.companyId,
          year: params.year,
          month: params.month,
          version: nextVersion,
          state: "CLOSED",
          provisionality: readiness.provisionality,
          missingData: readiness.missingData,
          closeReason: reason,
          closedBy: params.actorId,
          closedAt: now,
          snapshotPayload: params.snapshotPayload ?? null,
          createdBy: params.actorId,
        })
        .returning();
      saved = inserted;
    }

    await AuditService.logCriticalEmployeeAction(
      {
        companyId: params.companyId,
        userId: params.actorId,
        action: "UPDATE",
        entityType: "FINANCIAL_PERIOD",
        entityId: saved.id,
        oldValue: draft ? { state: "DRAFT", version: draft.version } : null,
        newValue: {
          state: "CLOSED",
          version: saved.version,
          provisionality: saved.provisionality,
          missingCount: readiness.missingData.length,
        },
        performedBy: params.actorId,
        reason,
      },
      tx,
    );

    return { close: saved, alreadyClosed: false };
  });
}

export async function reopenFinancialPeriodContract(params: {
  companyId: string;
  year: number;
  month: number;
  actorId: string;
  actorRole: string;
  reason: string;
}): Promise<FinancialCloseVersionRow> {
  const ym = validateYearMonth(params.year, params.month);
  if ("error" in ym) throw ApiError.badRequest(ym.error);

  const check = validateFinancialCloseReopen({
    actorRole: params.actorRole,
    reason: params.reason,
  });
  if ("error" in check) {
    throw check.statusCode === 403
      ? ApiError.forbidden(check.error)
      : ApiError.badRequest(check.error);
  }

  return db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey(params.companyId, params.year, params.month)}))`,
    );

    const [closed] = await tx
      .select()
      .from(financialPeriodCloseVersions)
      .where(
        and(
          eq(financialPeriodCloseVersions.companyId, params.companyId),
          eq(financialPeriodCloseVersions.year, params.year),
          eq(financialPeriodCloseVersions.month, params.month),
          eq(financialPeriodCloseVersions.state, "CLOSED"),
        ),
      )
      .for("update");

    if (!closed) {
      throw ApiError.notFound("No existe un cierre financiero activo para este período.");
    }

    const now = new Date();
    const [reopened] = await tx
      .update(financialPeriodCloseVersions)
      .set({
        state: "REOPENED",
        reopenedBy: params.actorId,
        reopenedAt: now,
        reopenReason: check.reason,
        updatedAt: now,
      })
      .where(eq(financialPeriodCloseVersions.id, closed.id))
      .returning();

    await AuditService.logCriticalEmployeeAction(
      {
        companyId: params.companyId,
        userId: params.actorId,
        action: "UPDATE",
        entityType: "FINANCIAL_PERIOD",
        entityId: closed.id,
        oldValue: { state: "CLOSED", version: closed.version },
        newValue: { state: "REOPENED", version: closed.version, reopenReason: check.reason },
        performedBy: params.actorId,
        reason: check.reason,
      },
      tx,
    );

    return reopened;
  });
}

export async function listFinancialPeriodCloseVersions(params: {
  companyId: string;
  year?: number;
  month?: number;
}): Promise<FinancialCloseVersionRow[]> {
  const conditions = [eq(financialPeriodCloseVersions.companyId, params.companyId)];
  if (params.year !== undefined) conditions.push(eq(financialPeriodCloseVersions.year, params.year));
  if (params.month !== undefined) conditions.push(eq(financialPeriodCloseVersions.month, params.month));

  return db
    .select()
    .from(financialPeriodCloseVersions)
    .where(and(...conditions))
    .orderBy(
      desc(financialPeriodCloseVersions.year),
      desc(financialPeriodCloseVersions.month),
      desc(financialPeriodCloseVersions.version),
    );
}
