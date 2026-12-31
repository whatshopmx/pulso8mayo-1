import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  exportCloseCsv: vi.fn(),
  exportClosePdf: vi.fn(),
}));

vi.mock("@/lib/rbac/abac", () => ({
  requirePermissionApi: mocks.authorize,
}));

vi.mock("@/lib/services/accounting/export-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/services/accounting/export-service")>();
  return {
    ...actual,
    exportCloseCsv: mocks.exportCloseCsv,
    exportClosePdf: mocks.exportClosePdf,
  };
});

vi.mock("@/lib/db", () => ({ db: {} }));

import { GET } from "@/app/api/finance/accounting/export/route";

const COMPANY_ID = "00000000-0000-4000-8000-000000000001";

describe("GET /api/finance/accounting/export", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("ACCOUNTING_REVIEW_ENABLED", "1");
    mocks.authorize.mockResolvedValue({
      ctx: { userCompanyId: COMPANY_ID, userId: "actor-1", userRole: "OWNER" },
      decision: { allowed: true },
    });
  });

  it("strips format before calling exportCloseCsv so strict dossier schema succeeds", async () => {
    mocks.exportCloseCsv.mockResolvedValue({
      filename: "expediente-cierre-2026-12-v0.csv",
      content: "Campo,Valor\nPeriodo,2026-12\n",
    });

    const req = new NextRequest(
      "http://localhost/api/finance/accounting/export?year=2026&month=12&format=csv",
    );
    const res = await GET(req);

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/csv");
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(mocks.exportCloseCsv).toHaveBeenCalledWith(
      { companyId: COMPANY_ID, actorId: "actor-1", role: "OWNER" },
      expect.objectContaining({ year: 2026, month: 12, version: undefined, branchId: null }),
    );
    expect(mocks.exportCloseCsv.mock.calls[0][1]).not.toHaveProperty("format");
  });

  it("strips format before calling exportClosePdf and returns application/pdf", async () => {
    mocks.exportClosePdf.mockResolvedValue({
      filename: "expediente-cierre-2026-12-v0.pdf",
      buffer: Buffer.from("%PDF-1.4\n"),
    });

    const req = new NextRequest(
      "http://localhost/api/finance/accounting/export?year=2026&month=12&format=pdf",
    );
    const res = await GET(req);

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/pdf");
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(mocks.exportClosePdf).toHaveBeenCalledWith(
      { companyId: COMPANY_ID, actorId: "actor-1", role: "OWNER" },
      expect.objectContaining({ year: 2026, month: 12, version: undefined, branchId: null }),
    );
    expect(mocks.exportClosePdf.mock.calls[0][1]).not.toHaveProperty("format");
  });
});
