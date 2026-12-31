import { describe, expect, it } from "vitest";
import { selectCrossAuditPlan } from "@/lib/inventory/cross-audit";

const branches = [
  { id: "br-1", name: "Sucursal Roma" },
  { id: "br-2", name: "Sucursal Polanco" },
  { id: "br-3", name: "Sucursal Condesa" },
];

const items = [
  { id: "i1", name: "Rib Eye", sku: "PROT-1", category: "Proteínas", periodCostCents: 500_000, isHighValue: true },
  { id: "i2", name: "Salmón", sku: "PROT-2", category: "Proteínas", periodCostCents: 400_000, isHighValue: true },
  { id: "i3", name: "Queso Manchego", sku: "LAC-1", category: "Lácteos", periodCostCents: 300_000, isHighValue: true },
  { id: "i4", name: "Tequila Reposado", sku: "ALC-1", category: "Alcohol", periodCostCents: 250_000, isHighValue: true },
  { id: "i5", name: "Sal de mesa", sku: "ABA-1", category: "Abarrotes", periodCostCents: 5_000, isHighValue: false },
];

describe("selectCrossAuditPlan (QSR separation of duties)", () => {
  it("never assigns a manager from the same branch being audited", () => {
    const result = selectCrossAuditPlan({
      branches: [{ id: "br-1", name: "Sucursal Roma" }],
      items,
      auditors: [
        { id: "u-roma", name: "Gerente Roma", role: "GERENTE", branchId: "br-1" },
        { id: "u-polanco", name: "Gerente Polanco", role: "GERENTE", branchId: "br-2" },
      ],
      random: () => 0,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.plan.branch.id).toBe("br-1");
      expect(result.plan.auditor.id).toBe("u-polanco");
      expect(result.plan.separationOfDutiesVerified).toBe(true);
      expect(result.plan.items.length).toBeGreaterThan(0);
      expect(result.plan.categories.length).toBeGreaterThan(0);
    }
  });

  it("returns NO_INDEPENDENT_AUDITOR when only the target branch manager exists", () => {
    const result = selectCrossAuditPlan({
      branches: [{ id: "br-1", name: "Sucursal Roma" }],
      items,
      auditors: [
        { id: "u-roma", name: "Gerente Roma", role: "GERENTE", branchId: "br-1" },
        { id: "u-emp", name: "Empleado Polanco", role: "EMPLEADO", branchId: "br-2" },
      ],
      random: () => 0,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("NO_INDEPENDENT_AUDITOR");
    }
  });

  it("prioritizes non-recently audited branches and corporate auditors", () => {
    const result = selectCrossAuditPlan({
      branches,
      recentBranchIds: ["br-1", "br-2"],
      items,
      auditors: [
        { id: "u-ger", name: "Gerente Roma", role: "GERENTE", branchId: "br-1" },
        { id: "u-corp", name: "Auditor Corp", role: "ADMIN", branchId: null },
      ],
      sampleSize: 2,
      random: () => 0,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.plan.branch.id).toBe("br-3");
      expect(result.plan.auditor.id).toBe("u-corp");
      expect(result.plan.items.length).toBeLessThanOrEqual(2);
    }
  });
});
