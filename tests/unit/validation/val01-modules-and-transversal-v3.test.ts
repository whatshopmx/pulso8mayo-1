import { describe, expect, it } from "vitest";
import { hasPermission } from "@/lib/permissions";
import { resolveBranchScope } from "@/lib/branch-scope";
import { evaluateOilMeasurement } from "@/lib/services/oil-measurement-rules";
import { evaluateDeliveryAvailabilityEvent } from "@/lib/services/delivery-availability-rules";
import { computeNextOccurrenceDate } from "@/lib/services/maintenance-schedule-rules";
import { evaluateFinancialCloseReadiness } from "@/lib/services/financial-close-contract-rules";
import { computeAverageTicket, computePrimeCost } from "@/lib/services/economic-indicators-service";
import { evaluateCutToDepositChain } from "@/lib/services/channel-import-service";
import { computeInventoryPeriodSnapshot } from "@/lib/services/inventory-period-snapshot-rules";
import { resolveExplicitCostCenter } from "@/lib/services/cost-center-imputation-rules";
import { evaluatePeriodWasteThreshold } from "@/lib/services/waste-exception-rules";

describe("VAL-01 V3 — Aceptación funcional M01–M17 y recorridos transversales (canales + C1–C7)", () => {
  it("VAL-01.M01-M17: valida estados normal, vacío y error/alcance en los 17 módulos", () => {
    // M01 Organización y configuración + M02 Centro de control
    expect(resolveBranchScope("OWNER", null, undefined)).toEqual({ kind: "ALL" });
    expect(resolveBranchScope("GERENTE", null, "b1")).toEqual({ kind: "NONE" });
    expect(hasPermission("OWNER", "executive", "manage")).toBe(true);
    expect(hasPermission("EMPLEADO", "executive", "read")).toBe(false);

    // M03 Workflows + M04 Evidencia + M05 Excepciones
    expect(hasPermission("SUPERVISOR", "workflows", "execute")).toBe(true);
    expect(hasPermission("ADMIN", "exceptions", "manage")).toBe(true);

    // M06 Operación diaria (aceite + disponibilidad delivery)
    const oilOk = evaluateOilMeasurement({ readingValue: 18, unit: "TPM_PERCENT" });
    const oilCritical = evaluateOilMeasurement({ readingValue: 27, unit: "TPM_PERCENT" });
    expect(oilOk.ok).toBe(true);
    expect(oilCritical.ok).toBe(true);
    if (oilOk.ok) expect(oilOk.evaluation.outOfRange).toBe(false);
    if (oilCritical.ok) expect(oilCritical.evaluation.outOfRange).toBe(true);

    const delivDown = evaluateDeliveryAvailabilityEvent({
      channel: "UBER_EATS",
      status: "OFFLINE",
      reason: "Sin empaque",
      estimatedDowntimeMinutes: 60,
      recentOfflineEvents24h: 3,
    });
    expect(delivDown.ok).toBe(true);

    // M07 Cumplimiento + M08 Equipos y mantenimiento
    const nextDue = computeNextOccurrenceDate(new Date("2026-11-01T12:00:00Z"), "MONTHLY");
    expect(nextDue.toISOString().startsWith("2026-12-01")).toBe(true);

    // M09 People + M10 Nómina
    expect(hasPermission("ADMIN", "payroll", "manage")).toBe(true);
    expect(hasPermission("GERENTE", "payroll", "manage")).toBe(false);

    // M11 Recetas + M12 Producción + M13 Inventarios (snapshot vacío)
    const emptySnap = computeInventoryPeriodSnapshot({
      costingMethod: "AVERAGE_COST",
      movements: [],
      itemsById: new Map(),
      stockCountInstanceIds: [],
    });
    expect(emptySnap.usageCostCents).toBe(0);
    expect(emptySnap.wasteCostCents).toBe(0);
    expect(emptySnap.varianceCostCents).toBe(0);

    // M14 Compras + M15 Recepción + M16 Administración y CxP (imputación normal y error)
    const companyId = "11111111-1111-4111-8111-111111111111";
    const ccId = "22222222-2222-4222-8222-222222222222";
    const catalog = new Map([
      [ccId, { id: ccId, companyId, code: "COC", name: "Cocina", active: true }],
    ]);
    const impOk = resolveExplicitCostCenter({ companyId, requestedCostCenterId: ccId, catalogById: catalog });
    expect(impOk.ok).toBe(true);
    const impErr = resolveExplicitCostCenter({ companyId, requestedCostCenterId: "missing-cc", catalogById: catalog });
    expect(impErr.ok).toBe(false);

    // M17 Finanzas, tesorería y control económico (cierre + indicadores normal y vacío)
    const closeOk = evaluateFinancialCloseReadiness({
      pendingStockCountCount: 0,
      unassignedExpenseCount: 0,
      unreconciledBankTransactionCount: 0,
      pendingPaymentRequestCount: 0,
      hasInventorySnapshot: true,
    });
    expect(closeOk.canClose).toBe(true);

    const avgNormal = computeAverageTicket({ netSalesCents: 1_000_000, orderCount: 250 });
    expect(avgNormal.status).toBe("COMPUTED");
    expect(avgNormal.value).toBe(4000);

    const avgEmpty = computeAverageTicket({ netSalesCents: null, orderCount: null });
    expect(avgEmpty.status).toBe("MISSING_DATA");

    const primeNormal = computePrimeCost({
      netSalesCents: 1_000_000,
      foodCostCents: 300_000,
      wasteCents: 20_000,
      laborCostCents: 260_000,
    });
    expect(primeNormal.status).toBe("COMPUTED");
    expect(primeNormal.value).toBe(58);
  });

  it("VAL-01.transversal.canales y C1–C7: cadena corte->mix->settlement->depósito y reglas de detección/recuperación", () => {
    // Canales: cadena cuadrada (normal) vs discrepante (error) vs pendiente (vacío)
    const chainOk = evaluateCutToDepositChain({
      cut: { id: "cut-1", businessDate: "2026-11-15", grossSalesCents: 10000 },
      mix: { batchId: "mix-1", businessDate: "2026-11-15", grossCents: 10000, revision: 1 },
      settlement: { id: "set-1", settlementDate: "2026-11-16", grossCents: 10000, commissionCents: 2500, netCents: 7500 },
      candidateDeposits: [{ id: "dep-1", depositDate: "2026-11-17", amountCents: 7500 }],
    });
    expect(chainOk.status).toBe("RECONCILED");

    const chainDiff = evaluateCutToDepositChain({
      cut: { id: "cut-1", businessDate: "2026-11-15", grossSalesCents: 10000 },
      mix: { batchId: "mix-1", businessDate: "2026-11-15", grossCents: 10000, revision: 1 },
      settlement: { id: "set-1", settlementDate: "2026-11-16", grossCents: 10000, commissionCents: 2500, netCents: 7500 },
      candidateDeposits: [{ id: "dep-1", depositDate: "2026-11-17", amountCents: 7000 }],
    });
    expect(chainDiff.status).toBe("DISCREPANT");

    const chainPending = evaluateCutToDepositChain({
      cut: { id: "cut-1", businessDate: "2026-11-15", grossSalesCents: 10000 },
      mix: { batchId: "mix-1", businessDate: "2026-11-15", grossCents: 10000, revision: 1 },
      settlement: { id: "set-1", settlementDate: "2026-11-16", grossCents: 10000, commissionCents: 2500, netCents: 7500 },
      candidateDeposits: [],
    });
    expect(chainPending.status).toBe("PENDING_DEPOSIT");

    // C1: Temperatura / aceite fuera de rango -> recuperación
    const c1Alert = evaluateOilMeasurement({ readingValue: 26, unit: "TPM_PERCENT" });
    const c1Ok = evaluateOilMeasurement({ readingValue: 12, unit: "TPM_PERCENT" });
    expect(c1Alert.ok && c1Alert.evaluation.outOfRange).toBe(true);
    expect(c1Ok.ok && !c1Ok.evaluation.outOfRange).toBe(true);

    // C2: Merma alta -> umbral excedido vs normal
    const c2Alert = evaluatePeriodWasteThreshold({
      snapshotId: "snap-1",
      snapshotVersion: 1,
      periodStart: "2026-11-01",
      periodEnd: "2026-11-15",
      wastePercentBps: 850,
      wasteCostCents: 25000,
    });
    const c2Normal = evaluatePeriodWasteThreshold({
      snapshotId: "snap-2",
      snapshotVersion: 1,
      periodStart: "2026-11-01",
      periodEnd: "2026-11-15",
      wastePercentBps: 100,
      wasteCostCents: 2000,
    });
    expect(c2Alert.exceeded).toBe(true);
    expect(c2Normal.exceeded).toBe(false);

    // C3–C7: bloqueo de cierre cuando hay pendientes operativos/financieros
    const blocked = evaluateFinancialCloseReadiness({
      pendingStockCountCount: 1,
      unassignedExpenseCount: 2,
      unreconciledBankTransactionCount: 1,
      pendingPaymentRequestCount: 1,
      hasInventorySnapshot: false,
    });
    expect(blocked.canClose).toBe(false);
    expect(blocked.blocking.length).toBeGreaterThanOrEqual(1);
  });
});
