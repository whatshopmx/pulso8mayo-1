import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mockAuthState = vi.hoisted(() => ({
  tenantId: "00000000-0000-4000-8000-000000000001",
  user: {
    id: "00000000-0000-4000-8000-000000000010",
    role: "OWNER",
    branchId: null as string | null,
    email: "owner@demo.com",
    name: "Dueño Corp",
  },
}));

const mockDbSelectQueue = vi.hoisted(() => ({
  rows: [] as unknown[][],
}));

const mockCreateStockCount = vi.hoisted(() => vi.fn());
const mockGetHistory = vi.hoisted(() => vi.fn());
const mockAuditLog = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api/with-auth", () => ({
  withTenantAuth: (handler: (req: NextRequest, ctx: { auth: typeof mockAuthState }) => Promise<Response>) => {
    return async (req: NextRequest) => {
      try {
        return await handler(req, { auth: mockAuthState });
      } catch (err: unknown) {
        const status =
          typeof err === "object" && err !== null && "statusCode" in err
            ? Number((err as { statusCode: number }).statusCode)
            : 500;
        const message = err instanceof Error ? err.message : "Error";
        return Response.json({ error: message }, { status });
      }
    };
  },
}));

vi.mock("@/lib/db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => Promise.resolve(mockDbSelectQueue.rows.shift() ?? []),
      }),
    }),
  },
}));

vi.mock("@/lib/services/stock-count-service", () => ({
  StockCountService: {
    createStockCountInstance: mockCreateStockCount,
    getStockCountHistory: mockGetHistory,
  },
}));

vi.mock("@/lib/services/audit-service", () => ({
  AuditService: {
    logEmployeeAction: mockAuditLog,
  },
}));

import { POST } from "@/app/api/inventory/stock-count/cross-audit/route";

describe("POST /api/inventory/stock-count/cross-audit", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDbSelectQueue.rows = [];
    mockGetHistory.mockResolvedValue([]);
    mockAuditLog.mockResolvedValue(undefined);
    mockCreateStockCount.mockResolvedValue({
      instance: { id: "inst-cross-1" },
    });
  });

  it("forbids non-corporate roles (GERENTE) from scheduling cross-audits", async () => {
    mockAuthState.user.role = "GERENTE";
    const req = new NextRequest("http://localhost:3000/api/inventory/stock-count/cross-audit", {
      method: "POST",
      body: JSON.stringify({}),
    });

    const res = await POST(req);
    expect(res.status).toBe(403);
    expect(mockCreateStockCount).not.toHaveBeenCalled();
  });

  it("schedules a high-value cross-audit assigned to an independent auditor", async () => {
    mockAuthState.user.role = "OWNER";
    mockDbSelectQueue.rows = [
      [{ id: "11111111-1111-4111-8111-111111111111", name: "Sucursal Roma" }],
      [
        {
          id: "sku-1",
          name: "Rib Eye",
          sku: "PROT-01",
          category: "Proteínas",
          lastCost: "350",
          averageCost: "360",
          isHighValue: true,
        },
      ],
      [
        {
          id: "user-roma",
          name: "Gerente Roma",
          role: "GERENTE",
          branchId: "11111111-1111-4111-8111-111111111111",
        },
        {
          id: "user-corp",
          name: "Auditor Corp",
          role: "ADMIN",
          branchId: null,
        },
      ],
    ];

    const req = new NextRequest("http://localhost:3000/api/inventory/stock-count/cross-audit", {
      method: "POST",
      body: JSON.stringify({ sampleSize: 5 }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.plan.branch.id).toBe("11111111-1111-4111-8111-111111111111");
    expect(json.data.plan.auditor.id).toBe("user-corp");
    expect(json.data.plan.separationOfDutiesVerified).toBe(true);
    expect(mockCreateStockCount).toHaveBeenCalledWith(
      expect.objectContaining({
        branchId: "11111111-1111-4111-8111-111111111111",
        assigneeId: "user-corp",
        categories: ["Proteínas"],
        highOnlyValue: true,
      }),
    );
  });
});
