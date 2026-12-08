import { and, eq } from "drizzle-orm";
import { withCompanyContext } from "@/lib/db/tenant-context";
import { invoices } from "@/lib/db/schema";
import { ApiError } from "@/lib/api/error";
import type { BranchScope } from "@/lib/branch-scope";
import { AuditService } from "./audit-service";

function assertInvoiceScope(scope: BranchScope, invoiceBranchId: string | null) {
  if (scope.kind === "ALL") return;
  if (scope.kind === "NONE") {
    throw ApiError.forbidden("Tu usuario no tiene una sucursal asignada para modificar facturas.");
  }
  if (!invoiceBranchId || invoiceBranchId !== scope.branchId) {
    throw ApiError.forbidden("No tienes acceso a facturas de otra sucursal.");
  }
}

const ISO_DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidIsoDay(day: string): boolean {
  const m = ISO_DAY_RE.exec(day);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const dom = Number(m[3]);
  const dt = new Date(Date.UTC(year, month - 1, dom));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === dom
  );
}

export function addUtcDays(isoDay: string, days: number): string {
  const dt = new Date(`${isoDay}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

/**
 * Resuelve la fecha de vencimiento (`dueDate`) de un CFDI:
 *   1. Si el usuario captura un `dueDate` explícito válido (>= fecha CFDI), manda.
 *   2. Si no, y el proveedor asociado tiene `paymentTermsDays > 0`, suma esos días a la fecha del CFDI.
 *   3. Fallback conservador: fecha de emisión del CFDI (contado).
 */
export function resolveInvoiceDueDate(input: {
  invoiceDateIso: string;
  explicitDueDate?: string | null;
  supplierPaymentTermsDays?: number | null;
}): string {
  const emissionDate = input.invoiceDateIso.slice(0, 10);
  if (!isValidIsoDay(emissionDate)) {
    throw ApiError.badRequest("La fecha de emisión del CFDI no es válida.");
  }

  const explicit = input.explicitDueDate?.trim() || null;
  if (explicit) {
    if (!isValidIsoDay(explicit)) {
      throw ApiError.badRequest("La fecha de vencimiento debe tener formato YYYY-MM-DD válido.");
    }
    if (explicit < emissionDate) {
      throw ApiError.badRequest(
        `La fecha de vencimiento (${explicit}) no puede ser anterior a la emisión del CFDI (${emissionDate}).`,
      );
    }
    return explicit;
  }

  const terms = input.supplierPaymentTermsDays;
  if (typeof terms === "number" && Number.isInteger(terms) && terms > 0) {
    return addUtcDays(emissionDate, terms);
  }

  return emissionDate;
}

/**
 * Valida la captura inicial o reprogramación de `dueDate` en una factura PENDING.
 * Si la factura ya tenía fecha de vencimiento, exige un motivo de al menos 5 caracteres.
 */
export function validateInvoiceReschedule(input: {
  currentDueDate: string | null;
  newDueDate: string;
  emissionDateIso?: string | null;
  reason?: string | null;
}): { normalizedDueDate: string; normalizedReason: string | null } {
  const normalizedDueDate = input.newDueDate.trim();
  if (!isValidIsoDay(normalizedDueDate)) {
    throw ApiError.badRequest("La fecha de vencimiento debe tener formato YYYY-MM-DD válido.");
  }

  const emissionDate = input.emissionDateIso?.slice(0, 10) ?? null;
  if (emissionDate && isValidIsoDay(emissionDate) && normalizedDueDate < emissionDate) {
    throw ApiError.badRequest(
      `La fecha de vencimiento (${normalizedDueDate}) no puede ser anterior a la emisión del CFDI (${emissionDate}).`,
    );
  }

  const trimmedReason = input.reason?.trim() || null;
  if (input.currentDueDate && (!trimmedReason || trimmedReason.length < 5)) {
    throw ApiError.badRequest(
      "Para reprogramar una fecha de vencimiento ya capturada indica un motivo de al menos 5 caracteres.",
    );
  }

  return { normalizedDueDate, normalizedReason: trimmedReason };
}

export async function rescheduleInvoiceDueDate(input: {
  invoiceId: string;
  companyId: string;
  scope: BranchScope;
  actorId: string;
  actorName: string;
  newDueDate: string;
  reason?: string | null;
}) {
  return withCompanyContext(
    {
      companyId: input.companyId,
      branchId: input.scope.kind === "BRANCH" ? input.scope.branchId : null,
      actorId: input.actorId,
    },
    async (tx) => {
      const [invoice] = await tx
        .select()
        .from(invoices)
        .where(and(eq(invoices.id, input.invoiceId), eq(invoices.companyId, input.companyId)))
        .limit(1);

      if (!invoice) {
        throw ApiError.notFound("Factura no encontrada.");
      }

      assertInvoiceScope(input.scope, invoice.branchId ?? null);

      if (invoice.paymentStatus !== "PENDING") {
        throw ApiError.badRequest(
          "Solo se puede modificar la fecha de vencimiento de una factura pendiente de pago.",
        );
      }

      if (invoice.satStatus === "CANCELADO") {
        throw ApiError.badRequest("No se puede reprogramar una factura cancelada ante el SAT.");
      }

      const { normalizedDueDate, normalizedReason } = validateInvoiceReschedule({
        currentDueDate: invoice.dueDate ?? null,
        newDueDate: input.newDueDate,
        emissionDateIso: invoice.fecha,
        reason: input.reason,
      });

      const previousDueDate = invoice.dueDate ?? null;
      const auditNote = previousDueDate
        ? `Vencimiento reprogramado de ${previousDueDate} a ${normalizedDueDate} por ${input.actorName}${normalizedReason ? ` (${normalizedReason})` : ""}`
        : `Vencimiento capturado: ${normalizedDueDate} por ${input.actorName}${normalizedReason ? ` (${normalizedReason})` : ""}`;

      const nextNotes = invoice.paymentNotes
        ? `${invoice.paymentNotes} · ${auditNote}`
        : auditNote;

      const [updated] = await tx
        .update(invoices)
        .set({
          dueDate: normalizedDueDate,
          paymentNotes: nextNotes,
          updatedAt: new Date(),
        })
        .where(and(eq(invoices.id, invoice.id), eq(invoices.companyId, input.companyId)))
        .returning();

      await AuditService.logInventoryAction(
        {
          companyId: input.companyId,
          branchId: invoice.branchId ?? undefined,
          action: "UPDATE",
          entityType: invoice.payeeId
            ? "PAYEE"
            : invoice.purchaseOrderId
              ? "PURCHASE_ORDER"
              : "SUPPLIER",
          entityId: invoice.id,
          oldValue: { dueDate: previousDueDate },
          newValue: { dueDate: normalizedDueDate },
          performedBy: input.actorId,
          reason: normalizedReason ?? "Captura inicial de fecha de vencimiento",
          metadata: {
            invoiceId: invoice.id,
            destination: invoice.destination,
            field: "dueDate",
          },
        },
        tx,
      );

      return updated;
    },
  );
}
