import { and, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { setTenantContext } from "@/lib/db/tenant-context";
import {
  branches,
  companies,
  invoices,
  payees,
  serviceOrders,
  serviceProviders,
  suppliers,
} from "@/lib/db/schema";
import { ApiError } from "@/lib/api/error";
import { isBranchScopedRole } from "@/lib/branch-scope";
import type { Role } from "@/lib/permissions";
import { normalizeCfdiRfc, parseOperatingCfdi } from "./operating-cfdi-parser";

export interface ServiceOrderCfdiActor {
  userId: string;
  companyId: string;
  role: Role;
  assignedBranchId?: string | null;
}

export interface ServiceOrderCfdiUploadResult {
  invoiceId: string;
  serviceOrderId: string;
  payeeId: string;
  uuid: string;
  folio: string | null;
  totalCents: number;
  dueDate: string;
}

const ISO_DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isValidIsoDay(day: string): boolean {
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

function addUtcDays(isoDay: string, days: number): string {
  const dt = new Date(`${isoDay}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

/**
 * Resuelve la fecha de vencimiento (`dueDate`) del CFDI de una Orden de Servicio:
 *   1. Si el usuario captura un `dueDate` explícito válido (>= fecha CFDI), manda.
 *   2. Si no, y el proveedor asociado tiene `paymentTermsDays > 0`, suma esos días a la fecha del CFDI.
 *   3. Fallback conservador: fecha de emisión del CFDI (contado).
 */
export function resolveServiceOrderCfdiDueDate(input: {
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
 * Captura directa de un CFDI XML para una Orden de Servicio (`destination = 'SERVICE_ORDER'`).
 *
 * Sustituye el flujo mezclado anterior donde las facturas de OS entraban por
 * `/api/inventory/invoices/upload` etiquetadas como `INVENTORY_PURCHASE`.
 * Aquí se valida:
 *   1. Pertenencia y alcance de sucursal de la OS (no DRAFT/REJECTED/CANCELLED).
 *   2. Validez fiscal del CFDI 4.0 MXN contra el RFC de la empresa receptora.
 *   3. Contraparte (`payees`) activa con RFC coincidente con el emisor del XML.
 *   4. Monto coherente con el monto de la OS (tolerancia ±1 centavo cuando la OS tiene monto).
 *   5. Unicidad global case-insensitive por UUID en `invoices`.
 */
export async function uploadServiceOrderCfdi(
  actor: ServiceOrderCfdiActor,
  input: { serviceOrderId: string; xml: string; payeeId?: string | null; dueDate?: string | null },
): Promise<ServiceOrderCfdiUploadResult> {
  if (!actor.userId || !actor.companyId) {
    throw ApiError.unauthorized("Sesión inválida.");
  }

  try {
    return await db.transaction(async (tx) => {
      await setTenantContext(tx, { companyId: actor.companyId, actorId: actor.userId });

      const [order] = await tx
        .select()
        .from(serviceOrders)
        .where(and(eq(serviceOrders.id, input.serviceOrderId), eq(serviceOrders.companyId, actor.companyId)))
        .for("update")
        .limit(1);

      if (!order) {
        throw ApiError.notFound("Orden de servicio no encontrada.");
      }

      if (isBranchScopedRole(actor.role) && actor.assignedBranchId !== order.branchId) {
        throw ApiError.forbidden("No puedes cargar facturas para una orden de servicio de otra sucursal.");
      }

      if (["DRAFT", "REJECTED", "CANCELLED"].includes(order.status)) {
        throw ApiError.conflict(
          `No se puede asociar un CFDI a una orden de servicio en estado ${order.status}.`,
        );
      }

      const [existingForOrder] = await tx
        .select({ id: invoices.id })
        .from(invoices)
        .where(and(eq(invoices.companyId, actor.companyId), eq(invoices.serviceOrderId, order.id)))
        .limit(1);

      if (existingForOrder) {
        throw ApiError.conflict("Esta orden de servicio ya tiene una factura asociada.");
      }

      const [company] = await tx
        .select({ taxId: companies.taxId })
        .from(companies)
        .where(eq(companies.id, actor.companyId))
        .limit(1);

      if (!company?.taxId?.trim()) {
        throw ApiError.badRequest("Configura el RFC de la empresa antes de cargar un CFDI.");
      }

      const [branch] = await tx
        .select({ id: branches.id })
        .from(branches)
        .where(and(eq(branches.id, order.branchId), eq(branches.companyId, actor.companyId)))
        .limit(1);

      if (!branch) {
        throw ApiError.badRequest("La sucursal de la orden de servicio no pertenece a esta empresa.");
      }

      const document = parseOperatingCfdi(input.xml, company.taxId);

      if (order.amount != null && Math.abs(order.amount - document.totalCents) > 1) {
        throw ApiError.conflict(
          `El total del CFDI ($${(document.totalCents / 100).toFixed(2)}) no coincide con el monto de la orden de servicio ($${(order.amount / 100).toFixed(2)}).`,
        );
      }

      // Verificar unicidad global case-insensitive por UUID.
      const [duplicate] = await tx
        .select({
          id: invoices.id,
          companyId: invoices.companyId,
          destination: invoices.destination,
        })
        .from(invoices)
        .where(sql`upper(${invoices.uuid}) = ${document.uuid}`)
        .limit(1);

      if (duplicate) {
        if (duplicate.companyId !== actor.companyId) {
          throw ApiError.conflict("Este CFDI ya fue registrado en otra empresa.");
        }
        throw ApiError.conflict(
          `Este CFDI ya está registrado en el sistema (destino actual: ${duplicate.destination}).`,
        );
      }

      // Resolver contraparte (payee) de la OS y validar RFC contra el emisor del XML.
      let candidatePayeeId: string | null = input.payeeId ?? null;
      let spRecord: { id: string; payeeId: string | null } | undefined;

      if (order.serviceProviderId) {
        [spRecord] = await tx
          .select({ id: serviceProviders.id, payeeId: serviceProviders.payeeId })
          .from(serviceProviders)
          .where(and(eq(serviceProviders.id, order.serviceProviderId), eq(serviceProviders.companyId, actor.companyId)))
          .limit(1);
        if (!candidatePayeeId && spRecord?.payeeId) {
          candidatePayeeId = spRecord.payeeId;
        }
      }

      let supplierPaymentTermsDays: number | null = null;
      if (order.supplierId) {
        const [sup] = await tx
          .select({ payeeId: suppliers.payeeId, paymentTermsDays: suppliers.paymentTermsDays })
          .from(suppliers)
          .where(and(eq(suppliers.id, order.supplierId), eq(suppliers.companyId, actor.companyId)))
          .limit(1);
        supplierPaymentTermsDays = sup?.paymentTermsDays ?? null;
        if (!candidatePayeeId && sup?.payeeId) candidatePayeeId = sup.payeeId;
      }

      let resolvedPayee: { id: string; name: string; taxId: string | null } | undefined;
      if (candidatePayeeId) {
        [resolvedPayee] = await tx
          .select({ id: payees.id, name: payees.name, taxId: payees.taxId })
          .from(payees)
          .where(and(eq(payees.id, candidatePayeeId), eq(payees.companyId, actor.companyId), eq(payees.active, true)))
          .limit(1);
        if (!resolvedPayee) {
          throw ApiError.badRequest("La contraparte seleccionada no existe o no está activa.");
        }
        if (resolvedPayee.taxId?.trim() && normalizeCfdiRfc(resolvedPayee.taxId) !== document.emitter.rfc) {
          throw ApiError.badRequest(
            `El RFC emisor del CFDI (${document.emitter.rfc}) no coincide con la contraparte "${resolvedPayee.name}" (${resolvedPayee.taxId}).`,
          );
        }
      } else {
        // Búsqueda determinista por RFC en payees activos de la empresa.
        const matchingPayees = await tx
          .select({ id: payees.id, name: payees.name, taxId: payees.taxId })
          .from(payees)
          .where(
            and(
              eq(payees.companyId, actor.companyId),
              eq(payees.active, true),
              sql`regexp_replace(upper(coalesce(${payees.taxId}, '')), '[[:space:]]', '', 'g') = ${document.emitter.rfc}`,
            ),
          )
          .limit(2);

        if (matchingPayees.length === 1) {
          resolvedPayee = matchingPayees[0];
        } else if (matchingPayees.length > 1) {
          throw ApiError.conflict(
            `Existen varias contrapartes activas con RFC ${document.emitter.rfc}. Vincula primero la contraparte en el proveedor de servicio.`,
          );
        } else {
          throw ApiError.badRequest(
            `No existe una contraparte activa con RFC ${document.emitter.rfc}. Regístrala en Finanzas → Contrapartes y vuelve a cargar el XML.`,
          );
        }
      }

      // Auto-enlazar service_providers.payee_id si aún estaba vacío.
      if (spRecord && !spRecord.payeeId) {
        await tx
          .update(serviceProviders)
          .set({ payeeId: resolvedPayee.id, updatedAt: new Date() })
          .where(and(eq(serviceProviders.id, spRecord.id), eq(serviceProviders.companyId, actor.companyId)));
      }

      const resolvedDueDate = resolveServiceOrderCfdiDueDate({
        invoiceDateIso: document.fecha,
        explicitDueDate: input.dueDate,
        supplierPaymentTermsDays,
      });

      const [created] = await tx
        .insert(invoices)
        .values({
          companyId: actor.companyId,
          branchId: order.branchId,
          supplierId: order.supplierId ?? null,
          payeeId: resolvedPayee.id,
          purchaseOrderId: null,
          receivingReportId: null,
          recurringContractId: null,
          serviceOrderId: order.id,
          destination: "SERVICE_ORDER",
          classifiedAt: new Date(),
          classifiedBy: actor.userId,
          classificationReason: `CFDI de orden de servicio ${order.folio} capturado`,
          classificationSource: "CAPTURE",
          uuid: document.uuid,
          folio: document.folio,
          serie: document.serie,
          fecha: document.fecha,
          subtotal: document.subtotalCents,
          taxAmount: document.taxCents,
          total: document.totalCents,
          currency: document.currency,
          rfcEmisor: document.emitter.rfc,
          nombreEmisor: document.emitter.name,
          rfcReceptor: document.receiver.rfc,
          nombreReceptor: document.receiver.name,
          matchStatus: "MATCHED",
          dueDate: resolvedDueDate,
          xmlContent: input.xml,
        })
        .returning();

      return {
        invoiceId: created.id,
        serviceOrderId: order.id,
        payeeId: resolvedPayee.id,
        uuid: created.uuid,
        folio: created.folio,
        totalCents: created.total,
        dueDate: resolvedDueDate,
      };
    }, { isolationLevel: "read committed" });
  } catch (error) {
    const failure = error as { code?: string; cause?: { code?: string } } | null;
    const code = failure?.code ?? failure?.cause?.code;
    if (code === "23505") {
      throw ApiError.conflict("Este CFDI ya fue registrado anteriormente.");
    }
    throw error;
  }
}
