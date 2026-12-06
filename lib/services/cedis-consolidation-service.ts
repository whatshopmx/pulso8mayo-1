/**
 * QSR-INV-09 (Task 16) — Consolidación de requisiciones de tiendas hacia el
 * Plan de Producción diario del CEDIS (`production_plans`) + generación de
 * borradores de transferencia FEFO hacia cada sucursal solicitante.
 */
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  branches,
  productionPlanItems,
  productionPlans,
  recipes,
  requisitionItems,
  requisitions,
} from "@/lib/db/schema";
import { ApiError } from "@/lib/api/error";
import { InventoryService } from "./inventory-service";

const r4 = (n: number) => Math.round(n * 10_000) / 10_000;

export interface RequisitionDemandLine {
  requisitionId: string;
  branchId: string;
  itemId: string;
  requestedQuantity: number;
}

export interface RecipeByOutputItem {
  recipeId: string;
  outputItemId: string;
  unit: string;
}

export interface CedisConsolidationPlan {
  /** Líneas que el CEDIS debe producir (insumos con receta de salida declarada). */
  productionLines: Array<{
    recipeId: string;
    outputItemId: string;
    plannedQuantity: number;
    unitOfMeasure: string;
    byBranch: Array<{ branchId: string; quantity: number }>;
  }>;
  /** Transferencias agrupadas por sucursal destino (incluye producidos y stock de abasto). */
  transfersByBranch: Array<{
    toBranchId: string;
    items: Array<{ itemId: string; requestedQuantity: number }>;
  }>;
  totalRequisitionsCount: number;
}

/**
 * Lógica pura (sin DB) que consolida requisiciones de 3–15 tiendas en:
 * 1) Demanda agregada de producción para el CEDIS (solo ítems ligados a receta `outputItemId`).
 * 2) Hojas de surtido/transferencia por sucursal destino.
 */
export function buildCedisConsolidationPlan(
  lines: RequisitionDemandLine[],
  recipesByOutput: RecipeByOutputItem[],
  cedisBranchId: string,
): CedisConsolidationPlan {
  const recipeByItem = new Map(recipesByOutput.map((r) => [r.outputItemId, r]));
  const reqIds = new Set<string>();

  const prodMap = new Map<
    string,
    {
      recipeId: string;
      outputItemId: string;
      unitOfMeasure: string;
      totalQty: number;
      byBranch: Map<string, number>;
    }
  >();

  const transferMap = new Map<string, Map<string, number>>();

  for (const line of lines) {
    if (line.branchId === cedisBranchId) continue;
    if (!Number.isFinite(line.requestedQuantity) || line.requestedQuantity <= 0) continue;

    reqIds.add(line.requisitionId);

    // Acumular transferencia hacia sucursal destino
    let destItems = transferMap.get(line.branchId);
    if (!destItems) {
      destItems = new Map();
      transferMap.set(line.branchId, destItems);
    }
    destItems.set(line.itemId, r4((destItems.get(line.itemId) ?? 0) + line.requestedQuantity));

    // Si el artículo es producido por el comisariato (receta con outputItemId), sumarlo a producción
    const rec = recipeByItem.get(line.itemId);
    if (rec) {
      let agg = prodMap.get(rec.recipeId);
      if (!agg) {
        agg = {
          recipeId: rec.recipeId,
          outputItemId: rec.outputItemId,
          unitOfMeasure: rec.unit || "UNIT",
          totalQty: 0,
          byBranch: new Map(),
        };
        prodMap.set(rec.recipeId, agg);
      }
      agg.totalQty = r4(agg.totalQty + line.requestedQuantity);
      agg.byBranch.set(
        line.branchId,
        r4((agg.byBranch.get(line.branchId) ?? 0) + line.requestedQuantity),
      );
    }
  }

  return {
    productionLines: [...prodMap.values()].map((p) => ({
      recipeId: p.recipeId,
      outputItemId: p.outputItemId,
      plannedQuantity: p.totalQty,
      unitOfMeasure: p.unitOfMeasure,
      byBranch: [...p.byBranch.entries()].map(([branchId, quantity]) => ({ branchId, quantity })),
    })),
    transfersByBranch: [...transferMap.entries()].map(([toBranchId, itemsMap]) => ({
      toBranchId,
      items: [...itemsMap.entries()].map(([itemId, requestedQuantity]) => ({
        itemId,
        requestedQuantity,
      })),
    })),
    totalRequisitionsCount: reqIds.size,
  };
}

export async function consolidateRequisitionsForCedis(params: {
  companyId: string;
  cedisBranchId: string;
  targetDate: Date;
  shift?: string;
  requisitionIds?: string[];
  actorId: string;
}) {
  const [cedisBranch] = await db
    .select({
      id: branches.id,
      companyId: branches.companyId,
      name: branches.name,
      branchType: branches.branchType,
    })
    .from(branches)
    .where(and(eq(branches.id, params.cedisBranchId), eq(branches.companyId, params.companyId)))
    .limit(1);

  if (!cedisBranch) {
    throw ApiError.notFound("La sucursal CEDIS no existe para esta empresa.");
  }
  if (cedisBranch.branchType !== "CEDIS") {
    throw ApiError.badRequest(
      `La sucursal "${cedisBranch.name}" no está configurada con branchType = CEDIS.`,
    );
  }

  const reqConditions = [
    eq(requisitions.companyId, params.companyId),
    inArray(requisitions.status, ["DRAFT", "PENDING_APPROVAL", "APPROVED"]),
  ];
  if (params.requisitionIds && params.requisitionIds.length > 0) {
    reqConditions.push(inArray(requisitions.id, params.requisitionIds));
  }

  const [openReqRows, outputRecipes] = await Promise.all([
    db
      .select({
        requisitionId: requisitions.id,
        branchId: requisitions.branchId,
        itemId: requisitionItems.itemId,
        requestedQuantity: requisitionItems.requestedQuantity,
      })
      .from(requisitions)
      .innerJoin(requisitionItems, eq(requisitionItems.requisitionId, requisitions.id))
      .where(and(...reqConditions)),
    db
      .select({
        recipeId: recipes.id,
        outputItemId: recipes.outputItemId,
        unit: recipes.unit,
      })
      .from(recipes)
      .where(and(eq(recipes.companyId, params.companyId), isNotNull(recipes.outputItemId))),
  ]);

  const plan = buildCedisConsolidationPlan(
    openReqRows.map((r) => ({
      requisitionId: r.requisitionId,
      branchId: r.branchId,
      itemId: r.itemId,
      requestedQuantity: Number(r.requestedQuantity),
    })),
    outputRecipes
      .filter((r): r is typeof r & { outputItemId: string } => Boolean(r.outputItemId))
      .map((r) => ({
        recipeId: r.recipeId,
        outputItemId: r.outputItemId,
        unit: r.unit,
      })),
    params.cedisBranchId,
  );

  if (plan.transfersByBranch.length === 0) {
    return {
      productionPlanId: null,
      productionLinesCount: 0,
      transfers: [],
      totalRequisitionsCount: 0,
    };
  }

  let productionPlanId: string | null = null;
  if (plan.productionLines.length > 0) {
    const createdPlan = await db.transaction(async (tx) => {
      const [header] = await tx
        .insert(productionPlans)
        .values({
          companyId: params.companyId,
          branchId: params.cedisBranchId,
          targetDate: params.targetDate,
          shift: params.shift ?? "MATUTINO",
          status: "PUBLISHED",
          createdBy: params.actorId,
        })
        .returning();

      await tx.insert(productionPlanItems).values(
        plan.productionLines.map((line) => ({
          planId: header.id,
          recipeId: line.recipeId,
          plannedQuantity: line.plannedQuantity.toFixed(4),
          unitOfMeasure: line.unitOfMeasure,
          status: "PENDING" as const,
          notes: `Consolidado de ${line.byBranch.length} sucursal(es)`,
        })),
      );

      return header;
    });
    productionPlanId = createdPlan.id;
  }

  const createdTransfers = [];
  for (const dest of plan.transfersByBranch) {
    const trf = await InventoryService.createTransfer({
      companyId: params.companyId,
      fromBranchId: params.cedisBranchId,
      toBranchId: dest.toBranchId,
      requestedBy: params.actorId,
      items: dest.items,
      notes: `Surtido CEDIS consolidado (${params.targetDate.toISOString().slice(0, 10)})`,
    });
    createdTransfers.push(trf.transfer);
  }

  return {
    productionPlanId,
    productionLinesCount: plan.productionLines.length,
    transfers: createdTransfers,
    totalRequisitionsCount: plan.totalRequisitionsCount,
  };
}
