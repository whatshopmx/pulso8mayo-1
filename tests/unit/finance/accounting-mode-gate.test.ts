import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  dbSelect: vi.fn(),
  activate: vi.fn(),
  disable: vi.fn(),
}));

vi.mock("@/lib/rbac/abac", () => ({
  requirePermissionApi: mocks.authorize,
}));

vi.mock("@/lib/db", () => ({
  db: {
    select: mocks.dbSelect,
  },
}));

vi.mock("@/lib/services/accounting/activation-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/services/accounting/activation-service")>();
  return {
    ...actual,
    activateCompanyPilot: mocks.activate,
    disableCompanyPilot: mocks.disable,
  };
});

import { GET as getMode, POST as postMode } from "@/app/api/finance/accounting/mode/route";
import { journalPrincipal } from "@/lib/services/accounting/journal-http";

const COMPANY_ID = "00000000-0000-4000-8000-000000000001";

function mockSettingRow(row: Record<string, unknown> | null) {
  mocks.dbSelect.mockReturnValue({
    from: vi.fn().mockReturnValue({
      where: vi.fn().mockReturnValue({
        limit: vi.fn().mockResolvedValue(row ? [row] : []),
      }),
    }),
  });
}

describe("accounting mode and review gate unification", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("ACCOUNTING_REVIEW_ENABLED", "1");
    vi.stubEnv("ACCOUNTING_POSTING_ENABLED", "1");
    mocks.authorize.mockResolvedValue({
      ctx: { userCompanyId: COMPANY_ID, userId: "actor-1", userRole: "OWNER" },
      decision: { allowed: true },
    });
  });

  it("sets uiVisible=false when DB is COMPARISON but ACCOUNTING_REVIEW_ENABLED is not 1", async () => {
    vi.stubEnv("ACCOUNTING_REVIEW_ENABLED", "0");
    mockSettingRow({ mode: "COMPARISON", reviewEnabled: true, postingEnabled: true });

    const res = await getMode(new NextRequest("http://localhost/api/finance/accounting/mode"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.mode).toBe("COMPARISON");
    expect(json.data.envReviewEnabled).toBe(false);
    expect(json.data.uiVisible).toBe(false);
  });

  it("sets uiVisible=true when DB is COMPARISON and ACCOUNTING_REVIEW_ENABLED=1", async () => {
    mockSettingRow({ mode: "COMPARISON", reviewEnabled: true, postingEnabled: true });

    const res = await getMode(new NextRequest("http://localhost/api/finance/accounting/mode"));
    const json = await res.json();
    expect(json.data.uiVisible).toBe(true);
  });

  it("blocks operational journal/report reads with 409 when DB mode is explicitly DISABLED", async () => {
    mockSettingRow({ mode: "DISABLED" });
    await expect(
      journalPrincipal(new NextRequest("http://localhost/api/finance/accounting/journals"), "read"),
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it("allows preparation routes with allowDisabledMode=true even when DB mode is DISABLED", async () => {
    mockSettingRow({ mode: "DISABLED" });
    const ctx = await journalPrincipal(
      new NextRequest("http://localhost/api/finance/accounting/preparation"),
      "read",
      { allowDisabledMode: true },
    );
    expect(ctx.companyId).toBe(COMPANY_ID);
  });

  it("activates and disables accounting mode through POST /api/finance/accounting/mode", async () => {
    mocks.activate.mockResolvedValue({ companyId: COMPANY_ID, mode: "ACTIVE", postingEnabled: true, reviewEnabled: true });
    const actRes = await postMode(new NextRequest("http://localhost/api/finance/accounting/mode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "ACTIVATE", mode: "ACTIVE" }),
    }));
    expect(actRes.status).toBe(200);
    expect(mocks.activate).toHaveBeenCalledWith(
      { companyId: COMPANY_ID, actorId: "actor-1", role: "OWNER" },
      { mode: "ACTIVE", postingEnabled: true, reviewEnabled: true, requireOpening: true },
    );

    mocks.disable.mockResolvedValue({ companyId: COMPANY_ID, mode: "DISABLED", postingEnabled: false });
    const disRes = await postMode(new NextRequest("http://localhost/api/finance/accounting/mode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "DISABLE", reason: "Revisión externa con despacho" }),
    }));
    expect(disRes.status).toBe(200);
    expect(mocks.disable).toHaveBeenCalledWith(
      { companyId: COMPANY_ID, actorId: "actor-1", role: "OWNER" },
      { reason: "Revisión externa con despacho" },
    );
  });
});
