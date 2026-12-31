import { describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { setTenantContext, TENANT_SETTINGS } from "@/lib/db/tenant-context";
import { assertFunctionalPermission } from "@/lib/api/with-auth";
import { ApiError } from "@/lib/api/error";

describe("CF-03 / CF-40 — Contrato de contexto RLS transaccional y perfiles funcionales fail-closed", () => {
  it("setTenantContext rechaza companyId vacío/blanco antes de tocar la BD", async () => {
    const execute = vi.fn();
    await expect(setTenantContext({ execute } as never, { companyId: "" })).rejects.toThrow(/companyId es obligatorio/i);
    await expect(setTenantContext({ execute } as never, { companyId: "   " })).rejects.toThrow(/companyId es obligatorio/i);
    expect(execute).not.toHaveBeenCalled();
  });

  it("setTenantContext fija app.current_company_id, branch y actor con is_local=true", async () => {
    const dialect = new PgDialect();
    const queries: Array<{ sql: string; params: unknown[] }> = [];
    const execute = vi.fn(async (q: Parameters<typeof dialect.sqlToQuery>[0]) => {
      queries.push(dialect.sqlToQuery(q));
      return { rows: [] };
    });

    await setTenantContext({ execute } as never, {
      companyId: "comp-123",
      branchId: "branch-456",
      actorId: "user-789",
    });

    expect(queries).toHaveLength(3);
    expect(queries[0].sql).toContain("set_config");
    expect(queries[0].sql).toContain("true");
    expect(queries[0].params).toEqual([TENANT_SETTINGS.companyId, "comp-123"]);
    expect(queries[1].params).toEqual([TENANT_SETTINGS.branchId, "branch-456"]);
    expect(queries[2].params).toEqual([TENANT_SETTINGS.actorId, "user-789"]);
  });

  it("assertFunctionalPermission falla cerrado para ADMIN con perfil null, inválido o fuera de dominio", () => {
    for (const badProfile of [null, "", "INVALID", "COMPRAS"] as const) {
      expect(() =>
        assertFunctionalPermission({ role: "ADMIN", functionalProfile: badProfile }, "employees", "read"),
      ).toThrow(ApiError);
    }

    expect(() =>
      assertFunctionalPermission({ role: "ADMIN", functionalProfile: "RH" }, "employees", "read"),
    ).not.toThrow();

    expect(() =>
      assertFunctionalPermission({ role: "ADMIN", functionalProfile: "RH" }, "accounting", "create"),
    ).toThrow(ApiError);

    expect(() =>
      assertFunctionalPermission({ role: "OWNER", functionalProfile: null }, "accounting", "create"),
    ).not.toThrow();
  });
});
