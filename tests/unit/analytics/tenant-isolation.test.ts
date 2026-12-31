import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

describe("Analytics endpoints tenant and branch isolation (Task 2)", () => {
  it("employees analytics filters by companyId and has no hardcoded mock metrics", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "app/api/analytics/employees/route.ts"),
      "utf8"
    );
    expect(src).toContain("eq(users.companyId, companyId)");
    expect(src).toContain("eq(employeeOffboarding.companyId, companyId)");
    expect(src).toContain("accessibleBranchIds.includes(effectiveBranchId)");
    expect(src).not.toContain("attendanceRate = 94.5");
    expect(src).not.toContain("avgPerformanceRating = 3.8");
  });

  it("branch-performance validates requested branchId against company accessibleBranchIds", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "app/api/analytics/branch-performance/route.ts"),
      "utf8"
    );
    expect(src).toContain("if (effectiveBranchId && !accessibleBranchIds.includes(effectiveBranchId))");
    expect(src).toContain("status: 403");
  });

  it("temperature-monitoring validates requested branchId against company accessibleBranchIds", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "app/api/analytics/temperature-monitoring/route.ts"),
      "utf8"
    );
    expect(src).toMatch(/resolveBranchScope|accessibleBranchIds/);
    expect(src).toContain("!allBranchIds.includes(scope.branchId)");
    expect(src).toContain("status: 403");
  });
});
