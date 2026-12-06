import { describe, expect, it } from "vitest";
import {
  buildSettlementAwareInflowProjector,
  computeRemainingPoCommitmentCents,
  estimateDay17Obligations,
  partitionPayrollByFrequency,
  splitCutInflow,
  type ChannelRateSummary,
  type HistoricalCutForCashFlow,
} from "@/lib/services/cash-flow-horeca-rules";
import { addCalendarDays } from "@/lib/workflows/today";

function dayOfWeekOf(dateStr: string): number {
  return new Date(`${dateStr}T00:00:00Z`).getUTCDay();
}

describe("Task 4: computeRemainingPoCommitmentCents", () => {
  it("descuenta facturas ligadas de una OC PARTIALLY_RECEIVED para evitar doble conteo", () => {
    expect(computeRemainingPoCommitmentCents(500_000, 200_000)).toBe(300_000);
  });

  it("devuelve 0 si la OC ya fue facturada al 100% o más", () => {
    expect(computeRemainingPoCommitmentCents(500_000, 500_000)).toBe(0);
    expect(computeRemainingPoCommitmentCents(500_000, 550_000)).toBe(0);
  });

  it("conserva el total completo cuando no hay facturas ligadas", () => {
    expect(computeRemainingPoCommitmentCents(500_000, 0)).toBe(500_000);
  });
});

describe("Task 5: Entradas netas con comisiones y desfase TPV/Apps", () => {
  const rates: ChannelRateSummary[] = [
    { channel: "tpv", rateBps: 300, vatBps: 1600 }, // 3% + 16% IVA = 3.48%
    { channel: "rappi", rateBps: 2500, vatBps: 1600 }, // 25% + 16% IVA = 29%
  ];
  const rateMap = new Map(rates.map((r) => [r.channel, r]));

  it("separa efectivo T+0, tarjeta T+1 y agregadores T+7 descontando comisiones + IVA", () => {
    const cut: HistoricalCutForCashFlow = {
      businessDate: "2026-11-10",
      totalSales: 300_000,
      cashSales: 100_000,
      cardSales: 100_000,
      otherPayments: 100_000,
      aggregatorSales: { rappi: 100_000 },
      taxAmount: 41_379,
    };

    const split = splitCutInflow(cut, rateMap);
    expect(split.hasBreakdown).toBe(true);
    expect(split.cashNetCents).toBe(100_000);
    expect(split.cardNetCents).toBe(100_000 - 3_480); // 96_520
    expect(split.aggregatorNetCents).toBe(100_000 - 29_000); // 71_000
    expect(split.commissionCents).toBe(32_480);
  });

  it("desplaza cobro de tarjeta a T+1 y agregadores a T+7 en el proyector", () => {
    const history: HistoricalCutForCashFlow[] = [
      {
        businessDate: "2026-11-01",
        totalSales: 200_000,
        cashSales: 50_000,
        cardSales: 50_000,
        otherPayments: 100_000,
        aggregatorSales: { rappi: 100_000 },
        taxAmount: null,
      },
      {
        businessDate: "2026-11-07",
        totalSales: 300_000,
        cashSales: 100_000,
        cardSales: 200_000,
        otherPayments: 0,
        aggregatorSales: null,
        taxAmount: null,
      },
    ];

    const projector = buildSettlementAwareInflowProjector({
      history,
      actualsByDate: new Map(),
      rates,
      inflowBasis: "AVERAGE",
      addDays: addCalendarDays,
      dayOfWeekOf,
    });

    expect(projector.summary.settlementAdjusted).toBe(true);
    expect(projector.summary.avgDailyCommissionCents).toBeGreaterThan(0);

    // El 2026-11-08 cobra:
    // - efectivo promedio (75_000) de hoy (2026-11-08)
    // - tarjeta neta de ayer (2026-11-07: 200_000 - 6_960 = 193_040)
    // - rappi neto de hace 7 días (2026-11-01: 100_000 - 29_000 = 71_000)
    expect(projector.inflowFor("2026-11-08")).toBe(75_000 + 193_040 + 71_000);
  });

  it("hace fallback limpio a T+0 bruto cuando los cortes no tienen desglose de medios de pago", () => {
    const history: HistoricalCutForCashFlow[] = [
      {
        businessDate: "2026-11-07",
        totalSales: 250_000,
        cashSales: null,
        cardSales: null,
        otherPayments: null,
        aggregatorSales: null,
        taxAmount: null,
      },
    ];

    const projector = buildSettlementAwareInflowProjector({
      history,
      actualsByDate: new Map(),
      rates,
      inflowBasis: "AVERAGE",
      addDays: addCalendarDays,
      dayOfWeekOf,
    });

    expect(projector.summary.settlementAdjusted).toBe(false);
    expect(projector.inflowFor("2026-11-08")).toBe(250_000);
  });
});

describe("Task 6: Frecuencia de nómina y obligaciones fiscales día 17", () => {
  it("separa empleados semanales (weeklySalary sin monthlySalary) de quincenales", () => {
    const split = partitionPayrollByFrequency([
      { monthlySalary: null, weeklySalary: 350_000, baseSalary: 50_000 },
      { monthlySalary: null, weeklySalary: 280_000, baseSalary: 40_000 },
      { monthlySalary: 2_000_000, weeklySalary: null, baseSalary: 66_667 },
    ]);

    expect(split.weeklyCount).toBe(2);
    expect(split.weeklyPayrollCents).toBe(630_000);
    expect(split.biweeklyCount).toBe(1);
    expect(split.biweeklyPayrollCents).toBe(1_000_000);
    expect(split.monthlyTotalCents).toBeGreaterThan(2_000_000);
  });

  it("calcula IMSS/ISN e IVA estimados del día 17 solo cuando hay factor/IVA real", () => {
    const withData = estimateDay17Obligations({
      monthlyPayrollCents: 10_000_000,
      laborBurdenTotalPercent: 32,
      avgDailyTaxAmountCents: 100_000,
    });
    expect(withData.imssIsnCents).toBe(3_200_000);
    expect(withData.ivaCents).toBe(3_000_000);
    expect(withData.totalCents).toBe(6_200_000);

    const withoutData = estimateDay17Obligations({
      monthlyPayrollCents: 10_000_000,
      laborBurdenTotalPercent: null,
      avgDailyTaxAmountCents: null,
    });
    expect(withoutData.totalCents).toBe(0);
  });
});
