/**
 * FIN-04 — Servicio de solicitudes de pago trazables.
 *
 * Garantías:
 * 1. Idempotente por `(company_id, obligation_type, obligation_id)`: repetir
 *    la solicitud nunca duplica deuda ni crea una segunda obligación.
 * 2. `approvalStatus` y `executionStatus` son estados independientes.
 * 3. Aprobar exige actor distinto del solicitante (`403`).
 * 4. Ejecutar pago parcial o total exige `approvalStatus === "APPROVED"`,
 *    nunca sobrepaga el `remainingBalanceCents` (`409`) y mantiene la
 *    invariante `paidAmountCents + remainingBalanceCents === totalAmountCents`.
 */
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { paymentRequests } from "@/lib/db/schema";
import type { PaymentRequestObligationType } from "@/lib/db/schema/payment-requests";
import { ApiError } from "@/lib/api/error";
import { nextFolio } from "./folio-generator";

export type PaymentRequestRow = typeof paymentRequests.$inferSelect;

export async function createOrGetPaymentRequest(params: {
  companyId: string;
  branchId?: string | null;
  obligationType: PaymentRequestObligationType;
  obligationId: string;
  description: string;
  totalAmountCents: number;
  currency?: string;
  requestedBy: string;
}): Promise<{ request: PaymentRequestRow; created: boolean }> {
  if (!Number.isInteger(params.totalAmountCents) || params.totalAmountCents <= 0) {
    throw ApiError.badRequest("totalAmountCents debe ser un entero positivo.");
  }
  const obId = params.obligationId.trim();
  if (!obId) throw ApiError.badRequest("obligationId es obligatorio.");

  return db.transaction(async (tx) => {
    // Verificar idempotencia antes de consumir consecutivo para evitar huecos en la serie SP.
    const [alreadyExisting] = await tx
      .select()
      .from(paymentRequests)
      .where(
        and(
          eq(paymentRequests.companyId, params.companyId),
          eq(paymentRequests.obligationType, params.obligationType),
          eq(paymentRequests.obligationId, obId),
        ),
      )
      .limit(1);

    if (alreadyExisting) {
      return { request: alreadyExisting, created: false };
    }

    const issued = await nextFolio({
      companyId: params.companyId,
      branchId: params.branchId ?? null,
      docType: "SP",
      tx,
    });

    const inserted = await tx
      .insert(paymentRequests)
      .values({
        companyId: params.companyId,
        branchId: params.branchId ?? null,
        folio: issued.folio,
        obligationType: params.obligationType,
        obligationId: obId,
        description: params.description.trim(),
        currency: params.currency ?? "MXN",
        totalAmountCents: params.totalAmountCents,
        paidAmountCents: 0,
        remainingBalanceCents: params.totalAmountCents,
        approvalStatus: "PENDING",
        executionStatus: "UNPAID",
        requestedBy: params.requestedBy,
      })
      .onConflictDoNothing()
      .returning();

    if (inserted.length > 0) {
      return { request: inserted[0], created: true };
    }

    const [existing] = await tx
      .select()
      .from(paymentRequests)
      .where(
        and(
          eq(paymentRequests.companyId, params.companyId),
          eq(paymentRequests.obligationType, params.obligationType),
          eq(paymentRequests.obligationId, obId),
        ),
      )
      .limit(1);

    if (!existing) {
      throw ApiError.conflict("No se pudo recuperar la solicitud de pago existente.");
    }
    return { request: existing, created: false };
  });
}

export async function approvePaymentRequest(params: {
  companyId: string;
  requestId: string;
  approvedBy: string;
  reason?: string | null;
}): Promise<PaymentRequestRow> {
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(paymentRequests)
      .where(
        and(
          eq(paymentRequests.id, params.requestId),
          eq(paymentRequests.companyId, params.companyId),
        ),
      )
      .for("update");

    if (!existing) throw ApiError.notFound("Solicitud de pago no encontrada.");
    if (existing.requestedBy === params.approvedBy) {
      throw ApiError.forbidden(
        "Segregación de funciones (FIN-04): quien solicita el pago no puede aprobarlo.",
      );
    }
    if (existing.approvalStatus === "REJECTED") {
      throw ApiError.conflict("No se puede aprobar una solicitud ya rechazada.");
    }
    if (existing.approvalStatus === "APPROVED") {
      return existing;
    }

    const now = new Date();
    const [updated] = await tx
      .update(paymentRequests)
      .set({
        approvalStatus: "APPROVED",
        approvedBy: params.approvedBy,
        approvedAt: now,
        approvalReason: params.reason?.trim() || "Aprobado",
        updatedAt: now,
      })
      .where(eq(paymentRequests.id, existing.id))
      .returning();

    return updated;
  });
}

export async function recordPaymentRequestExecution(params: {
  companyId: string;
  requestId: string;
  amountCents: number;
  paymentRunId?: string | null;
}): Promise<PaymentRequestRow> {
  if (!Number.isInteger(params.amountCents) || params.amountCents <= 0) {
    throw ApiError.badRequest("El importe de ejecución debe ser un entero positivo.");
  }

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(paymentRequests)
      .where(
        and(
          eq(paymentRequests.id, params.requestId),
          eq(paymentRequests.companyId, params.companyId),
        ),
      )
      .for("update");

    if (!existing) throw ApiError.notFound("Solicitud de pago no encontrada.");
    if (existing.approvalStatus !== "APPROVED") {
      throw ApiError.conflict(
        "La solicitud debe estar aprobada antes de ejecutar pagos (FIN-04).",
      );
    }
    if (params.amountCents > existing.remainingBalanceCents) {
      throw ApiError.conflict(
        `El pago (${params.amountCents}c) excede el saldo pendiente (${existing.remainingBalanceCents}c).`,
      );
    }

    const nextPaid = existing.paidAmountCents + params.amountCents;
    const nextRemaining = existing.totalAmountCents - nextPaid;
    const nextExecution = nextRemaining === 0 ? "PAID" : "PARTIAL";

    const [updated] = await tx
      .update(paymentRequests)
      .set({
        paidAmountCents: nextPaid,
        remainingBalanceCents: nextRemaining,
        executionStatus: nextExecution,
        paymentRunId: params.paymentRunId ?? existing.paymentRunId,
        updatedAt: new Date(),
      })
      .where(eq(paymentRequests.id, existing.id))
      .returning();

    return updated;
  });
}

export async function listPaymentRequests(params: {
  companyId: string;
  branchId?: string;
}): Promise<PaymentRequestRow[]> {
  const conditions = [eq(paymentRequests.companyId, params.companyId)];
  if (params.branchId) conditions.push(eq(paymentRequests.branchId, params.branchId));

  return db
    .select()
    .from(paymentRequests)
    .where(and(...conditions))
    .orderBy(desc(paymentRequests.createdAt));
}

/**
 * Traduce el tipo de partida de Tesorería (`payment_run_items.item_type`) al
 * tipo de obligación de `payment_requests`. Los tipos que no tienen solicitud
 * directa (p. ej. impuestos o reposiciones) devuelven `null`.
 */
export function mapPaymentRunItemTypeToObligationType(
  itemType: string,
): PaymentRequestObligationType | null {
  switch (itemType) {
    case "INVOICE":
      return "INVOICE";
    case "OPERATING_EXPENSE":
      return "EXPENSE";
    case "PAYROLL":
      return "PAYROLL";
    case "SERVICE_ORDER":
      return "SERVICE_ORDER";
    default:
      return null;
  }
}

type PaymentRequestTx = Pick<typeof db, "select" | "update">;

/**
 * Enlaza la corrida (`paymentRunId`) a cualquier solicitud de pago `APPROVED`
 * abierta que corresponda a la obligación recién agendada en Tesorería.
 */
export async function linkPaymentRequestToRunInTx(
  tx: PaymentRequestTx,
  params: {
    companyId: string;
    itemType: string;
    referenceId: string;
    paymentRunId: string;
  },
): Promise<PaymentRequestRow | null> {
  const obligationType = mapPaymentRunItemTypeToObligationType(params.itemType);
  if (!obligationType) return null;

  const [existing] = await tx
    .select()
    .from(paymentRequests)
    .where(
      and(
        eq(paymentRequests.companyId, params.companyId),
        eq(paymentRequests.obligationType, obligationType),
        eq(paymentRequests.obligationId, params.referenceId),
      ),
    )
    .for("update")
    .limit(1);

  if (
    !existing ||
    existing.approvalStatus !== "APPROVED" ||
    existing.executionStatus === "PAID" ||
    existing.executionStatus === "CANCELLED"
  ) {
    return null;
  }

  const [updated] = await tx
    .update(paymentRequests)
    .set({
      paymentRunId: params.paymentRunId,
      updatedAt: new Date(),
    })
    .where(eq(paymentRequests.id, existing.id))
    .returning();

  return updated ?? existing;
}

/**
 * Sincroniza el avance de una solicitud de pago (`SP-*`) cuando su partida en
 * Tesorería queda liquidada (`CONFIRMED`). Nunca sobrepaga el saldo restante e
 * ignora de forma segura obligaciones sin solicitud o ya cubiertas.
 */
export async function syncPaymentRequestSettlementInTx(
  tx: PaymentRequestTx,
  params: {
    companyId: string;
    itemType: string;
    referenceId: string;
    amountCents: number;
    paymentRunId: string;
  },
): Promise<PaymentRequestRow | null> {
  const obligationType = mapPaymentRunItemTypeToObligationType(params.itemType);
  if (!obligationType || !Number.isInteger(params.amountCents) || params.amountCents <= 0) {
    return null;
  }

  const [existing] = await tx
    .select()
    .from(paymentRequests)
    .where(
      and(
        eq(paymentRequests.companyId, params.companyId),
        eq(paymentRequests.obligationType, obligationType),
        eq(paymentRequests.obligationId, params.referenceId),
      ),
    )
    .for("update")
    .limit(1);

  if (
    !existing ||
    existing.approvalStatus !== "APPROVED" ||
    existing.executionStatus === "PAID" ||
    existing.executionStatus === "CANCELLED" ||
    existing.remainingBalanceCents <= 0
  ) {
    return null;
  }

  const applied = Math.min(params.amountCents, existing.remainingBalanceCents);
  const nextPaid = existing.paidAmountCents + applied;
  const nextRemaining = existing.totalAmountCents - nextPaid;
  const nextExecution = nextRemaining === 0 ? "PAID" : "PARTIAL";

  const [updated] = await tx
    .update(paymentRequests)
    .set({
      paidAmountCents: nextPaid,
      remainingBalanceCents: nextRemaining,
      executionStatus: nextExecution,
      paymentRunId: params.paymentRunId,
      updatedAt: new Date(),
    })
    .where(eq(paymentRequests.id, existing.id))
    .returning();

  return updated ?? existing;
}
