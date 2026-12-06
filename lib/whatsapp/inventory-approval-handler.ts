import { db } from "@/lib/db";
import {
  companies,
  inventoryBatches,
  inventoryMovements,
  inventoryWaste,
  purchaseOrders,
  users,
} from "@/lib/db/schema";
import { and, eq, gte, or, sql } from "drizzle-orm";
import { getTenantOperatingConfig } from "@/lib/services/tenant-config-service";
import { PurchaseOrderService } from "@/lib/services/purchase-order-service";
import { AuditService } from "@/lib/services/audit-service";
import { evaluateApproval } from "@/lib/inventory/waste-approval";

export type InventoryWaCommand =
  | { kind: "PO"; action: "APPROVE" | "REJECT"; target: string; reason?: string }
  | { kind: "WASTE"; action: "APPROVE" | "REJECT"; target: string; reason?: string };

const CMD_RE = /^\s*(APROBAR|RECHAZAR)\s+(OC|MERMA)\s+([A-Za-z0-9-]+)(?:\s+(.+))?$/i;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX_PREFIX_RE = /^[0-9a-f]{6,32}$/i;

export function isUuidString(value: string): boolean {
  return UUID_RE.test(value.trim());
}

export function parseInventoryWhatsAppCommand(text: string): InventoryWaCommand | null {
  const match = CMD_RE.exec(text.trim());
  if (!match) return null;
  const action = match[1].toUpperCase() === "APROBAR" ? "APPROVE" : "REJECT";
  const kind = match[2].toUpperCase() === "OC" ? "PO" : "WASTE";
  const target = match[3].trim();
  const reason = match[4]?.trim() || undefined;
  return { kind, action, target, reason };
}

/**
 * INV-REM-15: valida si el rol del remitente puede aprobar según el modelo
 * operativo del cliente (`tenantOperatingConfig`: `managerAutonomy`,
 * `managerAuthLimitCents`, `doubleApprovalThresholdCents`).
 */
export function canActorApproveByOperatingConfig(params: {
  role: string;
  amountCents: number;
  config: {
    managerAutonomy: string;
    managerAuthLimitCents: number | null;
    doubleApprovalThresholdCents: number | null;
  };
}): { allowed: boolean; reason?: string } {
  const role = params.role.toUpperCase();
  if (role === "SUPER_ADMIN" || role === "OWNER" || role === "ADMIN") {
    return { allowed: true };
  }
  if (role !== "GERENTE") {
    return { allowed: false, reason: "Tu rol no tiene permisos para aprobar desde WhatsApp." };
  }
  if (params.config.managerAutonomy === "BAJA") {
    return {
      allowed: false,
      reason: "La empresa opera con autonomía BAJA: solo ADMIN u OWNER puede aprobar.",
    };
  }
  if (
    params.config.doubleApprovalThresholdCents !== null &&
    params.amountCents >= params.config.doubleApprovalThresholdCents
  ) {
    return {
      allowed: false,
      reason: "El monto supera el umbral de doble aprobación; requiere autorización corporativa (ADMIN/OWNER).",
    };
  }
  if (
    params.config.managerAuthLimitCents !== null &&
    params.amountCents > params.config.managerAuthLimitCents
  ) {
    return {
      allowed: false,
      reason: "El monto excede el tope de autorización de gerente configurado para tu empresa.",
    };
  }
  return { allowed: true };
}

export async function tryHandleInventoryWhatsAppCommand(params: {
  from: string;
  text: string;
}): Promise<{ handled: boolean; reply?: string }> {
  const cmd = parseInventoryWhatsAppCommand(params.text);
  if (!cmd) return { handled: false };

  const cleanPhone = params.from.replace(/\D/g, "");
  const [actor] = await db
    .select({
      id: users.id,
      role: users.role,
      companyId: users.companyId,
      branchId: users.branchId,
      name: users.name,
    })
    .from(users)
    .where(or(eq(users.phone, params.from), eq(users.phone, cleanPhone)))
    .limit(1);

  if (!actor || !actor.companyId) {
    return {
      handled: true,
      reply: "No pudimos verificar tu número como usuario activo de Pulso. Contacta a tu administrador.",
    };
  }

  const config = await getTenantOperatingConfig(actor.companyId);

  if (cmd.kind === "PO") {
    const poFilter = isUuidString(cmd.target)
      ? or(eq(purchaseOrders.poNumber, cmd.target), eq(purchaseOrders.id, cmd.target))
      : eq(purchaseOrders.poNumber, cmd.target);

    const [po] = await db
      .select()
      .from(purchaseOrders)
      .where(and(eq(purchaseOrders.companyId, actor.companyId), poFilter))
      .limit(1);

    if (!po) {
      return { handled: true, reply: `No se encontró la OC ${cmd.target} en tu empresa.` };
    }

    if (actor.role === "GERENTE" && actor.branchId && po.branchId !== actor.branchId) {
      return { handled: true, reply: "Solo puedes aprobar órdenes de compra de tu propia sucursal." };
    }

    if (cmd.action === "APPROVE" && po.status === "APPROVED") {
      return { handled: true, reply: `ℹ️ La OC ${po.poNumber} ya estaba aprobada.` };
    }
    if (cmd.action === "REJECT" && po.status === "REJECTED") {
      return { handled: true, reply: `ℹ️ La OC ${po.poNumber} ya estaba rechazada.` };
    }
    if (po.status !== "PENDING_APPROVAL" && po.status !== "DRAFT") {
      return {
        handled: true,
        reply: `La OC ${po.poNumber} no está pendiente de aprobación (estado actual: ${po.status}).`,
      };
    }

    const auth = canActorApproveByOperatingConfig({
      role: actor.role ?? "EMPLEADO",
      amountCents: po.totalAmount ?? 0,
      config,
    });
    if (!auth.allowed) {
      return { handled: true, reply: auth.reason };
    }

    if (cmd.action === "APPROVE") {
      await PurchaseOrderService.approvePO(po.id, actor.id, actor.companyId);
      return { handled: true, reply: `✅ OC ${po.poNumber} aprobada correctamente por ${actor.name ?? "usuario"}.` };
    } else {
      await PurchaseOrderService.rejectPO(
        po.id,
        actor.id,
        cmd.reason || "Rechazada desde WhatsApp",
        actor.companyId,
      );
      return { handled: true, reply: `❌ OC ${po.poNumber} rechazada.` };
    }
  }

  // WASTE approval/rejection (soporta UUID completo o prefijo hex seguro sin error 22P02)
  let wasteMatches: Array<typeof inventoryWaste.$inferSelect> = [];
  if (isUuidString(cmd.target)) {
    wasteMatches = await db
      .select()
      .from(inventoryWaste)
      .where(and(eq(inventoryWaste.companyId, actor.companyId), eq(inventoryWaste.id, cmd.target)))
      .limit(1);
  } else if (HEX_PREFIX_RE.test(cmd.target)) {
    const prefix = `${cmd.target.toLowerCase()}%`;
    wasteMatches = await db
      .select()
      .from(inventoryWaste)
      .where(
        and(
          eq(inventoryWaste.companyId, actor.companyId),
          sql`${inventoryWaste.id}::text LIKE ${prefix}`,
        ),
      )
      .limit(2);
  }

  if (wasteMatches.length === 0) {
    return { handled: true, reply: `No se encontró el registro de merma ${cmd.target}.` };
  }
  if (wasteMatches.length > 1) {
    return {
      handled: true,
      reply: `El código ${cmd.target} coincide con varias mermas; envía el identificador completo.`,
    };
  }
  const waste = wasteMatches[0];

  if (waste.approvalStatus !== "PENDING_APPROVAL") {
    return { handled: true, reply: `La merma ya fue procesada (estado actual: ${waste.approvalStatus}).` };
  }
  if (actor.role === "GERENTE" && actor.branchId && waste.branchId !== actor.branchId) {
    return { handled: true, reply: "Solo puedes aprobar mermas de tu propia sucursal." };
  }

  const auth = canActorApproveByOperatingConfig({
    role: actor.role ?? "EMPLEADO",
    amountCents: waste.totalLoss ?? 0,
    config,
  });
  if (!auth.allowed) {
    return { handled: true, reply: auth.reason };
  }

  if (cmd.action === "APPROVE") {
    const [company] = await db
      .select({ capCents: companies.courtesyWasteMonthlyCapCents })
      .from(companies)
      .where(eq(companies.id, actor.companyId))
      .limit(1);

    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);

    const [monthAgg] = await db
      .select({
        approvedCents: sql<string>`coalesce(sum(${inventoryWaste.totalLoss}), 0)`,
      })
      .from(inventoryWaste)
      .where(
        and(
          eq(inventoryWaste.companyId, actor.companyId),
          eq(inventoryWaste.approvalStatus, "APPROVED"),
          sql`${inventoryWaste.reason} IN ('STAFF', 'COURTESY')`,
          gte(inventoryWaste.recordedAt, monthStart),
        ),
      );

    const decision = evaluateApproval({
      role: actor.role ?? "EMPLEADO",
      capCents: company?.capCents ?? null,
      monthApprovedCents: Number(monthAgg?.approvedCents ?? 0),
      thisLossCents: waste.totalLoss ?? 0,
    });
    if (!decision.allowed) {
      return {
        handled: true,
        reply:
          decision.errorCode === "CAP_EXCEEDED_ELEVATED_REQUIRED"
            ? "El tope mensual de cortesías/consumo está excedido: requiere aprobación de ADMIN u OWNER."
            : "Tu rol no tiene permisos para aprobar esta merma.",
      };
    }

    const txOutcome = await db.transaction(async (tx) => {
      if (waste.batchId) {
        const [batch] = await tx
          .select({
            id: inventoryBatches.id,
            currentQuantity: inventoryBatches.currentQuantity,
            status: inventoryBatches.status,
          })
          .from(inventoryBatches)
          .where(eq(inventoryBatches.id, waste.batchId))
          .for("update")
          .limit(1);

        if (!batch) {
          return { ok: false as const, error: "El lote asociado a la merma ya no existe." };
        }

        const remaining = Number(batch.currentQuantity) - Number(waste.quantity);
        if (remaining < 0) {
          return {
            ok: false as const,
            error: `El lote solo tiene ${batch.currentQuantity} ${waste.unit} disponibles.`,
          };
        }

        await tx
          .update(inventoryBatches)
          .set({
            currentQuantity: String(remaining),
            status: Number(remaining.toFixed(4)) === 0 ? "DEPLETED" : batch.status,
            updatedAt: new Date(),
          })
          .where(eq(inventoryBatches.id, batch.id));

        await tx.insert(inventoryMovements).values({
          branchId: waste.branchId,
          itemId: waste.itemId,
          batchId: waste.batchId,
          type: "USAGE",
          quantityChange: String(-Number(waste.quantity)),
          reason: waste.reason === "STAFF" ? "Consumo de Personal" : "Cortesía a Cliente",
          performedBy: actor.id,
          timestamp: new Date(),
        });
      }

      await tx
        .update(inventoryWaste)
        .set({
          approvalStatus: "APPROVED",
          approvedBy: actor.id,
          approvedAt: new Date(),
        })
        .where(eq(inventoryWaste.id, waste.id));

      await AuditService.logCriticalInventoryAction(
        {
          companyId: actor.companyId,
          branchId: waste.branchId,
          action: "UPDATE",
          entityType: "WASTE",
          entityId: waste.id,
          oldValue: { approvalStatus: waste.approvalStatus },
          newValue: { approvalStatus: "APPROVED", via: "WHATSAPP" },
          performedBy: actor.id,
          reason: cmd.reason || `Aprobación de merma vía WhatsApp (${waste.reason})`,
          metadata: { batchId: waste.batchId, totalLoss: waste.totalLoss },
        },
        tx,
      );

      return { ok: true as const };
    });

    if (!txOutcome.ok) {
      return { handled: true, reply: `⚠️ No se pudo aprobar la merma: ${txOutcome.error}` };
    }

    return { handled: true, reply: `✅ Merma ${waste.id.slice(0, 8)} aprobada y descontada de inventario.` };
  }

  await db.transaction(async (tx) => {
    await tx
      .update(inventoryWaste)
      .set({
        approvalStatus: "REJECTED",
        approvedBy: actor.id,
        approvedAt: new Date(),
      })
      .where(eq(inventoryWaste.id, waste.id));

    await AuditService.logCriticalInventoryAction(
      {
        companyId: actor.companyId,
        branchId: waste.branchId,
        action: "UPDATE",
        entityType: "WASTE",
        entityId: waste.id,
        oldValue: { approvalStatus: waste.approvalStatus },
        newValue: { approvalStatus: "REJECTED", via: "WHATSAPP" },
        performedBy: actor.id,
        reason: cmd.reason || "Rechazo de merma vía WhatsApp",
      },
      tx,
    );
  });

  return { handled: true, reply: `❌ Merma ${waste.id.slice(0, 8)} rechazada.` };
}
