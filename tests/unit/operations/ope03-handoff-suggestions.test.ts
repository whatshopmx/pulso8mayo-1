import { beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  auth: {
    tenantId: "11111111-1111-4111-8111-111111111111",
    user: {
      id: "u-ger",
      role: "GERENTE",
      branchId: "22222222-2222-4222-8222-222222222222",
    },
  },
  assertBranchOfCompany: vi.fn(),
  getSuggestedHandoffItems: vi.fn(),
}));

vi.mock("@/lib/api/with-auth", () => ({
  withTenantAuth:
    (handler: (req: NextRequest, ctx: { auth: typeof mocks.auth }) => Promise<Response>) =>
    async (req: NextRequest) => {
      try {
        return await handler(req, { auth: mocks.auth });
      } catch (err: unknown) {
        const e = err as { statusCode?: number; message?: string };
        return new Response(JSON.stringify({ error: e.message ?? "error" }), {
          status: e.statusCode ?? 500,
          headers: { "Content-Type": "application/json" },
        });
      }
    },
}));

vi.mock("@/lib/branch-scope", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/branch-scope")>();
  return {
    ...actual,
    assertBranchOfCompany: mocks.assertBranchOfCompany,
  };
});

vi.mock("@/lib/services/shift-handoff-service", () => ({
  getSuggestedHandoffItems: mocks.getSuggestedHandoffItems,
}));

import { GET } from "@/app/api/operations/shift-handoffs/suggestions/route";

const BRANCH_A = "22222222-2222-4222-8222-222222222222";
const BRANCH_B = "33333333-3333-4333-8333-333333333333";

describe("OPE-03.handoff — Auto-sugerencias de pendientes por sucursal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.user = { id: "u-ger", role: "GERENTE", branchId: BRANCH_A };
    mocks.assertBranchOfCompany.mockResolvedValue(undefined);
    mocks.getSuggestedHandoffItems.mockResolvedValue({
      items: [
        {
          itemKey: "exception:ex-1",
          originType: "EXCEPTION",
          originId: "ex-1",
          ownerId: "u-ger",
          title: "Cámara fría fuera de rango",
          notes: "Severidad: critical",
        },
      ],
      counts: { workflows: 0, exceptions: 1, maintenance: 0 },
    });
  });

  it("exige sucursal concreta (400), bloquea otra sucursal (403) y retorna pendientes en sucursal autorizada (200)", async () => {
    const missingBranch = await GET(
      new NextRequest("http://localhost/api/operations/shift-handoffs/suggestions?branchId=all"),
    );
    expect(missingBranch.status).toBe(400);

    const forbiddenBranch = await GET(
      new NextRequest(`http://localhost/api/operations/shift-handoffs/suggestions?branchId=${BRANCH_B}`),
    );
    expect(forbiddenBranch.status).toBe(403);

    const ok = await GET(
      new NextRequest(`http://localhost/api/operations/shift-handoffs/suggestions?branchId=${BRANCH_A}`),
    );
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(body.data.items).toHaveLength(1);
    expect(body.data.items[0].originType).toBe("EXCEPTION");
    expect(mocks.assertBranchOfCompany).toHaveBeenCalledWith(mocks.auth.tenantId, BRANCH_A);
  });

  it("la UI consulta /api/operations/shift-handoffs/suggestions al abrir el formulario", () => {
    const ui = fs.readFileSync(
      path.resolve(process.cwd(), "components/operations/shift-handoffs-panel.tsx"),
      "utf8",
    );
    expect(ui).toContain("/api/operations/shift-handoffs/suggestions");
    expect(ui).toContain("selectedSuggestedItems");
  });
});
