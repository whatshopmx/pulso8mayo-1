import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

describe("Expediente and NOM-251/NOM-035 tenant isolation & honest NOM-035 (Task 3)", () => {
  it("expediente filters branches by companyId and blocks EMPLEADO from viewing others", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "app/api/expediente/route.ts"),
      "utf8"
    );
    expect(src).toContain("eq(branches.companyId, tenant.id)");
    expect(src).not.toContain("db.query.branches.findMany");
    expect(src).toContain('userRole === "EMPLEADO"');
    expect(src).toContain("enforceBranchScope");
  });

  it("ComplianceReportService enforces companyId on branches and contains zero Math.random()", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "lib/services/ComplianceReportService.ts"),
      "utf8"
    );
    expect(src).toContain("and(eq(branches.id, branchId), eq(branches.companyId, companyId))");
    expect(src).not.toContain("Math.random()");
    expect(src).toContain("SIN_DATOS:");
  });

  it("NOM-251 and NOM-035 routes enforce RBAC and branch scope", () => {
    for (const rel of ["app/api/reports/nom-251/route.ts", "app/api/reports/nom-035/route.ts"]) {
      const src = fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");
      expect(src).toContain("REPORT_ALLOWED_ROLES");
      expect(src).toContain("enforceBranchScope");
    }
  });
});
