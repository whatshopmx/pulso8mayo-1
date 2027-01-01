import { NextRequest } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { branches } from "@/lib/db/schema";
import { ApiError } from "@/lib/api/error";
import { ApiHandler } from "@/lib/api/response";
import { withTenantAuth } from "@/lib/api/with-auth";
import { enforceBranchScope } from "@/lib/branch-scope";
import { hasPermission } from "@/lib/permissions";
import { InventoryReportsService } from "@/lib/services/inventory-reports-service";
import { upsertBranchParConfig } from "@/lib/services/branch-par-config-service";

const recalculateSchema = z.object({
  branchId: z.string().uuid(),
  itemIds: z.array(z.string().uuid()).optional(),
  apply: z.boolean().optional(),
});

/**
 * INV-CTL-05: recálculo de PAR por días de cobertura.
 *
 * Por defecto es una previsualización sin escrituras. Con `apply: true`
 * actualiza `parLevel` al recomendado vía `upsertBranchParConfig` (auditoría
 * AUD-02), conservando el resto de la configuración de la sucursal.
 */
export const POST = withTenantAuth(async (req: NextRequest, { auth }) => {
  if (!hasPermission(auth.user.role, "inventory", "update")) {
    throw ApiError.forbidden("No tienes permisos para recalcular parámetros PAR.");
  }

  const raw = await req.json().catch(() => null);
  const parsed = recalculateSchema.safeParse(raw);
  if (!parsed.success) {
    throw ApiError.badRequest("Parámetros de recálculo PAR inválidos.", {
      issues: parsed.error.issues,
    });
  }

  const data = parsed.data;
  const effectiveBranchId = enforceBranchScope(
    auth.user.role,
    auth.user.branchId,
    data.branchId,
  );
  if (effectiveBranchId !== data.branchId) {
    throw ApiError.forbidden("Solo puedes recalcular parámetros PAR de tu sucursal.");
  }

  const [branch] = await db
    .select({ id: branches.id })
    .from(branches)
    .where(and(eq(branches.id, effectiveBranchId), eq(branches.companyId, auth.tenantId)))
    .limit(1);
  if (!branch) {
    throw ApiError.notFound("Sucursal no encontrada para la empresa.");
  }

  const report = await InventoryReportsService.getParLevelReport(effectiveBranchId);
  const requestedItemIds = data.itemIds ? new Set(data.itemIds) : null;

  const rows = report.rows
    .filter((row) => (requestedItemIds ? requestedItemIds.has(row.itemId) : true))
    .map((row) => {
      const recommendedParLevel =
        typeof row.recommendedParLevel === "number" ? row.recommendedParLevel : row.parLevel;
      const parDelta =
        typeof row.parDelta === "number"
          ? row.parDelta
          : Math.round((recommendedParLevel - row.parLevel) * 10_000) / 10_000;
      return {
        itemId: row.itemId,
        parLevel: row.parLevel,
        recommendedParLevel,
        parDelta,
        recalcSuggested: Boolean(row.recalcSuggested),
        targetCoverDays: row.targetCoverDays ?? null,
        parBasis: row.parBasis ?? null,
      };
    });

  if (!data.apply) {
    return ApiHandler.success({
      branchId: effectiveBranchId,
      apply: false,
      rows,
      appliedRows: [],
      appliedItemIds: [],
    });
  }

  const toApply = requestedItemIds
    ? rows
    : rows.filter((row) => row.recalcSuggested);

  const appliedRows: Array<{
    itemId: string;
    previousParLevel: number;
    parLevel: number;
    recommendedParLevel: number;
    parDelta: number;
    targetCoverDays: number | null;
    parBasis: string | null;
    recalcSuggested: boolean;
  }> = [];

  for (const row of toApply) {
    const saved = await upsertBranchParConfig({
      companyId: auth.tenantId,
      branchId: effectiveBranchId,
      itemId: row.itemId,
      minLevel: report.rows.find((r) => r.itemId === row.itemId)?.minLevel ?? 0,
      parLevel: row.recommendedParLevel,
      preserveOmitted: true,
      actorId: auth.user.id,
      reason: `Recálculo PAR por cobertura (${row.targetCoverDays ?? "N/A"} días)`,
    });
    const newParLevel =
      typeof saved?.parLevel === "number" ? saved.parLevel : row.recommendedParLevel;
    appliedRows.push({
      itemId: row.itemId,
      previousParLevel: row.parLevel,
      parLevel: newParLevel,
      recommendedParLevel: row.recommendedParLevel,
      parDelta: row.parDelta,
      targetCoverDays: row.targetCoverDays,
      parBasis: row.parBasis,
      recalcSuggested: false,
    });
  }

  return ApiHandler.success({
    branchId: effectiveBranchId,
    apply: true,
    rows,
    appliedRows,
    appliedItemIds: appliedRows.map((row) => row.itemId),
  });
});
