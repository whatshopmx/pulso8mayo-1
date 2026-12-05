import { NextRequest } from "next/server";
import { z } from "zod";
import { requireTenantAuth } from "@/lib/api/with-auth";
import { hasPermission, type Role } from "@/lib/permissions";
import { assertBranchOfCompany, isBranchScopedRole } from "@/lib/branch-scope";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { SuggestedOrderService } from "@/lib/services/suggested-order-service";

const consolidatedPostSchema = z.object({
  mode: z.enum(["PER_BRANCH", "CEDIS"]).default("PER_BRANCH"),
  cedisBranchId: z.string().uuid().optional(),
  items: z
    .array(
      z.object({
        itemId: z.string().uuid(),
        branchId: z.string().uuid(),
        suggestedQty: z.number().positive(),
      }),
    )
    .min(1),
});

/**
 * GET /api/inventory/suggested-orders/consolidated
 * Resumen consolidado de sugerencias multi-sucursal (solo roles con alcance COMPANY).
 */
export async function GET() {
  try {
    const { user, tenantId } = await requireTenantAuth();
    const role = user.role as Role;

    if (!hasPermission(role, "inventory", "read") || isBranchScopedRole(role)) {
      throw ApiError.forbidden("Solo usuarios corporativos pueden consultar el consolidado multi-sucursal.");
    }

    const result = await SuggestedOrderService.calculateConsolidated(tenantId);
    return ApiHandler.success(result);
  } catch (error) {
    return ApiHandler.error(error);
  }
}

/**
 * POST /api/inventory/suggested-orders/consolidated
 * Genera OCs en lote por sucursal (`PER_BRANCH`) o consolidadas en `CEDIS` + transferencias.
 */
export async function POST(req: NextRequest) {
  try {
    const { user, tenantId } = await requireTenantAuth();
    const role = user.role as Role;

    if (!hasPermission(role, "inventory", "create") || isBranchScopedRole(role)) {
      throw ApiError.forbidden("Solo usuarios corporativos pueden generar compras consolidadas.");
    }

    const body = consolidatedPostSchema.parse(await req.json());

    if (body.mode === "CEDIS") {
      if (!body.cedisBranchId) {
        throw ApiError.badRequest("Selecciona la sucursal CEDIS/Comisariato destino.");
      }
      await assertBranchOfCompany(tenantId, body.cedisBranchId);
    }

    const uniqueBranches = [...new Set(body.items.map((i) => i.branchId))];
    for (const bid of uniqueBranches) {
      await assertBranchOfCompany(tenantId, bid);
    }

    const result = await SuggestedOrderService.generateConsolidatedPurchaseOrders({
      companyId: tenantId,
      mode: body.mode,
      cedisBranchId: body.cedisBranchId,
      items: body.items,
      userId: user.id,
      actorRole: role,
    });

    return ApiHandler.success({
      ordersCount: result.orders.length,
      transfersCount: result.transfers.length,
      ...result,
    });
  } catch (error) {
    return ApiHandler.error(error);
  }
}
