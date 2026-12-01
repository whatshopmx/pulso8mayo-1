import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

describe("Slice 4 — Honest reporting and executive data (no fabricated defaults)", () => {
  it("reports/generate queries real psychosocialSurveys instead of hardcoded NOM-035 values", () => {
    const content = fs.readFileSync(
      path.resolve(process.cwd(), "app/api/reports/generate/route.ts"),
      "utf8"
    );

    expect(content).toContain("psychosocialSurveys");
    expect(content).not.toContain("totalEvaluados: 15");
    expect(content).not.toContain('estadoNormativo: "CUMPLIDO"');
    expect(content).toContain('eq(workflowTemplates.complianceType, "NOM-251")');
    expect(content).toContain('eq(inventoryBatches.status, "AVAILABLE")');
  });

  it("executive cockpit page does not fabricate cash flow, health score, or sales target", () => {
    const content = fs.readFileSync(
      path.resolve(process.cwd(), "app/dashboard/executive/page.tsx"),
      "utf8"
    );

    expect(content).not.toContain("64800000");
    expect(content).not.toContain("salesTargetPercent: 96");
    expect(content).not.toContain("twin?.healthScore ?? 88");
    expect(content).not.toContain("twin?.liquidityRisk ?? 22");
  });
});
