import { db } from "@/lib/db";
import {
  inventoryItems,
  suppliers,
  supplierItems,
  purchaseOrders,
  purchaseOrderItems,
  inventoryTransfers,
  inventoryTransferItems,
  branches,
} from "@/lib/db/schema";
import { eq, and, sql, inArray } from "drizzle-orm";
import { PurchaseOrderService } from "./purchase-order-service";
import { InventoryReportsService } from "./inventory-reports-service";
import { InventoryService } from "./inventory-service";
import { getTenantOperatingConfig } from "./tenant-config-service";

export interface SuggestedItem {
  itemId: string;
  itemName: string;
  sku: string | null;
  unit: string | null;
  purchaseUnit: string | null;
  purchaseUnitFactor: string | null;
  presentation: string | null;
  currentStock: number;
  inTransitQty: number;
  minLevel: number;
  maxLevel: number | null;
  leadTimeDays: number;
  avgDailyConsumption: number;
  safetyStockQty: number;
  reorderPoint: number;
  suggestedQty: number;
  supplierId: string | null;
  supplierName: string | null;
  unitCostCents: number;
}

const r4 = (n: number) => Math.round(n * 10_000) / 10_000;

/**
 * INV-REM-11 + INV-CTL-04: calcula la cantidad neta a pedir descontando stock
 * ya en camino (OCs abiertas APPROVED/SENT/PARTIALLY_RECEIVED + transferencias
 * IN_TRANSIT) para evitar sobrecompra crónica en cadenas multi-sucursal.
 *
 * Sólo sugiere cuando el stock efectivo (`stock + tránsito`) está en o por
 * debajo del punto de reorden; en ese caso pide hasta
 * `max(maxLevel ?? parLevel, reorderPoint)`.
 */
export function computeNetSuggestedQty(params: {
  parLevel?: number;
  reorderPoint?: number;
  currentStock: number;
  inTransitPoQty: number;
  inTransitTransferQty: number;
  maxLevel?: number | null;
}): number {
  const effectiveStock =
    params.currentStock + Math.max(0, params.inTransitPoQty) + Math.max(0, params.inTransitTransferQty);
  const reorderPoint = params.reorderPoint ?? params.parLevel ?? 0;
  if (effectiveStock > reorderPoint) return 0;

  const target = Math.max(params.maxLevel ?? params.parLevel ?? reorderPoint, reorderPoint);
  return r4(Math.max(0, target - effectiveStock));
}

export class SuggestedOrderService {
  /**
   * INV-REM-11: motor unificado sobre `InventoryReportsService.getParLevelReport`
   * (respeta INV-05 por sucursal), descontando OCs abiertas y transferencias
   * entrantes `IN_TRANSIT`, y resolviendo proveedor preferido (rango 1) + precio
   * desde `supplierItems` en batch (sin N+1).
   */
  static async calculate(companyId: string, branchId: string): Promise<SuggestedItem[]> {
    const [parReport, openPoRows, inTransitTransferRows] = await Promise.all([
      InventoryReportsService.getParLevelReport(branchId),
      db
        .select({
          itemId: purchaseOrderItems.itemId,
          pendingQty: sql<string>`coalesce(sum(greatest(0, ${purchaseOrderItems.orderedQuantity} - coalesce(${purchaseOrderItems.receivedQuantity}, 0))), 0)`,
        })
        .from(purchaseOrderItems)
        .innerJoin(purchaseOrders, eq(purchaseOrderItems.poId, purchaseOrders.id))
        .where(
          and(
            eq(purchaseOrders.companyId, companyId),
            eq(purchaseOrders.branchId, branchId),
            inArray(purchaseOrders.status, ["APPROVED", "SENT", "PARTIALLY_RECEIVED"]),
          ),
        )
        .groupBy(purchaseOrderItems.itemId),
      db
        .select({
          itemId: inventoryTransferItems.itemId,
          transitQty: sql<string>`coalesce(sum(coalesce(${inventoryTransferItems.shippedQuantity}, ${inventoryTransferItems.approvedQuantity}, ${inventoryTransferItems.requestedQuantity})), 0)`,
        })
        .from(inventoryTransferItems)
        .innerJoin(inventoryTransfers, eq(inventoryTransferItems.transferId, inventoryTransfers.id))
        .where(
          and(
            eq(inventoryTransfers.toBranchId, branchId),
            eq(inventoryTransfers.status, "IN_TRANSIT"),
          ),
        )
        .groupBy(inventoryTransferItems.itemId),
    ]);

    if (parReport.rows.length === 0) return [];

    const itemIds = parReport.rows.map((r) => r.itemId);
    const [catalogRows, preferredSupplierRows] = await Promise.all([
      db
        .select({
          id: inventoryItems.id,
          unit: inventoryItems.unit,
          purchaseUnit: inventoryItems.purchaseUnit,
          purchaseUnitFactor: inventoryItems.purchaseUnitFactor,
          presentation: inventoryItems.presentation,
          leadTimeDays: inventoryItems.leadTimeDays,
          supplierId: inventoryItems.supplierId,
          supplierName: suppliers.name,
          lastCost: inventoryItems.lastCost,
        })
        .from(inventoryItems)
        .leftJoin(suppliers, eq(inventoryItems.supplierId, suppliers.id))
        .where(and(eq(inventoryItems.companyId, companyId), inArray(inventoryItems.id, itemIds))),
      db
        .select({
          itemId: supplierItems.itemId,
          supplierId: supplierItems.supplierId,
          supplierName: suppliers.name,
          price: supplierItems.price,
          leadTimeDays: supplierItems.leadTimeDays,
        })
        .from(supplierItems)
        .innerJoin(suppliers, eq(supplierItems.supplierId, suppliers.id))
        .where(
          and(
            eq(supplierItems.companyId, companyId),
            inArray(supplierItems.itemId, itemIds),
            eq(supplierItems.preferenceRank, 1),
          ),
        ),
    ]);

    const poMap = new Map(openPoRows.map((r) => [r.itemId, Number(r.pendingQty ?? 0)]));
    const transferMap = new Map(inTransitTransferRows.map((r) => [r.itemId, Number(r.transitQty ?? 0)]));
    const catalogMap = new Map(catalogRows.map((r) => [r.id, r]));
    const preferredMap = new Map(preferredSupplierRows.map((r) => [r.itemId, r]));

    const suggestions: SuggestedItem[] = [];

    for (const row of parReport.rows) {
      const inTransitPoQty = poMap.get(row.itemId) ?? 0;
      const inTransitTransferQty = transferMap.get(row.itemId) ?? 0;
      const suggestedQty = computeNetSuggestedQty({
        parLevel: row.parLevel,
        reorderPoint: row.reorderPoint,
        currentStock: row.currentStock,
        inTransitPoQty,
        inTransitTransferQty,
        maxLevel: row.maxLevel,
      });

      if (suggestedQty <= 0) continue;

      const cat = catalogMap.get(row.itemId);
      const pref = preferredMap.get(row.itemId);

      suggestions.push({
        itemId: row.itemId,
        itemName: row.itemName,
        sku: row.sku ?? null,
        unit: cat?.unit ?? null,
        purchaseUnit: cat?.purchaseUnit ?? null,
        purchaseUnitFactor: cat?.purchaseUnitFactor ?? null,
        presentation: cat?.presentation ?? null,
        currentStock: row.currentStock,
        inTransitQty: r4(inTransitPoQty + inTransitTransferQty),
        minLevel: row.minLevel,
        maxLevel: row.maxLevel,
        leadTimeDays: pref?.leadTimeDays ?? cat?.leadTimeDays ?? 3,
        avgDailyConsumption: r4(row.avgDailyDemand ?? row.avgWeeklyUsage / 7),
        safetyStockQty: r4(row.safetyStockQty ?? 0),
        reorderPoint: row.reorderPoint,
        suggestedQty,
        supplierId: pref?.supplierId ?? cat?.supplierId ?? null,
        supplierName: pref?.supplierName ?? cat?.supplierName ?? null,
        unitCostCents: pref?.price ?? cat?.lastCost ?? 0,
      });
    }

    return suggestions;
  }

  /**
   * Genera órdenes en borrador desde las sugerencias del PAR (C16.2).
   *
   * Es la entrada alternativa del recorrido y no se salta el control: declara
   * el rol del actor y pasa por la misma verificación de solicitud. Si el rol
   * viene vacío es un job sin sesión, y entonces el actor es de sistema: puede
   * dejar el borrador y no puede emitir, que es justo lo que hace esta función.
   */
  static async generatePurchaseOrders(
    companyId: string,
    branchId: string,
    suggestedItems: Array<{ itemId: string; suggestedQty: number }>,
    userId?: string,
    actorRole?: string | null
  ) {
    if (suggestedItems.length === 0) return [];

    const itemIds = suggestedItems.map((i) => i.itemId);
    const [items, preferredRows] = await Promise.all([
      db
        .select()
        .from(inventoryItems)
        .where(and(eq(inventoryItems.companyId, companyId), inArray(inventoryItems.id, itemIds))),
      db
        .select({
          itemId: supplierItems.itemId,
          supplierId: supplierItems.supplierId,
          price: supplierItems.price,
        })
        .from(supplierItems)
        .where(
          and(
            eq(supplierItems.companyId, companyId),
            inArray(supplierItems.itemId, itemIds),
            eq(supplierItems.preferenceRank, 1),
          ),
        ),
    ]);

    const preferredMap = new Map(preferredRows.map((p) => [p.itemId, p]));
    const supplierGroups = new Map<string, Array<{ itemId: string; orderedQuantity: number; unitCost: number }>>();

    for (const suggested of suggestedItems) {
      if (!Number.isFinite(suggested.suggestedQty) || suggested.suggestedQty <= 0) continue;
      const item = items.find((i) => i.id === suggested.itemId);
      if (!item) continue;

      const pref = preferredMap.get(item.id);
      const supplierId = pref?.supplierId ?? item.supplierId;
      if (!supplierId) continue;

      const unitCost = pref?.price ?? item.lastCost ?? 0;
      const existing = supplierGroups.get(supplierId) || [];
      existing.push({
        itemId: item.id,
        // INV-REM-04/11: conserva precisión decimal (numeric(12,4)) sin truncar a entero.
        orderedQuantity: r4(suggested.suggestedQty),
        unitCost,
      });
      supplierGroups.set(supplierId, existing);
    }

    const orders = [];
    for (const [supplierId, poItems] of supplierGroups) {
      const po = await PurchaseOrderService.createPO({
        companyId,
        branchId,
        supplierId,
        requestedBy: userId || "system",
        actorRole: userId ? actorRole ?? null : null,
        items: poItems,
        notes: "Orden generada automáticamente por sistema de sugerencias PAR",
      });
      orders.push(po);
    }

    return orders;
  }

  /**
   * INV-REM-13: vista consolidada multi-sucursal gobernada por
   * `tenantOperatingConfig.purchasingStructure` (`CENTRALIZADA | POR_SUCURSAL | HIBRIDO`).
   */
  static async calculateConsolidated(companyId: string) {
    const [activeBranches, operatingConfig] = await Promise.all([
      db
        .select({ id: branches.id, name: branches.name, branchType: branches.branchType })
        .from(branches)
        .where(and(eq(branches.companyId, companyId), eq(branches.active, true))),
      getTenantOperatingConfig(companyId),
    ]);

    const defaultCedisBranchId =
      activeBranches.find((b) => b.branchType === "CEDIS")?.id ?? null;

    const byBranch = await Promise.all(
      activeBranches.map(async (b) => ({
        branchId: b.id,
        branchName: b.name,
        suggestions: await this.calculate(companyId, b.id),
      })),
    );

    const byItemMap = new Map<
      string,
      {
        itemId: string;
        itemName: string;
        sku: string | null;
        unit: string | null;
        purchaseUnit: string | null;
        purchaseUnitFactor: string | null;
        presentation: string | null;
        totalSuggestedQty: number;
        supplierId: string | null;
        supplierName: string | null;
        unitCostCents: number;
        branches: Array<{ branchId: string; branchName: string; suggestedQty: number }>;
      }
    >();

    for (const branchEntry of byBranch) {
      for (const s of branchEntry.suggestions) {
        let agg = byItemMap.get(s.itemId);
        if (!agg) {
          agg = {
            itemId: s.itemId,
            itemName: s.itemName,
            sku: s.sku,
            unit: s.unit ?? null,
            purchaseUnit: s.purchaseUnit ?? null,
            purchaseUnitFactor: s.purchaseUnitFactor ?? null,
            presentation: s.presentation ?? null,
            totalSuggestedQty: 0,
            supplierId: s.supplierId,
            supplierName: s.supplierName,
            unitCostCents: s.unitCostCents,
            branches: [],
          };
          byItemMap.set(s.itemId, agg);
        }
        agg.totalSuggestedQty = r4(agg.totalSuggestedQty + s.suggestedQty);
        agg.branches.push({
          branchId: branchEntry.branchId,
          branchName: branchEntry.branchName,
          suggestedQty: s.suggestedQty,
        });
      }
    }

    return {
      operatingModel: {
        purchasingStructure: operatingConfig.purchasingStructure,
        consolidatedEnabled: operatingConfig.purchasingStructure !== "POR_SUCURSAL",
        defaultCedisBranchId,
        managerAuthLimitCents: operatingConfig.managerAuthLimitCents,
        doubleApprovalThresholdCents: operatingConfig.doubleApprovalThresholdCents,
        emergencyPurchaseCapCents: operatingConfig.emergencyPurchaseCapCents,
      },
      byBranch,
      consolidatedByItem: [...byItemMap.values()].sort(
        (a, b) => b.totalSuggestedQty * b.unitCostCents - a.totalSuggestedQty * a.unitCostCents,
      ),
    };
  }

  /**
   * INV-REM-13: genera OCs en lote por sucursal (`PER_BRANCH`) o una compra
   * consolidada en una sucursal CEDIS/Comisariato (`CEDIS`) acompañada de
   * borradores de transferencia hacia cada sucursal solicitante.
   */
  static async generateConsolidatedPurchaseOrders(params: {
    companyId: string;
    mode: "PER_BRANCH" | "CEDIS";
    cedisBranchId?: string;
    items: Array<{ itemId: string; branchId: string; suggestedQty: number }>;
    userId: string;
    actorRole?: string | null;
  }) {
    if (params.items.length === 0) return { orders: [], transfers: [] };

    if (params.mode === "PER_BRANCH") {
      const byBranch = new Map<string, Array<{ itemId: string; suggestedQty: number }>>();
      for (const line of params.items) {
        if (line.suggestedQty <= 0) continue;
        const list = byBranch.get(line.branchId) ?? [];
        list.push({ itemId: line.itemId, suggestedQty: line.suggestedQty });
        byBranch.set(line.branchId, list);
      }

      const orders = [];
      for (const [branchId, branchItems] of byBranch) {
        const created = await this.generatePurchaseOrders(
          params.companyId,
          branchId,
          branchItems,
          params.userId,
          params.actorRole,
        );
        orders.push(...created);
      }
      return { orders, transfers: [] };
    }

    if (!params.cedisBranchId) {
      throw new Error("cedisBranchId es requerido para el modo consolidado CEDIS.");
    }

    const totalByItem = new Map<string, number>();
    const transferByDest = new Map<string, Array<{ itemId: string; requestedQuantity: number }>>();

    for (const line of params.items) {
      if (line.suggestedQty <= 0) continue;
      totalByItem.set(line.itemId, r4((totalByItem.get(line.itemId) ?? 0) + line.suggestedQty));
      if (line.branchId !== params.cedisBranchId) {
        const list = transferByDest.get(line.branchId) ?? [];
        list.push({ itemId: line.itemId, requestedQuantity: r4(line.suggestedQty) });
        transferByDest.set(line.branchId, list);
      }
    }

    const consolidatedItems = [...totalByItem.entries()].map(([itemId, suggestedQty]) => ({
      itemId,
      suggestedQty,
    }));

    const orders = await this.generatePurchaseOrders(
      params.companyId,
      params.cedisBranchId,
      consolidatedItems,
      params.userId,
      params.actorRole,
    );

    const transfers = [];
    for (const [toBranchId, tItems] of transferByDest) {
      const trf = await InventoryService.createTransfer({
        companyId: params.companyId,
        fromBranchId: params.cedisBranchId,
        toBranchId,
        requestedBy: params.userId,
        items: tItems,
        notes: "Transferencia generada desde compra consolidada CEDIS",
      });
      transfers.push(trf);
    }

    return { orders, transfers };
  }
}
