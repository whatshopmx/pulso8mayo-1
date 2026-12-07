/**
 * FIN-03.b — Reporte P&L por centro de costo por sucursal.
 *
 * Garantías:
 * 1. Conserva íntegros cobertura, procedencia, base de ventas, comisiones y
 *    caja chica del `BranchPnL` canónico.
 * 2. Desglosa egresos operativos y caja chica por centro de costo explícito +
 *    categoría `UNASSIGNED` ("Sin imputar").
 * 3. Cuadre exacto con sucursal: `SUM(centros) + sinImputar === totalSucursal`
 *    (`reconcilesWithBranch: true, discrepancyCents: 0`).
 * 4. NUNCA prorratea ingresos, food cost, nómina ni comisiones sin una regla
 *    explícitamente declarada (`prorationApplied: false, prorationRule: null`).
 */
import { and, eq, gte, inArray, lte, ne, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  costCenters,
  invoices,
  operatingExpenses,
  pettyCashFunds,
  pettyCashTransactions,
  serviceOrders,
} from "@/lib/db/schema";
import { getPnLByBranch, resolvePnlPeriod, type BranchPnL } from "./pnl-service";
import {
  UNASSIGNED_COST_CENTER_CODE,
  UNASSIGNED_COST_CENTER_NAME,
} from "./cost-center-imputation-rules";

export interface CostCenterPnLBucket {
  costCenterId: string | null;
  code: string;
  name: string;
  isUnassigned: boolean;
  operatingExpensesCents: number;
  serviceOrdersCents: number;
  pettyCashCents: number;
  totalAttributedCents: number;
  expenseCount: number;
  serviceOrdersCount: number;
  pettyCashCount: number;
}

export interface BranchPnLByCostCenter {
  branchId: string;
  branchName: string;
  branchPnl: BranchPnL;
  prorationApplied: false;
  prorationRule: null;
  costCenters: CostCenterPnLBucket[];
  unassigned: CostCenterPnLBucket;
  attributedOperatingExpensesCents: number;
  attributedServiceOrdersCents: number;
  attributedPettyCashCents: number;
  reconcilesWithBranch: boolean;
  discrepancyCents: number;
}

export interface ExpenseCostCenterRow {
  branchId: string;
  costCenterId: string | null;
  amountCents: number;
}

export function buildBranchPnLByCostCenter(params: {
  branchPnl: BranchPnL;
  expenses: ExpenseCostCenterRow[];
  serviceOrders?: ExpenseCostCenterRow[];
  pettyCash: ExpenseCostCenterRow[];
  costCentersById: Map<string, { id: string; code: string; name: string }>;
}): BranchPnLByCostCenter {
  const { branchPnl, expenses, serviceOrders: soRows = [], pettyCash, costCentersById } = params;

  const buckets = new Map<string, CostCenterPnLBucket>();
  const unassigned: CostCenterPnLBucket = {
    costCenterId: null,
    code: UNASSIGNED_COST_CENTER_CODE,
    name: UNASSIGNED_COST_CENTER_NAME,
    isUnassigned: true,
    operatingExpensesCents: 0,
    serviceOrdersCents: 0,
    pettyCashCents: 0,
    totalAttributedCents: 0,
    expenseCount: 0,
    serviceOrdersCount: 0,
    pettyCashCount: 0,
  };

  const getBucket = (ccId: string | null): CostCenterPnLBucket => {
    if (!ccId) return unassigned;
    const meta = costCentersById.get(ccId);
    if (!meta) return unassigned;
    let b = buckets.get(ccId);
    if (!b) {
      b = {
        costCenterId: meta.id,
        code: meta.code,
        name: meta.name,
        isUnassigned: false,
        operatingExpensesCents: 0,
        serviceOrdersCents: 0,
        pettyCashCents: 0,
        totalAttributedCents: 0,
        expenseCount: 0,
        serviceOrdersCount: 0,
        pettyCashCount: 0,
      };
      buckets.set(ccId, b);
    }
    return b;
  };

  for (const exp of expenses) {
    const bucket = getBucket(exp.costCenterId);
    const amt = Math.round(exp.amountCents);
    bucket.operatingExpensesCents += amt;
    bucket.totalAttributedCents += amt;
    bucket.expenseCount++;
  }

  for (const so of soRows) {
    const bucket = getBucket(so.costCenterId);
    const amt = Math.round(so.amountCents);
    bucket.serviceOrdersCents += amt;
    bucket.totalAttributedCents += amt;
    bucket.serviceOrdersCount++;
  }

  for (const pc of pettyCash) {
    const bucket = getBucket(pc.costCenterId);
    const amt = Math.round(pc.amountCents);
    bucket.pettyCashCents += amt;
    bucket.totalAttributedCents += amt;
    bucket.pettyCashCount++;
  }

  const assignedList = [...buckets.values()].sort((a, b) => a.code.localeCompare(b.code));
  const sumOpex =
    assignedList.reduce((s, b) => s + b.operatingExpensesCents, 0) +
    unassigned.operatingExpensesCents;
  const sumServiceOrders =
    assignedList.reduce((s, b) => s + b.serviceOrdersCents, 0) +
    unassigned.serviceOrdersCents;
  const sumPetty =
    assignedList.reduce((s, b) => s + b.pettyCashCents, 0) + unassigned.pettyCashCents;

  // Cuando `branchPnl.pettyCash` viene explícito (calculado por getPnLByBranch),
  // el total de egresos de la sucursal es OpEx + OS + Caja chica. En fixtures
  // antiguos donde `pettyCash` no venía aparte y se incluía dentro de
  // `operatingExpenses`, `branchPnl.pettyCash?.cents ?? 0` es 0 y el cuadre
  // se mantiene intacto.
  const branchTotal =
    branchPnl.operatingExpenses.cents +
    (branchPnl.serviceOrders?.cents ?? 0) +
    (branchPnl.pettyCash?.cents ?? 0);
  const discrepancyCents = sumOpex + sumServiceOrders + sumPetty - branchTotal;

  return {
    branchId: branchPnl.branchId,
    branchName: branchPnl.branchName,
    branchPnl,
    prorationApplied: false,
    prorationRule: null,
    costCenters: assignedList,
    unassigned,
    attributedOperatingExpensesCents: sumOpex,
    attributedServiceOrdersCents: sumServiceOrders,
    attributedPettyCashCents: sumPetty,
    reconcilesWithBranch: discrepancyCents === 0,
    discrepancyCents,
  };
}

export async function getPnLByCostCenter(params: {
  companyId: string;
  branchId?: string;
  startDate?: string;
  endDate?: string;
}) {
  const period = resolvePnlPeriod(params.startDate, params.endDate);
  const allBranches = await getPnLByBranch(params.companyId, period.startDate, period.endDate);
  const targetBranches = params.branchId
    ? allBranches.filter((b) => b.branchId === params.branchId)
    : allBranches;

  if (targetBranches.length === 0) {
    return { period, branches: [] as BranchPnLByCostCenter[] };
  }

  const branchIds = targetBranches.map((b) => b.branchId);
  const periodStartDate = new Date(`${period.startDate}T00:00:00.000Z`);
  const periodEndDate = new Date(`${period.endDate}T23:59:59.999Z`);

  const [ccRows, expRows, soRows, pcRows] = await Promise.all([
    db
      .select({
        id: costCenters.id,
        code: costCenters.code,
        name: costCenters.name,
      })
      .from(costCenters)
      .where(eq(costCenters.companyId, params.companyId)),
    db
      .select({
        branchId: operatingExpenses.branchId,
        costCenterId: operatingExpenses.costCenterId,
        amountCents: operatingExpenses.amount,
      })
      .from(operatingExpenses)
      .where(
        and(
          eq(operatingExpenses.companyId, params.companyId),
          inArray(operatingExpenses.branchId, branchIds),
          ne(operatingExpenses.status, "REJECTED"),
          sql`COALESCE(${operatingExpenses.businessDate}, ${operatingExpenses.paidAt}::date, ${operatingExpenses.dueDate}, ${operatingExpenses.createdAt}::date) BETWEEN ${period.startDate}::date AND ${period.endDate}::date`,
        ),
      ),
    db
      .select({
        branchId: serviceOrders.branchId,
        costCenterId: serviceOrders.costCenterId,
        amountCents: sql<number>`COALESCE(NULLIF(${invoices.subtotal}, 0), ${invoices.total})`,
      })
      .from(invoices)
      .innerJoin(serviceOrders, eq(invoices.serviceOrderId, serviceOrders.id))
      .where(
        and(
          eq(invoices.companyId, params.companyId),
          eq(invoices.destination, "SERVICE_ORDER"),
          sql`COALESCE(${invoices.satStatus}, '') <> 'CANCELADO'`,
          eq(serviceOrders.companyId, params.companyId),
          inArray(serviceOrders.branchId, branchIds),
          sql`${serviceOrders.status} NOT IN ('REJECTED', 'CANCELLED')`,
          sql`NOT EXISTS (SELECT 1 FROM ${operatingExpenses} e WHERE e.company_id = ${invoices.companyId} AND e.invoice_id = ${invoices.id})`,
          sql`COALESCE(${serviceOrders.conformitySignedAt}::date, substring(${invoices.fecha} from 1 for 10)::date) BETWEEN ${period.startDate}::date AND ${period.endDate}::date`,
        ),
      ),
    db
      .select({
        branchId: pettyCashFunds.branchId,
        costCenterId: pettyCashTransactions.costCenterId,
        amountCents: pettyCashTransactions.amount,
      })
      .from(pettyCashTransactions)
      .innerJoin(pettyCashFunds, eq(pettyCashTransactions.fundId, pettyCashFunds.id))
      .where(
        and(
          eq(pettyCashFunds.companyId, params.companyId),
          inArray(pettyCashFunds.branchId, branchIds),
          eq(pettyCashTransactions.type, "OUT"),
          gte(pettyCashTransactions.createdAt, periodStartDate),
          lte(pettyCashTransactions.createdAt, periodEndDate),
        ),
      ),
  ]);

  const ccMap = new Map(ccRows.map((c) => [c.id, c]));

  const branchesResult = targetBranches.map((branchPnl) =>
    buildBranchPnLByCostCenter({
      branchPnl,
      expenses: expRows
        .filter((e) => e.branchId === branchPnl.branchId)
        .map((e) => ({
          branchId: e.branchId,
          costCenterId: e.costCenterId ?? null,
          amountCents: Number(e.amountCents ?? 0),
        })),
      serviceOrders: soRows
        .filter((s) => s.branchId === branchPnl.branchId)
        .map((s) => ({
          branchId: s.branchId,
          costCenterId: s.costCenterId ?? null,
          amountCents: Number(s.amountCents ?? 0),
        })),
      pettyCash: pcRows
        .filter((p) => p.branchId === branchPnl.branchId)
        .map((p) => ({
          branchId: p.branchId,
          costCenterId: p.costCenterId ?? null,
          amountCents: Number(p.amountCents ?? 0),
        })),
      costCentersById: ccMap,
    }),
  );

  return { period, branches: branchesResult };
}
