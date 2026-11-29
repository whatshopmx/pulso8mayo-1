import { NextRequest } from "next/server";
import { equipmentService } from "@/lib/services/equipment-service";
import { ApiHandler } from "@/lib/api/response";
import { requireTenant, requireAuth } from "@/lib/tenant-context";
import { resolveEquipmentScope } from "@/lib/equipment/scope";
import { analyzeEquipmentMaintenanceHistory } from "@/lib/services/equipment-maintenance-analytics";

/**
 * GET /api/equipment/[id]/maintenance/analytics (OPE-02)
 * Devuelve downtime, costo acumulado, reincidencia y recomendación explicable
 * (INSUFFICIENT_HISTORY | MAINTAIN | REPAIR | REPLACE) para un equipo en alcance.
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { user } = await requireAuth();
    const tenant = await requireTenant();
    const { id } = await params;

    if (!tenant.id) {
      return ApiHandler.error(new Error("Unauthorized"), 401);
    }

    const scope = resolveEquipmentScope(user.role, user.branchId ?? null, tenant.branchId ?? null);
    const equipment = await equipmentService.getEquipmentInScope({
      equipmentId: id,
      companyId: tenant.id,
      scope,
    });

    const url = new URL(req.url);
    const rawWindow = url.searchParams.get("windowDays");
    const windowDays = rawWindow ? Math.min(365, Math.max(7, parseInt(rawWindow, 10) || 90)) : 90;

    const history = await equipmentService.getMaintenanceHistory(equipment.id, tenant.id);
    const analytics = analyzeEquipmentMaintenanceHistory({
      equipmentId: equipment.id,
      purchasePriceCents: equipment.purchasePrice ?? null,
      records: history,
      recurrenceWindowDays: windowDays,
    });

    return ApiHandler.success({ equipmentId: equipment.id, analytics });
  } catch (error) {
    return ApiHandler.error(error);
  }
}
