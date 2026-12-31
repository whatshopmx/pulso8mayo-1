import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { GET } from "@/app/api/analytics/temperature-monitoring/route";

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers()),
}));

vi.mock("@/lib/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

vi.mock("@/lib/db", () => ({
  db: { select: vi.fn() },
}));

describe("P1-2 — temperature-monitoring fails loudly on DB errors instead of returning fake 0 violations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(auth.api.getSession).mockResolvedValue({
      user: { id: "u-1", companyId: "comp-1", role: "ADMIN", branchId: null },
    } as never);
  });

  it("returns 500 when temperature_logs query throws instead of fabricating 0 violations", async () => {
    let call = 0;
    vi.mocked(db.select).mockImplementation((() => ({
      from: () => ({
        where: () => {
          call++;
          if (call === 1) {
            // branches lookup succeeds
            return Promise.resolve([{ id: "branch-1", name: "Centro" }]);
          }
          // temperature_logs query fails
          return Promise.reject(new Error("connection reset"));
        },
      }),
    })) as never);

    const req = new NextRequest("http://localhost/api/analytics/temperature-monitoring?period=30d");
    const res = await GET(req);

    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).toBe("Failed to fetch temperature monitoring data");
    expect(body.summary).toBeUndefined();
  });
});
