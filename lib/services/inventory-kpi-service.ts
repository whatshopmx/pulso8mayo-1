/**
 * INV-CTL-08 — Servicio de KPIs de control de inventario.
 *
 * Compone compras del período (recepciones), merma real, COGS por recetas e
 * inventario promedio de las valorizaciones diarias. Cada faltante de datos
 * queda explícito en `missingData` en lugar de devolver un cero engañoso.
 */
import { and, eq, gte, lte, sql } from "drizzle-orm";
import { withCompanyContext } from "@/lib/db/tenant-context";
import {
  inventoryDailyValuations,
  receivingReportItems,
  receivingReports,
} from "@/lib/db/schema";
import {
  averageValuationCents,
  daysOnHand,
  inventoryTurnover,
  periodDaysFromIsoDates,
  wasteToPurchasesBps,
} from "@/lib/inventory/inventory-kpis";
import { InventoryReportsService } from "./inventory-reports-service";

export type ControlKpiMissingData = "NO_VALUATION_HISTORY" | "NO_COGS" | "NO_PURCHASES";

export interface ControlKpisInput {
  companyId: string;
  branchId: string;
  /** Fecha ISO `YYYY-MM-DD` inclusiva. */
  startDate: string;
  /** Fecha ISO `YYYY-MM-DD` inclusiva. */
  endDate: string;
}

export interface ControlKpisReport {
  companyId: string;
  branchId: string;
  period: { start: string; end: string; days: number };
  purchasesCents: number;
  trueWasteLossCents: number;
  cogsCents: number;
  averageInventoryValueCents: number | null;
  valuationDays: number;
  wasteToPurchasesBps: number | null;
  inventoryTurnover: number | null;
  daysOnHand: number | null;
  missingData: ControlKpiMissingData[];
}

export class InventoryKpiService {
  static async getControlKpis(input: ControlKpisInput): Promise<ControlKpisReport> {
    const { companyId, branchId, startDate, endDate } = input;
    const periodDays = periodDaysFromIsoDates(startDate, endDate);
    const start = new Date(`${startDate}T00:00:00.000Z`);
    const end = new Date(`${endDate}T23:59:59.999Z`);

    const [ledger, waste, cogs] = await Promise.all([
      withCompanyContext({ companyId, branchId }, async (tx) => {
        const [purchasesRow] = await tx
          .select({
            purchasesCents: sql<string>`coalesce(sum(${receivingReportItems.lineTotal}), 0)::bigint`,
          })
          .from(receivingReportItems)
          .innerJoin(
            receivingReports,
            eq(receivingReportItems.receivingReportId, receivingReports.id),
          )
          .where(
            and(
              eq(receivingReports.companyId, companyId),
              eq(receivingReports.branchId, branchId),
              gte(receivingReports.receivedAt, start),
              lte(receivingReports.receivedAt, end),
            ),
          );

        const [valuationRow] = await tx
          .select({
            days: sql<number>`cast(count(*) as integer)`,
            totalValueCents: sql<string>`coalesce(sum(${inventoryDailyValuations.valueCents}), 0)::bigint`,
          })
          .from(inventoryDailyValuations)
          .where(
            and(
              eq(inventoryDailyValuations.companyId, companyId),
              eq(inventoryDailyValuations.branchId, branchId),
              gte(inventoryDailyValuations.valuationDate, startDate),
              lte(inventoryDailyValuations.valuationDate, endDate),
            ),
          );

        return {
          purchasesCents: Number(purchasesRow?.purchasesCents ?? 0),
          valuationDays: Number(valuationRow?.days ?? 0),
          totalValuationCents: Number(valuationRow?.totalValueCents ?? 0),
        };
      }),
      InventoryReportsService.getWasteReport(companyId, start, end, branchId),
      InventoryReportsService.getCogsReport(companyId, branchId, start, end),
    ]);

    const purchasesCents = Number.isFinite(ledger.purchasesCents) ? ledger.purchasesCents : 0;
    const valuationDays = Number.isFinite(ledger.valuationDays) ? ledger.valuationDays : 0;
    const averageInventoryValueCents = averageValuationCents(
      ledger.totalValuationCents,
      valuationDays,
    );
    const trueWasteLossCents = Number(waste?.trueWasteLossCents ?? 0);
    const cogsCents = Number(cogs?.cogsCents ?? 0);

    const hasValuation = averageInventoryValueCents !== null && averageInventoryValueCents > 0;
    const missingData: ControlKpiMissingData[] = [];
    if (!hasValuation) missingData.push("NO_VALUATION_HISTORY");
    if (!(cogsCents > 0)) missingData.push("NO_COGS");
    if (!(purchasesCents > 0)) missingData.push("NO_PURCHASES");

    return {
      companyId,
      branchId,
      period: { start: startDate, end: endDate, days: periodDays },
      purchasesCents,
      trueWasteLossCents,
      cogsCents,
      averageInventoryValueCents: hasValuation ? averageInventoryValueCents : null,
      valuationDays,
      wasteToPurchasesBps: wasteToPurchasesBps(trueWasteLossCents, purchasesCents),
      inventoryTurnover: hasValuation
        ? inventoryTurnover(cogsCents, averageInventoryValueCents as number)
        : null,
      daysOnHand: hasValuation
        ? daysOnHand(averageInventoryValueCents as number, cogsCents, periodDays)
        : null,
      missingData,
    };
  }
}
