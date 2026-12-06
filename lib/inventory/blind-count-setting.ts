import { eq } from "drizzle-orm";
import { companies } from "@/lib/db/schema";
import { ApiError } from "@/lib/api/error";
import { AuditService } from "@/lib/services/audit-service";

const BLIND_COUNT_ADMIN_ROLES = new Set(["SUPER_ADMIN", "OWNER", "ADMIN"]);

export function canManageBlindStockCount(role: string | null | undefined): boolean {
  if (!role) return false;
  return BLIND_COUNT_ADMIN_ROLES.has(role.toUpperCase());
}

/**
 * QSR-INV-02 (Task 3): restringe el cambio de conteo físico ciego a roles
 * corporativos (`SUPER_ADMIN`, `OWNER`, `ADMIN`) y registra bitácora atómica
 * en `config_change_logs` dentro de la misma transacción.
 */
export async function updateBlindStockCountSetting(params: {
  companyId: string;
  actorId: string;
  role: string | null | undefined;
  enabled: boolean;
}): Promise<{ previous: boolean; current: boolean; changed: boolean }> {
  if (!canManageBlindStockCount(params.role)) {
    throw ApiError.forbidden(
      "Solo roles corporativos (OWNER/ADMIN) pueden modificar el modo de conteo físico ciego.",
    );
  }

  return AuditService.withAuditTransaction(async (tx) => {
    const [existing] = await tx
      .select({ blindStockCount: companies.blindStockCount })
      .from(companies)
      .where(eq(companies.id, params.companyId))
      .limit(1);

    if (!existing) {
      throw ApiError.notFound("Empresa no encontrada.");
    }

    const previous = Boolean(existing.blindStockCount);
    if (previous === params.enabled) {
      return { previous, current: params.enabled, changed: false };
    }

    await tx
      .update(companies)
      .set({ blindStockCount: params.enabled, updatedAt: new Date() })
      .where(eq(companies.id, params.companyId));

    await AuditService.logCriticalConfigChange(
      {
        companyId: params.companyId,
        performedBy: params.actorId,
        fieldName: "blind_stock_count",
        oldValue: { blindStockCount: previous },
        newValue: { blindStockCount: params.enabled },
        reason: params.enabled
          ? "Activación de conteo físico ciego a nivel empresa"
          : "Desactivación de conteo físico ciego a nivel empresa",
      },
      tx,
    );

    return { previous, current: params.enabled, changed: true };
  });
}
