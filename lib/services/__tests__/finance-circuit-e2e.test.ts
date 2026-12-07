import { describe, expect, it } from "vitest";
import {
  computeRemainingPoCommitmentCents,
  computeRemainingServiceOrderCommitmentCents,
  reconcilePayrollProjectionWithObligations,
} from "@/lib/services/cash-flow-horeca-rules";
import { resolveServiceOrderCfdiDueDate } from "@/lib/services/service-order-cfdi-service";
import { buildBranchPnLByCostCenter } from "@/lib/services/pnl-cost-center-service";
import { netPnLView } from "@/lib/services/pnl-net-view";
import {
  buildServiceOrderPaymentLines,
  buildServiceOrderRecognitionLines,
} from "@/lib/services/accounting/service-order-adapter";
import { mapPaymentRunItemTypeToObligationType } from "@/lib/services/payment-request-service";
import { computeCashFlowHeroMetrics } from "@/lib/services/cash-flow-balance-rules";
import { addCalendarDays } from "@/lib/workflows/today";
import type { BranchPnL } from "@/lib/services/pnl-types";

describe("Finance Circuit End-to-End Consistency (OC, OS, Gastos, Nómina, Banco, P&L, Contabilidad)", () => {
  it("verifies full cross-module accounting & operational invariants without double counting", () => {
    // 1. OC & OS commitment dedupe (never double-count invoiced portion)
    expect(computeRemainingPoCommitmentCents(1_000_000, 400_000)).toBe(600_000);
    expect(computeRemainingServiceOrderCommitmentCents(232_000, 232_000)).toBe(0);

    // 2. Service Order CFDI credit-term dueDate
    const soDueDate = resolveServiceOrderCfdiDueDate({
      invoiceDateIso: "2026-11-01T12:00:00",
      supplierPaymentTermsDays: 15,
    });
    expect(soDueDate).toBe("2026-11-16");

    // 3. Service Order double-entry accounting (recognition + payment)
    const recLines = buildServiceOrderRecognitionLines({
      subtotalCents: 200_000,
      taxCents: 32_000,
      totalCents: 232_000,
      expenseAccountId: "DEMO-5030-MANT",
      payableAccountId: "DEMO-2101",
      taxAccountId: "DEMO-1190",
      costCenterId: "cc-mant",
      memo: "OS-001",
    });
    expect(recLines.reduce((s, l) => s + l.debitCents, 0)).toBe(
      recLines.reduce((s, l) => s + l.creditCents, 0),
    );

    const payLines = buildServiceOrderPaymentLines({
      amountCents: 232_000,
      payableAccountId: "DEMO-2101",
      paymentSourceAccountId: "DEMO-1102",
      memo: "Pago OS-001",
    });
    expect(payLines[0].debitCents).toBe(payLines[1].creditCents);

    // 4. Operational P&L + Cost Center reconciliation including Service Orders & Petty Cash
    const branchPnl = {
      branchId: "b-condesa",
      branchName: "Condesa",
      sales: { cents: 2_000_000, percentOfSales: 100, source: "MEASURED", coveragePercent: 100, note: "" },
      foodCost: { cents: 500_000, percentOfSales: 25, source: "MEASURED", coveragePercent: 100, note: "" },
      waste: { cents: 20_000, percentOfSales: 1, source: "MEASURED", coveragePercent: 100, note: "" },
      labor: { cents: 400_000, percentOfSales: 20, source: "MEASURED", coveragePercent: 100, note: "" },
      operatingExpenses: { cents: 300_000, percentOfSales: 15, source: "MEASURED", coveragePercent: 100, note: "" },
      serviceOrders: { cents: 200_000, percentOfSales: 10, source: "MEASURED", coveragePercent: 100, note: "" },
      pettyCash: { cents: 30_000, percentOfSales: 1.5, source: "MEASURED", coveragePercent: 100, note: "" },
      commissions: { cents: 50_000, percentOfSales: 2.5, source: "MEASURED", coveragePercent: 100, note: "" },
      operatingProfit: { cents: 500_000, percentOfSales: 25, source: "MEASURED", coveragePercent: 100, note: "" },
      weakestLine: "MEASURED",
      salesBase: {
        kind: "NET_MEASURED",
        baseCents: 2_000_000,
        grossCents: 2_320_000,
        taxCents: 320_000,
        cutsWithTax: 30,
        cutsCount: 30,
        note: "",
      },
    } satisfies BranchPnL;

    const ccReport = buildBranchPnLByCostCenter({
      branchPnl: netPnLView(branchPnl),
      expenses: [{ branchId: "b-condesa", costCenterId: "cc-renta", amountCents: 300_000 }],
      serviceOrders: [{ branchId: "b-condesa", costCenterId: "cc-mant", amountCents: 200_000 }],
      pettyCash: [{ branchId: "b-condesa", costCenterId: null, amountCents: 30_000 }],
      costCentersById: new Map([
        ["cc-renta", { id: "cc-renta", code: "CC-RENTA", name: "Renta" }],
        ["cc-mant", { id: "cc-mant", code: "CC-MANT", name: "Mantenimiento" }],
      ]),
    });
    expect(ccReport.reconcilesWithBranch).toBe(true);
    expect(ccReport.discrepancyCents).toBe(0);

    // 5. Payroll real obligations suppress synthetic payroll on covered date
    const payrollRec = reconcilePayrollProjectionWithObligations({
      openObligations: [
        {
          payrollRunId: "pr-nov-1",
          periodStart: "2026-11-01",
          periodEnd: "2026-11-15",
          remainingAmountCents: 750_000,
        },
      ],
      windowStart: "2026-11-10",
      windowEnd: "2026-12-09",
      addDays: addCalendarDays,
    });
    expect(payrollRec.isDateCoveredByRealObligation("2026-11-15")).toBe(true);
    expect(payrollRec.isDateCoveredByRealObligation("2026-11-30")).toBe(false);

    // 6. Payment Request mapping & Bank Anchored Cash Flow Hero
    expect(mapPaymentRunItemTypeToObligationType("SERVICE_ORDER")).toBe("SERVICE_ORDER");
    expect(mapPaymentRunItemTypeToObligationType("OPERATING_EXPENSE")).toBe("EXPENSE");

    const hero = computeCashFlowHeroMetrics(
      {
        initialBalanceCents: 14_810_100,
        openingBalance: {
          source: "ACCOUNTS",
          balanceSource: "BANK_RECONCILED",
          isBankAnchored: true,
          reconciledBalanceCents: 14_810_100,
          statementBalanceCents: 7_489_669,
          unmatchedBankDeltaCents: -7_320_431,
          inTransitOutflowsCents: 232_000,
          inTransitCount: 1,
          availableEstimatedBalanceCents: 14_578_100,
          asOfDate: "2026-11-27",
          ageInDays: 1,
          isStale: false,
          accountBreakdown: [
            {
              id: "acc-1",
              label: "BBVA Operativa",
              accountLastFour: "1917",
              reconciledBalanceCents: 14_810_100,
              statementBalanceCents: 7_489_669,
              unmatchedDeltaCents: -7_320_431,
              inTransitOutflowsCents: 232_000,
              inTransitCount: 1,
              availableEstimatedBalanceCents: 14_578_100,
              balanceCents: 14_810_100,
            },
          ],
        },
        days: [
          {
            date: "2026-11-28",
            projectedInflowCents: 500_000,
            projectedOutflowCents: 232_000,
            cumulativeBalanceCents: 15_078_100,
          },
        ],
      },
      30,
    );
    expect(hero.hasAbsoluteBalance).toBe(true);
    expect(hero.hasBankAnchor).toBe(true);
    expect(hero.endingBalanceCents).toBe(15_078_100);
  });
});
