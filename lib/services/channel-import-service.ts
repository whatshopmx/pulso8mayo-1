/**
 * INT-02 & INT-03 — Importación idempotente por fuente (`pos`, `uber`, `rappi`,
 * `didi`, `otros`) con errores por fila, corrección/anulación y conservación de
 * archivo/hash + conciliación corte → mix → settlement → depósito (`INT-03`).
 */
import { createHash } from "node:crypto";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  branches,
  channelImportBatches,
  channelImportRows,
} from "@/lib/db/schema";
import type { ChannelImportSource } from "@/lib/db/schema/channel-integrations";
import { ApiError } from "@/lib/api/error";

export const VALID_CHANNEL_SOURCES: readonly ChannelImportSource[] = [
  "pos",
  "uber",
  "rappi",
  "didi",
  "otros",
];

export interface ChannelImportRowInput {
  rowNumber: number;
  externalOrderId: string;
  businessDate: string;
  externalProductCode: string;
  quantity: number;
  grossCents: number;
  commissionCents?: number;
  netCents?: number;
  resolvedMappingVersion?: number | null;
  pendingSku?: boolean;
}

export async function importChannelBatch(params: {
  companyId: string;
  branchId: string;
  source: ChannelImportSource;
  importKey: string;
  fileName: string;
  fileContent: string;
  rows: ChannelImportRowInput[];
  importedBy: string;
}) {
  if (!VALID_CHANNEL_SOURCES.includes(params.source)) {
    throw ApiError.badRequest(`Fuente inválida: ${params.source}`);
  }
  const importKey = params.importKey.trim();
  if (!importKey || !params.fileName.trim()) {
    throw ApiError.badRequest("importKey y fileName son obligatorios.");
  }
  const fileHash = createHash("sha256").update(params.fileContent).digest("hex");

  return db.transaction(async (tx) => {
    const [branch] = await tx
      .select({ id: branches.id })
      .from(branches)
      .where(and(eq(branches.id, params.branchId), eq(branches.companyId, params.companyId)))
      .limit(1);
    if (!branch) throw ApiError.notFound("Sucursal no encontrada para la empresa.");

    // Idempotente si existe un lote activo (no VOIDED) con el mismo (company, source, importKey)
    const [existing] = await tx
      .select()
      .from(channelImportBatches)
      .where(
        and(
          eq(channelImportBatches.companyId, params.companyId),
          eq(channelImportBatches.source, params.source),
          eq(channelImportBatches.importKey, importKey),
          ne(channelImportBatches.status, "VOIDED"),
        ),
      )
      .limit(1);

    if (existing) {
      const rows = await tx
        .select()
        .from(channelImportRows)
        .where(eq(channelImportRows.batchId, existing.id));
      return { batch: existing, rows, created: false };
    }

    const [maxRev] = await tx
      .select({
        r: sql<number>`COALESCE(MAX(${channelImportBatches.revision}), 0)::int`,
      })
      .from(channelImportBatches)
      .where(
        and(
          eq(channelImportBatches.companyId, params.companyId),
          eq(channelImportBatches.source, params.source),
          eq(channelImportBatches.importKey, importKey),
        ),
      );
    const nextRevision = Number(maxRev?.r ?? 0) + 1;

    const evaluatedRows = params.rows.map((r) => {
      const errors: string[] = [];
      if (!r.externalOrderId?.trim()) errors.push("externalOrderId vacío");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(r.businessDate)) errors.push("businessDate inválida");
      if (!Number.isFinite(r.quantity) || r.quantity <= 0) errors.push("quantity <= 0");
      if (!Number.isFinite(r.grossCents) || r.grossCents < 0) errors.push("grossCents < 0");

      const comm = Math.round(r.commissionCents ?? 0);
      const net = Math.round(r.netCents ?? r.grossCents - comm);
      const rowStatus =
        errors.length > 0 ? ("ERROR" as const) : r.pendingSku ? ("PENDING_SKU" as const) : ("VALID" as const);

      return {
        rowNumber: r.rowNumber,
        externalOrderId: r.externalOrderId ?? "",
        businessDate: r.businessDate ?? "",
        externalProductCode: r.externalProductCode ?? "",
        quantity: String(Number.isFinite(r.quantity) ? r.quantity : 0),
        grossCents: Math.round(Number.isFinite(r.grossCents) ? r.grossCents : 0),
        commissionCents: comm,
        netCents: net,
        resolvedMappingVersion: r.resolvedMappingVersion ?? null,
        rowStatus,
        errorMessage: errors.length > 0 ? errors.join("; ") : null,
      };
    });

    const validRowCount = evaluatedRows.filter((r) => r.rowStatus === "VALID").length;
    const errorRowCount = evaluatedRows.filter((r) => r.rowStatus !== "VALID").length;
    const batchStatus = errorRowCount > 0 ? "PARTIAL_ERROR" : "IMPORTED";

    const [batch] = await tx
      .insert(channelImportBatches)
      .values({
        companyId: params.companyId,
        branchId: params.branchId,
        source: params.source,
        importKey,
        revision: nextRevision,
        status: batchStatus,
        fileName: params.fileName.trim(),
        fileHash,
        rowCount: evaluatedRows.length,
        validRowCount,
        errorRowCount,
        importedBy: params.importedBy,
      })
      .returning();

    const insertedRows =
      evaluatedRows.length > 0
        ? await tx
            .insert(channelImportRows)
            .values(
              evaluatedRows.map((r) => ({
                ...r,
                batchId: batch.id,
                companyId: params.companyId,
              })),
            )
            .returning()
        : [];

    return { batch, rows: insertedRows, created: true };
  });
}

export async function voidChannelImportBatch(params: {
  companyId: string;
  batchId: string;
  actorId: string;
  reason: string;
}) {
  const reason = params.reason.trim();
  if (reason.length < 4) {
    throw ApiError.badRequest("El motivo de anulación es obligatorio (mínimo 4 caracteres).");
  }

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(channelImportBatches)
      .where(
        and(
          eq(channelImportBatches.id, params.batchId),
          eq(channelImportBatches.companyId, params.companyId),
        ),
      )
      .for("update");

    if (!existing) throw ApiError.notFound("Lote de importación no encontrado.");
    if (existing.status === "VOIDED") return existing;

    const [voided] = await tx
      .update(channelImportBatches)
      .set({
        status: "VOIDED",
        voidReason: reason,
        voidedBy: params.actorId,
        voidedAt: new Date(),
      })
      .where(eq(channelImportBatches.id, existing.id))
      .returning();

    return voided;
  });
}

export async function listChannelImportBatches(params: {
  companyId: string;
  branchId?: string;
  source?: ChannelImportSource;
}) {
  const conditions = [eq(channelImportBatches.companyId, params.companyId)];
  if (params.branchId) conditions.push(eq(channelImportBatches.branchId, params.branchId));
  if (params.source) conditions.push(eq(channelImportBatches.source, params.source));

  return db
    .select()
    .from(channelImportBatches)
    .where(and(...conditions))
    .orderBy(desc(channelImportBatches.importedAt));
}

/**
 * INT-03 — Conciliación corte → mix → settlement → depósito.
 * Cada etapa conserva su propia identidad, fecha e importe; diferencias y
 * depósitos ambiguos (varios candidatos o monto distinto) quedan explícitamente
 * gestionables sin duplicar ingreso ni ocultar discrepancias.
 */
export interface CutToDepositReconciliationInput {
  cut: { id: string; businessDate: string; grossSalesCents: number };
  mix: { batchId: string; businessDate: string; grossCents: number; revision: number };
  settlement: { id: string; settlementDate: string; grossCents: number; commissionCents: number; netCents: number };
  candidateDeposits: Array<{ id: string; depositDate: string; amountCents: number }>;
}

export interface CutToDepositReconciliationResult {
  stages: {
    cutId: string;
    mixBatchId: string;
    settlementId: string;
    matchedDepositId: string | null;
  };
  cutVsMixDiffCents: number;
  settlementArithmeticDiffCents: number;
  depositDiffCents: number | null;
  status: "RECONCILED" | "DISCREPANT" | "AMBIGUOUS_DEPOSIT" | "PENDING_DEPOSIT";
  issues: string[];
}

export function evaluateCutToDepositChain(
  input: CutToDepositReconciliationInput,
): CutToDepositReconciliationResult {
  const issues: string[] = [];
  const cutVsMixDiffCents = input.mix.grossCents - input.cut.grossSalesCents;
  if (cutVsMixDiffCents !== 0) {
    issues.push(`Diferencia corte vs mix: ${cutVsMixDiffCents}c.`);
  }

  const expectedNet = input.settlement.grossCents - input.settlement.commissionCents;
  const settlementArithmeticDiffCents = input.settlement.netCents - expectedNet;
  if (settlementArithmeticDiffCents !== 0) {
    issues.push(`Discrepancia aritmética en settlement: ${settlementArithmeticDiffCents}c.`);
  }

  if (input.candidateDeposits.length === 0) {
    issues.push("Sin depósito bancario candidato todavía.");
    return {
      stages: {
        cutId: input.cut.id,
        mixBatchId: input.mix.batchId,
        settlementId: input.settlement.id,
        matchedDepositId: null,
      },
      cutVsMixDiffCents,
      settlementArithmeticDiffCents,
      depositDiffCents: null,
      status: "PENDING_DEPOSIT",
      issues,
    };
  }

  if (input.candidateDeposits.length > 1) {
    issues.push(
      `Depósito ambiguo: ${input.candidateDeposits.length} depósitos candidatos requieren resolución manual.`,
    );
    return {
      stages: {
        cutId: input.cut.id,
        mixBatchId: input.mix.batchId,
        settlementId: input.settlement.id,
        matchedDepositId: null,
      },
      cutVsMixDiffCents,
      settlementArithmeticDiffCents,
      depositDiffCents: null,
      status: "AMBIGUOUS_DEPOSIT",
      issues,
    };
  }

  const deposit = input.candidateDeposits[0];
  const depositDiffCents = deposit.amountCents - input.settlement.netCents;
  if (depositDiffCents !== 0) {
    issues.push(`Diferencia settlement vs depósito bancario: ${depositDiffCents}c.`);
  }

  const status = issues.length === 0 ? "RECONCILED" : "DISCREPANT";
  return {
    stages: {
      cutId: input.cut.id,
      mixBatchId: input.mix.batchId,
      settlementId: input.settlement.id,
      matchedDepositId: deposit.id,
    },
    cutVsMixDiffCents,
    settlementArithmeticDiffCents,
    depositDiffCents,
    status,
    issues,
  };
}
