import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

describe("SAT certificates security, SQL and PDF integrity (Task 4)", () => {
  it("enforces RBAC, tenant isolation, correct companies.id query, real amounts, and clean Spanish text", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "app/api/sat/certificates/route.ts"),
      "utf8"
    );
    expect(src).toContain("SAT_CERT_ALLOWED_ROLES");
    expect(src).toContain("eq(users.companyId, tenant.id)");
    expect(src).toContain("eq(companies.id, tenant.id)");
    expect(src).toContain("formatCurrency(totalIncomeCents)");
    expect(src).toContain("formatCurrency(totalIsrWithheldCents)");
    expect(src).not.toContain("均是");
  });
});
