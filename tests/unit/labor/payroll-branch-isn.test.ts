import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { resolveStateIsnRatePercent } from "@/lib/services/payroll-service";

describe("Branch/frequency payroll & state ISN per branch (Task 28)", () => {
  it("resolves 2026 state ISN rates for CDMX (4%), Nuevo León (3%), Jalisco (2%), Baja California (4.25%)", () => {
    expect(resolveStateIsnRatePercent("Av. Reforma 222, Ciudad de México")).toBe(4.0);
    expect(resolveStateIsnRatePercent("Sucursal Roma CDMX")).toBe(4.0);
    expect(resolveStateIsnRatePercent("San Pedro Garza García, Nuevo León")).toBe(3.0);
    expect(resolveStateIsnRatePercent("Zapopan, Jalisco")).toBe(2.0);
    expect(resolveStateIsnRatePercent("Zona Río, Tijuana, Baja California")).toBe(4.25);
    expect(resolveStateIsnRatePercent(null)).toBe(3.0);
  });

  it("POST /api/payroll/run accepts optional branchId and payFrequency and validates tenant ownership", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "app/api/payroll/run/route.ts"),
      "utf8"
    );
    expect(src).toContain("branchId:");
    expect(src).toContain("payFrequency:");
    expect(src).toContain("assertBranchOfCompany(ctx.userCompanyId, data.branchId)");
  });
});
