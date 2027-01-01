import { NextRequest } from "next/server";
import { eq, and } from "drizzle-orm";
import { withTenantAuth } from "@/lib/api/with-auth";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import {
  hasFunctionalActorPermission,
  hasPermission,
  type Role,
} from "@/lib/permissions";
import { assertBranchOfCompany, resolveBranchScope } from "@/lib/branch-scope";
import { withCompanyContext } from "@/lib/db/tenant-context";
import { branches, inventoryBatches, inventoryItems } from "@/lib/db/schema";
import { buildBatchLabelPayload } from "@/lib/inventory/batch-label";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * INV-CTL-07: GET /api/inventory/batches/[id]/label
 *
 * Devuelve el payload listo para imprimir la etiqueta QR de un lote. El lote
 * se busca siempre dentro de la empresa de la sesión (RLS + filtro explícito):
 * un lote de otra empresa responde 404 sin revelar su existencia. Un lote de la
 * misma empresa fuera del alcance de sucursal del usuario responde 403.
 */
export const GET = withTenantAuth(async (_req: NextRequest, { auth, params }) => {
  const role = auth.user.role as Role;
  const canRead =
    role === "ADMIN" && auth.user.functionalProfile !== undefined
      ? hasFunctionalActorPermission(
          { role, functionalProfile: auth.user.functionalProfile },
          "inventory",
          "read",
        )
      : hasPermission(role, "inventory", "read");
  if (!canRead) {
    throw ApiError.forbidden("No tienes permisos para consultar etiquetas de lotes.");
  }

  const { id } = await (params as unknown as Promise<{ id: string }>);
  const batchId = typeof id === "string" ? id.trim() : "";
  if (!batchId || !UUID_RE.test(batchId)) {
    throw ApiError.notFound("Lote no encontrado.");
  }

  const scope = resolveBranchScope(role, auth.user.branchId);
  if (scope.kind === "NONE") {
    throw ApiError.forbidden("Tu usuario no tiene una sucursal o alcance válido.");
  }

  const row = await withCompanyContext(
    { companyId: auth.tenantId, branchId: null, actorId: auth.user.id },
    async (tx) => {
      const [found] = await tx
        .select({
          batchId: inventoryBatches.id,
          branchId: inventoryBatches.branchId,
          lotNumber: inventoryBatches.lotNumber,
          expirationDate: inventoryBatches.expirationDate,
          receivedAt: inventoryBatches.receivedAt,
          initialQuantity: inventoryBatches.initialQuantity,
          currentQuantity: inventoryBatches.currentQuantity,
          branchName: branches.name,
          itemName: inventoryItems.name,
          sku: inventoryItems.sku,
          unit: inventoryItems.unit,
        })
        .from(inventoryBatches)
        .innerJoin(branches, eq(inventoryBatches.branchId, branches.id))
        .innerJoin(inventoryItems, eq(inventoryBatches.itemId, inventoryItems.id))
        .where(
          and(
            eq(inventoryBatches.id, batchId),
            eq(branches.companyId, auth.tenantId),
            eq(inventoryItems.companyId, auth.tenantId),
          ),
        )
        .limit(1);
      return found ?? null;
    },
  );

  if (!row) {
    // Lote inexistente o de otra empresa: mismo 404, sin filtrar existencia.
    throw ApiError.notFound("Lote no encontrado.");
  }

  // Defensa explícita de pertenencia de la sucursal a la empresa de sesión.
  await assertBranchOfCompany(auth.tenantId, row.branchId);
  if (scope.kind === "BRANCH" && scope.branchId !== row.branchId) {
    throw ApiError.forbidden("No tienes acceso a la sucursal de este lote.");
  }

  const label = buildBatchLabelPayload(
    {
      id: row.batchId,
      lotNumber: row.lotNumber,
      expirationDate: row.expirationDate,
      receivedAt: row.receivedAt,
      initialQuantity: row.initialQuantity,
      currentQuantity: row.currentQuantity,
    },
    { name: row.itemName, sku: row.sku, unit: row.unit },
    { name: row.branchName },
  );

  return ApiHandler.success({ label });
});
