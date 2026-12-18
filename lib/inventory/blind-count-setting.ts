import { and, eq, sql } from "drizzle-orm";
import { companies, configChangeLogs, users } from "@/lib/db/schema";
import { ApiError } from "@/lib/api/error";
import { AuditService } from "@/lib/services/audit-service";
import { configChangeReasonSchema } from "@/lib/company/config-change-reason";
import { setTenantContext } from "@/lib/db/tenant-context";

const BLIND_COUNT_ADMIN_ROLES = new Set(["SUPER_ADMIN", "OWNER", "ADMIN"]);

export function canManageBlindStockCount(role: string | null | undefined): boolean {
  if (!role) return false;
  return BLIND_COUNT_ADMIN_ROLES.has(role.toUpperCase());
}

/**
 * QSR-INV-02 / AF-05.e4d2: restringe el cambio de conteo físico ciego a roles
 * corporativos (`SUPER_ADMIN`, `OWNER`, `ADMIN`), exige motivo humano explícito,
 * bloquea la fila de empresa (`FOR UPDATE`), valida pertenencia del actor y
 * registra bitácora atómica en `config_change_logs` dentro de la misma transacción.
 */
export async function updateBlindStockCountSetting(params: {
  companyId: string;
  actorId: string;
  role: string | null | undefined;
  enabled: boolean;
  reason: string;
}): Promise<{ previous: boolean; current: boolean; changed: boolean }> {
  if (!canManageBlindStockCount(params.role)) {
    throw ApiError.forbidden(
      "Solo roles corporativos (OWNER/ADMIN) pueden modificar el modo de conteo físico ciego.",
    );
  }

  const parsedReason = configChangeReasonSchema.safeParse(params.reason);
  if (!parsedReason.success) {
    throw ApiError.badRequest(
      parsedReason.error.issues[0]?.message || "Escribe un motivo válido para el cambio.",
    );
  }

  const actorId = params.actorId?.trim();
  if (!actorId) {
    throw ApiError.badRequest("Falta el autor del cambio.");
  }

  return AuditService.withAuditTransaction(async (tx) => {
    if (typeof tx.execute === "function") {
      await setTenantContext(tx, { companyId: params.companyId, actorId });
    }

    const [existing] = await tx
      .select({ blindStockCount: companies.blindStockCount })
      .from(companies)
      .where(eq(companies.id, params.companyId))
      .for("update");

    if (!existing) {
      throw ApiError.notFound("Empresa no encontrada.");
    }

    const [actor] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, actorId), eq(users.companyId, params.companyId)))
      .for("share");

    if (!actor) {
      throw ApiError.forbidden("El autor no pertenece a esta empresa.");
    }

    const previous = Boolean(existing.blindStockCount);
    if (previous === params.enabled) {
      return { previous, current: params.enabled, changed: false };
    }

    await tx
      .update(companies)
      .set({ blindStockCount: params.enabled, updatedAt: new Date() })
      .where(eq(companies.id, params.companyId));

    await tx.insert(configChangeLogs).values({
      companyId: params.companyId,
      userId: actorId,
      fieldName: "blind_stock_count",
      oldValue: { blindStockCount: previous },
      newValue: { blindStockCount: params.enabled },
      reason: parsedReason.data,
      performedAt: sql`clock_timestamp()`,
    });

    return { previous, current: params.enabled, changed: true };
  });
}
