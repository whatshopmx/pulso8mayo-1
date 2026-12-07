import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  listPending: vi.fn(),
  retryEvent: vi.fn(),
}));

vi.mock("@/lib/rbac/abac", () => ({
  requirePermissionApi: mocks.authorize,
}));

vi.mock("@/lib/services/accounting/event-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/services/accounting/event-service")>();
  return {
    ...actual,
    listPendingAccountingEvents: mocks.listPending,
    retryAccountingEvent: mocks.retryEvent,
  };
});

vi.mock("@/lib/db", () => ({ db: {} }));

import { GET, POST } from "@/app/api/finance/accounting/pending/route";

const COMPANY_ID = "00000000-0000-4000-8000-000000000001";
const EVENT_ID = "00000000-0000-4000-8000-000000000099";

describe("/api/finance/accounting/pending HTTP boundary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("ACCOUNTING_REVIEW_ENABLED", "1");
    mocks.authorize.mockResolvedValue({
      ctx: { userCompanyId: COMPANY_ID, userId: "actor-1", userRole: "OWNER" },
      decision: { allowed: true },
    });
  });

  it("lists pending accounting events with bounded pagination", async () => {
    mocks.listPending.mockResolvedValue({
      items: [{ id: EVENT_ID, sourceType: "INVOICE_PAYMENT", eventType: "INVOICE_PAID" }],
      total: 1,
      page: 1,
      pageSize: 25,
    });

    const res = await GET(new NextRequest("http://localhost/api/finance/accounting/pending?page=1&pageSize=25"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.total).toBe(1);
    expect(mocks.listPending).toHaveBeenCalledWith(
      { companyId: COMPANY_ID, actorId: "actor-1", role: "OWNER" },
      { page: 1, pageSize: 25 },
    );
  });

  it("retries a pending event using accounting:publish capability", async () => {
    mocks.retryEvent.mockResolvedValue({ journal: { id: "j-1" }, reason: null });
    const req = new NextRequest("http://localhost/api/finance/accounting/pending", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ eventId: EVENT_ID }),
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(mocks.authorize).toHaveBeenCalledWith(
      "accounting",
      "publish",
      expect.objectContaining({ classification: "FINANCIAL" }),
    );
    expect(mocks.retryEvent).toHaveBeenCalledWith(
      { companyId: COMPANY_ID, actorId: "actor-1", role: "OWNER" },
      EVENT_ID,
    );
  });
});
