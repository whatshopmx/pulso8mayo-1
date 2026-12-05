import { inngest } from "@/lib/inngest/client";
import { db } from "@/lib/db";
import {
  inventoryItems,
  inventoryBatches,
  branches,
  companies,
  branchInventoryParConfigs,
} from "@/lib/db/schema";
import { eq, and, sql } from "drizzle-orm";
import { StockAlertService } from "@/lib/services/stock-alert-service";
// Task 2 plan loteprod-gaps: alertas escalonadas de caducidad 48h/24h/vencido.
import { ExpirationAlertService } from "@/lib/services/expiration-alert-service";

export interface EvaluatedStockAlert {
  itemId: string;
  itemName: string;
  currentStock: number;
  minLevel: number;
  branchId: string;
  branchName: string;
  severity: "CRITICA" | "ALTA" | "MEDIA" | "BAJA";
  type: "OUT_OF_STOCK" | "LOW_STOCK";
}

/**
 * INV-REM-10: función pura que evalúa faltantes a partir del catálogo activo
 * (incluyendo ítems con stock 0 sin lotes), respetando overrides de
 * `branch_inventory_par_configs` (INV-05) y coaccionando cantidades `numeric`
 * a `Number()` para que `currentStock === 0` dispare `OUT_OF_STOCK` / `CRITICA`.
 */
export function evaluateBranchStockAlerts(params: {
  branchId: string;
  branchName: string;
  items: Array<{ id: string; name: string; minLevel: number | null }>;
  stockByItemId: Map<string, number>;
  branchParMinByItemId: Map<string, number>;
}): EvaluatedStockAlert[] {
  const alerts: EvaluatedStockAlert[] = [];

  for (const item of params.items) {
    const minLevel = params.branchParMinByItemId.has(item.id)
      ? params.branchParMinByItemId.get(item.id)!
      : (item.minLevel ?? 0);

    if (minLevel <= 0) continue;

    const currentStock = Number(params.stockByItemId.get(item.id) ?? 0);
    if (currentStock < minLevel) {
      const isOut = currentStock <= 0;
      const severity: EvaluatedStockAlert["severity"] = isOut
        ? "CRITICA"
        : currentStock < minLevel / 2
          ? "ALTA"
          : currentStock < minLevel * 0.75
            ? "MEDIA"
            : "BAJA";

      alerts.push({
        itemId: item.id,
        itemName: item.name,
        currentStock,
        minLevel,
        branchId: params.branchId,
        branchName: params.branchName,
        severity,
        type: isOut ? "OUT_OF_STOCK" : "LOW_STOCK",
      });
    }
  }

  return alerts;
}

export const cronStockCheck = inngest.createFunction(
  {
    id: "cron-stock-check",
    triggers: [{ cron: "0 */6 * * *" }],
    retries: 2,
  },
  async ({ step }) => {
    const stockResult = await step.run("check-stock-levels", async () => {
      // INV-REM-10: solo empresas ACTIVE y sucursales activas (unifica cron-inventory-checks).
      const activeCompanies = await db
        .select({ id: companies.id })
        .from(companies)
        .where(eq(companies.billingStatus, "ACTIVE"));

      let branchesChecked = 0;
      let alertsCount = 0;
      let notificationsSent = 0;
      let notificationsFailed = 0;

      for (const company of activeCompanies) {
        const [companyBranches, activeItems] = await Promise.all([
          db
            .select({ id: branches.id, name: branches.name })
            .from(branches)
            .where(and(eq(branches.companyId, company.id), eq(branches.active, true))),
          db
            .select({
              id: inventoryItems.id,
              name: inventoryItems.name,
              minLevel: inventoryItems.minLevel,
            })
            .from(inventoryItems)
            .where(and(eq(inventoryItems.companyId, company.id), eq(inventoryItems.active, true))),
        ]);

        if (activeItems.length === 0) continue;

        const companyAlerts: EvaluatedStockAlert[] = [];

        for (const branch of companyBranches) {
          branchesChecked++;

          const [stockLevels, parConfigs] = await Promise.all([
            db
              .select({
                itemId: inventoryBatches.itemId,
                totalStock: sql<string>`coalesce(sum(${inventoryBatches.currentQuantity}), 0)`,
              })
              .from(inventoryBatches)
              .where(
                and(
                  eq(inventoryBatches.branchId, branch.id),
                  eq(inventoryBatches.status, "AVAILABLE"),
                ),
              )
              .groupBy(inventoryBatches.itemId),
            db
              .select({
                itemId: branchInventoryParConfigs.itemId,
                minLevel: branchInventoryParConfigs.minLevel,
              })
              .from(branchInventoryParConfigs)
              .where(
                and(
                  eq(branchInventoryParConfigs.companyId, company.id),
                  eq(branchInventoryParConfigs.branchId, branch.id),
                ),
              ),
          ]);

          const stockByItemId = new Map(
            stockLevels.map((s) => [s.itemId, Number(s.totalStock ?? 0)]),
          );
          const branchParMinByItemId = new Map(
            parConfigs.map((c) => [c.itemId, Number(c.minLevel ?? 0)]),
          );

          companyAlerts.push(
            ...evaluateBranchStockAlerts({
              branchId: branch.id,
              branchName: branch.name,
              items: activeItems,
              stockByItemId,
              branchParMinByItemId,
            }),
          );
        }

        if (companyAlerts.length > 0) {
          alertsCount += companyAlerts.length;
          const result = await StockAlertService.sendAlerts(companyAlerts, company.id);
          notificationsSent += result.sent;
          notificationsFailed += result.failed;
        }
      }

      return {
        success: true,
        branchesChecked,
        alertsCount,
        notificationsSent,
        notificationsFailed,
      };
    });

    // Task 2 plan loteprod-gaps (§5.4): clasifica lotes por ventana de
    // caducidad (≤48h / ≤24h / vencido), marca vencidos como EXPIRED (bloqueo
    // FEFO) y notifica una sola vez por (lote, ventana).
    const expiration = await step.run("process-expiration-cutoffs", async () => {
      return await ExpirationAlertService.processExpirationCutoffs();
    });

    return { ...stockResult, expiration };
  }
);
