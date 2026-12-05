import { db } from "@/lib/db";
import { inventoryWaste, purchaseOrders, users } from "@/lib/db/schema";
import { and, eq, or } from "drizzle-orm";
import { getTenantOperatingConfig } from "@/lib/services/tenant-config-service";
import { PurchaseOrderService } from "@/lib/services/purchase-order-service";
import { AuditService } from "@/lib/services/audit-service";

export type InventoryWaCommand =
  | { kind: "PO"; action: "APPROVE" | "REJECT"; target: string; reason?: string }
  | { kind: "WASTE"; action: "APPROVE" | "REJECT"; target: string; reason?: string };

const CMD_RE = /^\s*(APROBAR|RECHAZAR)\s+(OC|MERMA)\s+([A-Za-z0-9-]+)(?:\s+(.+))?$/i;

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
    const [po] = await db
      .select()
      .from(purchaseOrders)
      .where(
        and(
          eq(purchaseOrders.companyId, actor.companyId),
          or(eq(purchaseOrders.poNumber, cmd.target), eq(purchaseOrders.id, cmd.target)),
        ),
      )
      .limit(1);

    if (!po) {
      return { handled: true, reply: `No se encontró la OC ${cmd.target} en tu empresa.` };
    }

    if (actor.role === "GERENTE" && actor.branchId && po.branchId !== actor.branchId) {
      return { handled: true, reply: "Solo puedes aprobar órdenes de compra de tu propia sucursal." };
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

  // WASTE approval/rejection
  const [waste] = await db
    .select()
    .from(inventoryWaste)
    .where(and(eq(inventoryWaste.companyId, actor.companyId), eq(inventoryWaste.id, cmd.target)))
    .limit(1);

  if (!waste) {
    return { handled: true, reply: `No se encontró el registro de merma ${cmd.target}.` };
  }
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

  const nextStatus = cmd.action === "APPROVE" ? "APPROVED" : "REJECTED";
  await db
    .update(inventoryWaste)
    .set({
      approvalStatus: nextStatus,
      approvedBy: actor.id,
      approvedAt: new Date(),
    })
    .where(eq(inventoryWaste.id, waste.id));

  await AuditService.logInventoryAction({
    companyId: actor.companyId,
    branchId: waste.branchId,
    action: "UPDATE",
    entityType: "WASTE",
    entityId: waste.id,
    oldValue: { approvalStatus: waste.approvalStatus },
    newValue: { approvalStatus: nextStatus, via: "WHATSAPP" },
    performedBy: actor.id,
    reason: cmd.reason || `Resolución de merma vía WhatsApp (${nextStatus})`,
  });

  return {
    handled: true,
    reply:
      nextStatus === "APPROVED"
        ? `✅ Merma ${waste.id.slice(0, 8)} aprobada.`
        : `❌ Merma ${waste.id.slice(0, 8)} rechazada.`,
  };
}
