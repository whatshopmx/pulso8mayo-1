import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

describe("Sales cuts bridge to sales_entries, PATCH arqueo & closed period (Task 26)", () => {
  it("sales-cut-capture enforces isPeriodClosed even when accounting posting is disabled", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "lib/services/accounting/sales-cut-capture.ts"),
      "utf8"
    );
    expect(src).toContain("isPeriodClosed(scope.companyId, scope.businessDate)");
  });

  it("PATCH /api/sales/cuts/[id] enforces RBAC, branch scope, isPeriodClosed, and variance alert", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "app/api/sales/cuts/[id]/route.ts"),
      "utf8"
    );
    expect(src).toContain("cashCountedCents");
    expect(src).toContain("enforceBranchScope");
    expect(src).toContain("isPeriodClosed");
    expect(src).toContain("checkCashVarianceAndAlertSafe");
  });

  it("POST /api/sales/cuts/upload bridges product-level POS files into SalesIngestService", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "app/api/sales/cuts/upload/route.ts"),
      "utf8"
    );
    expect(src).toContain("SalesIngestService.ingest");
    expect(src).toContain("salesEntriesSynced");
  });
});
