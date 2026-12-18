import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { requireTenantAuth } from "@/lib/api/with-auth";
import { PeriodService } from "@/lib/services/period-service";
import { AuditService } from "@/lib/services/audit-service";
import { SupplierClaimService } from "@/lib/services/supplier-claim-service";
import { SuggestedOrderService } from "@/lib/services/suggested-order-service";

import { GET as getPeriods, POST as postPeriods } from "@/app/api/inventory/periods/route";
import { GET as getAudit } from "@/app/api/inventory/audit/route";
import { GET as getClaims, POST as postClaims } from "@/app/api/inventory/claims/route";
import { POST as postCreditNotes } from "@/app/api/inventory/credit-notes/route";
import { POST as postSuggestedOrders } from "@/app/api/inventory/suggested-orders/route";
import {
  canManageBlindStockCount,
  updateBlindStockCountSetting,
} from "@/lib/inventory/blind-count-setting";

import {
  SUCURSAL_A_1,
  SUCURSAL_A_2,
  SUCURSAL_B_1,
  adminA,
  gerenteA1,
  empleadoA1,
  type SessionFixture,
} from "../../fixtures/tenant-isolation";

vi.mock("@/lib/db", () => ({
  db: { select: vi.fn() },
}));

vi.mock("@/lib/auth", () => ({
  getSession: vi.fn(),
}));

vi.mock("@/lib/api/with-auth", () => ({
  requireTenantAuth: vi.fn(),
}));

function setAuth(actor: SessionFixture) {
  const userObj = {
    id: actor.id,
    role: actor.role,
    companyId: actor.companyId,
    branchId: actor.branchId,
    email: actor.email,
  };
  vi.mocked(getSession).mockResolvedValue({ user: userObj, session: { id: "s1" } } as never);
  vi.mocked(requireTenantAuth).mockResolvedValue({
    user: userObj,
    tenantId: actor.companyId,
  } as never);
}

function mockSelectQueue(responses: Array<unknown[]>) {
  const queue = [...responses];
  vi.mocked(db.select).mockImplementation(() => {
    const rows = queue.shift() ?? [];
    const chain: Record<string, unknown> = {};
    const resolve = () => Promise.resolve(rows);
    chain.from = vi.fn().mockReturnValue(chain);
    chain.where = vi.fn().mockReturnValue(chain);
    chain.limit = vi.fn().mockImplementation(resolve);
    chain.then = (onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) =>
      resolve().then(onFulfilled, onRejected);
    return chain as never;
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  setAuth(adminA);
  vi.spyOn(PeriodService, "createPeriod").mockResolvedValue({ id: "p1" } as never);
  vi.spyOn(PeriodService, "getPeriods").mockResolvedValue([]);
  vi.spyOn(AuditService, "getInventoryAuditLogs").mockResolvedValue({ logs: [], total: 0 } as never);
  vi.spyOn(SupplierClaimService, "createClaim").mockResolvedValue({ id: "c1" } as never);
  vi.spyOn(SupplierClaimService, "listClaims").mockResolvedValue([]);
  vi.spyOn(SuggestedOrderService, "generatePurchaseOrders").mockResolvedValue([]);
});

describe("INV-REM-03: RBAC y alcance en periodos, auditoría, claims, notas de crédito y sugerencias", () => {
  it("POST /api/inventory/periods rechaza EMPLEADO (403) y sucursal ajena (400)", async () => {
    setAuth(empleadoA1);
    const resEmp = await postPeriods(
      new NextRequest("http://localhost/api/inventory/periods", {
        method: "POST",
        body: JSON.stringify({
          branchId: SUCURSAL_A_1,
          periodStart: "2026-11-01",
          periodEnd: "2026-11-30",
        }),
        headers: { "content-type": "application/json" },
      }),
    );
    expect(resEmp.status).toBe(403);

    setAuth(adminA);
    mockSelectQueue([[]]);
    const resCross = await postPeriods(
      new NextRequest("http://localhost/api/inventory/periods", {
        method: "POST",
        body: JSON.stringify({
          branchId: SUCURSAL_B_1,
          periodStart: "2026-11-01",
          periodEnd: "2026-11-30",
        }),
        headers: { "content-type": "application/json" },
      }),
    );
    expect(resCross.status).toBe(400);
    expect(PeriodService.createPeriod).not.toHaveBeenCalled();
  });

  it("GET /api/inventory/audit rechaza EMPLEADO (403) y acota GERENTE a su propia sucursal", async () => {
    setAuth(empleadoA1);
    const resEmp = await getAudit(new NextRequest("http://localhost/api/inventory/audit"));
    expect(resEmp.status).toBe(403);

    setAuth(gerenteA1);
    mockSelectQueue([[{ id: SUCURSAL_A_1 }]]);
    const resGer = await getAudit(
      new NextRequest(`http://localhost/api/inventory/audit?branchId=${SUCURSAL_A_2}`),
    );
    expect(resGer.status).toBe(200);
    expect(AuditService.getInventoryAuditLogs).toHaveBeenCalledWith(
      expect.objectContaining({ branchId: SUCURSAL_A_1 }),
    );
  });

  it("POST/GET /api/inventory/claims rechaza EMPLEADO (403) y acota GERENTE a su sucursal", async () => {
    setAuth(empleadoA1);
    const resPostEmp = await postClaims(
      new NextRequest("http://localhost/api/inventory/claims", {
        method: "POST",
        body: JSON.stringify({
          supplierId: "00000000-0000-4000-8000-000000000301",
          type: "SHORTAGE",
          branchId: SUCURSAL_A_1,
        }),
        headers: { "content-type": "application/json" },
      }),
    );
    expect(resPostEmp.status).toBe(403);

    setAuth(gerenteA1);
    mockSelectQueue([[{ id: SUCURSAL_A_1 }]]);
    const resGetGer = await getClaims(
      new NextRequest(`http://localhost/api/inventory/claims?branchId=${SUCURSAL_A_2}`),
    );
    expect(resGetGer.status).toBe(200);
    expect(SupplierClaimService.listClaims).toHaveBeenCalledWith(
      gerenteA1.companyId,
      SUCURSAL_A_1,
      undefined,
    );
  });

  it("POST /api/inventory/credit-notes y POST /api/inventory/suggested-orders rechazan EMPLEADO (403)", async () => {
    setAuth(empleadoA1);
    const resCredit = await postCreditNotes(
      new NextRequest("http://localhost/api/inventory/credit-notes", {
        method: "POST",
        body: JSON.stringify({ invoiceId: "00000000-0000-4000-8000-000000000401" }),
        headers: { "content-type": "application/json" },
      }),
    );
    expect(resCredit.status).toBe(403);

    const resSuggested = await postSuggestedOrders(
      new NextRequest("http://localhost/api/inventory/suggested-orders", {
        method: "POST",
        body: JSON.stringify({
          branchId: SUCURSAL_A_1,
          items: [{ itemId: "00000000-0000-4000-8000-000000000402", suggestedQty: 5 }],
        }),
        headers: { "content-type": "application/json" },
      }),
    );
    expect(resSuggested.status).toBe(403);
    expect(SuggestedOrderService.generatePurchaseOrders).not.toHaveBeenCalled();
  });

  it("GET /api/inventory/periods acota GERENTE a su sucursal", async () => {
    setAuth(gerenteA1);
    mockSelectQueue([[{ id: SUCURSAL_A_1 }]]);
    const res = await getPeriods(
      new NextRequest(`http://localhost/api/inventory/periods?branchId=${SUCURSAL_A_2}`),
    );
    expect(res.status).toBe(200);
    expect(PeriodService.getPeriods).toHaveBeenCalledWith(gerenteA1.companyId, SUCURSAL_A_1);
  });

  it("QSR-INV-02 (Task 3): blindStockCount solo permite roles corporativos y registra auditoría", async () => {
    expect(canManageBlindStockCount("SUPER_ADMIN")).toBe(true);
    expect(canManageBlindStockCount("OWNER")).toBe(true);
    expect(canManageBlindStockCount("ADMIN")).toBe(true);
    expect(canManageBlindStockCount("GERENTE")).toBe(false);
    expect(canManageBlindStockCount("SUPERVISOR")).toBe(false);
    expect(canManageBlindStockCount("EMPLEADO")).toBe(false);
    expect(canManageBlindStockCount("READONLY")).toBe(false);

    const txSpy = vi.spyOn(AuditService, "withAuditTransaction");
    for (const forbiddenRole of ["GERENTE", "SUPERVISOR", "EMPLEADO", "READONLY"]) {
      await expect(
        updateBlindStockCountSetting({
          companyId: gerenteA1.companyId,
          actorId: gerenteA1.id,
          role: forbiddenRole,
          enabled: false,
          reason: "Intento de cambio sin rol corporativo",
        }),
      ).rejects.toMatchObject({ statusCode: 403 });
    }
    expect(txSpy).not.toHaveBeenCalled();

    const updateWhere = vi.fn().mockResolvedValue(undefined);
    const updateSet = vi.fn().mockReturnValue({ where: updateWhere });
    const insertValues = vi.fn().mockResolvedValue(undefined);
    const forMock = vi
      .fn()
      .mockResolvedValueOnce([{ blindStockCount: false }])
      .mockResolvedValueOnce([{ id: adminA.id }]);
    const fakeTx = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            for: forMock,
          }),
        }),
      }),
      update: vi.fn().mockReturnValue({ set: updateSet }),
      insert: vi.fn().mockReturnValue({ values: insertValues }),
    };
    txSpy.mockImplementation(async (work) => work(fakeTx as never));

    const result = await updateBlindStockCountSetting({
      companyId: adminA.companyId,
      actorId: adminA.id,
      role: "ADMIN",
      enabled: true,
      reason: "Activar conteo ciego por auditoría interna",
    });

    expect(result).toEqual({ previous: false, current: true, changed: true });
    expect(forMock).toHaveBeenNthCalledWith(1, "update");
    expect(forMock).toHaveBeenNthCalledWith(2, "share");
    expect(fakeTx.update).toHaveBeenCalledTimes(1);
    expect(insertValues).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: adminA.companyId,
        userId: adminA.id,
        fieldName: "blind_stock_count",
        oldValue: { blindStockCount: false },
        newValue: { blindStockCount: true },
        reason: "Activar conteo ciego por auditoría interna",
      }),
    );
  });
});
