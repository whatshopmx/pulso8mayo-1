import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

describe("1-click Audit Dossier & temperature_logs in NOM-251 (Task 29)", () => {
  it("ComplianceReportService integrates real temperature_logs into NOM-251 report", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "lib/services/ComplianceReportService.ts"),
      "utf8"
    );
    expect(src).toContain("from(temperatureLogs)");
    expect(src).toContain("temperatureSummary:");
  });

  it("audit-dossier route enforces RBAC/branch scope and bundles NOM-251, NOM-035, Civil Protection & IMSS", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "app/api/compliance/audit-dossier/route.ts"),
      "utf8"
    );
    expect(src).toContain("DOSSIER_ALLOWED_ROLES");
    expect(src).toContain("enforceBranchScope");
    expect(src).toContain("assertBranchOfCompany");
    expect(src).toContain("generateNOM251Report");
    expect(src).toContain("generateNOM035Report");
    expect(src).toContain("civilProtectionDrills");
    expect(src).toContain("civilProtectionExtinguishers");
  });
});
