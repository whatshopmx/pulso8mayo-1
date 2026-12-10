import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

describe("HR endpoints multi-tenant IDOR protection (Task 6)", () => {
  it("shifts route scopes GET/POST/DELETE by companyId and branch scope", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "app/api/shifts/route.ts"),
      "utf8"
    );
    expect(src).toContain("assertBranchOfCompany(tenant.id, branchId)");
    expect(src).toContain("eq(plannedShifts.companyId, tenant.id)");
    expect(src).toContain("eq(users.companyId, tenant.id!)");
    expect(src).toContain("enforceBranchScope");
  });

  // Break scope is exercised with real SQL in breaks-runtime.test.ts.

  it("overtime requests validates branchId belongs to tenant and user scope", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "app/api/overtime/requests/route.ts"),
      "utf8"
    );
    expect(src).toContain("assertBranchOfCompany(authCtx.tenantId");
    expect(src).toContain("enforceBranchScope");
  });
});
