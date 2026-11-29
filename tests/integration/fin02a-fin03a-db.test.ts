/**
 * FIN-02.a & FIN-03.a — Verificación V2 en Neon PostgreSQL real
 * (esquema efímero aislado con migración candidata 0178).
 */
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "@/lib/db/schema";
import { companies, costCenters, users } from "@/lib/db/schema";

const dbState = vi.hoisted(() => ({
  db: null as unknown as ReturnType<typeof drizzle<typeof schema>>,
}));

vi.mock("@/lib/db", () => ({
  get db() {
    return dbState.db;
  },
}));

import {
  closeFinancialPeriodContract,
  createFinancialCloseDraft,
  listFinancialPeriodCloseVersions,
  reopenFinancialPeriodContract,
} from "@/lib/services/financial-close-contract-service";
import { validateExplicitCostCenterInDb } from "@/lib/services/cost-center-imputation-service";

const TEST_DB_URL = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
const describeDb = TEST_DB_URL ? describe : describe.skip;

describeDb("FIN-02.a & FIN-03.a — Cierre financiero versionado e imputación de centros de costo (V2 Neon)", () => {
  let pool: Pool;
  let testDb: ReturnType<typeof drizzle<typeof schema>>;

  const suffix = crypto.randomBytes(4).toString("hex");
  const namespace = `f71_${suffix}`;
  let schemaCreated = false;

  const companyA = crypto.randomUUID();
  const companyB = crypto.randomUUID();
  const adminA = `f71-adm-${suffix}`;

  beforeAll(async () => {
    const setupPool = new Pool({ connectionString: TEST_DB_URL, max: 2 });
    try {
      await setupPool.query(`CREATE SCHEMA "${namespace}"`);
      schemaCreated = true;
      for (const t of ["companies", "users", "cost_centers", "employee_audit_logs"]) {
        await setupPool.query(
          `CREATE TABLE "${namespace}"."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES)`,
        );
      }

      const migSql = readFileSync("drizzle/0178_fin02a_financial_period_closes.sql", "utf8");
      const client = await setupPool.connect();
      try {
        await client.query(`SET search_path TO "${namespace}", public`);
        for (const stmt of migSql.split("--> statement-breakpoint")) {
          const trimmed = stmt.trim();
          if (trimmed) await client.query(trimmed);
        }
      } finally {
        client.release();
      }
    } finally {
      await setupPool.end();
    }

    pool = new Pool({
      connectionString: TEST_DB_URL,
      max: 6,
      options: `-c search_path=${namespace},public -c timezone=UTC`,
    });
    testDb = drizzle(pool, { schema });
    dbState.db = testDb;

    const now = new Date();
    await testDb.insert(companies).values([
      { id: companyA, name: `F71 Co A ${suffix}` },
      { id: companyB, name: `F71 Co B ${suffix}` },
    ]);
    await testDb.insert(users).values({
      id: adminA,
      email: `${adminA}@test.local`,
      name: "Admin F71",
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
      role: "ADMIN",
      companyId: companyA,
      active: true,
    });
  }, 120_000);

  afterAll(async () => {
    try {
      await pool?.end();
    } finally {
      if (schemaCreated) {
        const dropPool = new Pool({ connectionString: TEST_DB_URL, max: 1 });
        try {
          await dropPool.query(`DROP SCHEMA IF EXISTS "${namespace}" CASCADE`);
        } finally {
          await dropPool.end();
        }
      }
    }
  }, 60_000);

  it("FIN-02.a: borrador -> bloqueo -> cierre PROVISIONAL sin duplicar al repetir -> reapertura -> v2 FIRM", async () => {
    const draft = await createFinancialCloseDraft({
      companyId: companyA,
      year: 2026,
      month: 11,
      actorId: adminA,
      readinessInput: { pendingStockCountCount: 1 },
    });
    expect(draft.state).toBe("DRAFT");
    expect(draft.version).toBe(1);

    // Bloqueante impide cerrar (409)
    await expect(
      closeFinancialPeriodContract({
        companyId: companyA,
        year: 2026,
        month: 11,
        actorId: adminA,
        readinessInput: { pendingStockCountCount: 1 },
      }),
    ).rejects.toMatchObject({ statusCode: 409 });

    // Sin bloqueantes pero con food cost estimado -> cierra PROVISIONAL
    const c1 = await closeFinancialPeriodContract({
      companyId: companyA,
      year: 2026,
      month: 11,
      actorId: adminA,
      readinessInput: { estimatedFoodCostBranches: 1 },
      closeReason: "Cierre preliminar de noviembre",
    });
    expect(c1.alreadyClosed).toBe(false);
    expect(c1.close.state).toBe("CLOSED");
    expect(c1.close.version).toBe(1);
    expect(c1.close.provisionality).toBe("PROVISIONAL");

    // Cerrar dos veces NO duplica
    const c1Repeat = await closeFinancialPeriodContract({
      companyId: companyA,
      year: 2026,
      month: 11,
      actorId: adminA,
    });
    expect(c1Repeat.alreadyClosed).toBe(true);
    expect(c1Repeat.close.id).toBe(c1.close.id);

    // Reabrir con motivo y volver a cerrar -> v2 FIRM conservando v1 REOPENED
    const reopened = await reopenFinancialPeriodContract({
      companyId: companyA,
      year: 2026,
      month: 11,
      actorId: adminA,
      actorRole: "ADMIN",
      reason: "Se integró el snapshot real de inventario para cierre definitivo",
    });
    expect(reopened.state).toBe("REOPENED");

    const c2 = await closeFinancialPeriodContract({
      companyId: companyA,
      year: 2026,
      month: 11,
      actorId: adminA,
      readinessInput: {},
      closeReason: "Cierre definitivo de noviembre",
    });
    expect(c2.close.version).toBe(2);
    expect(c2.close.provisionality).toBe("FIRM");

    const versions = await listFinancialPeriodCloseVersions({ companyId: companyA, year: 2026, month: 11 });
    expect(versions.map((v) => ({ version: v.version, state: v.state, provisionality: v.provisionality }))).toEqual([
      { version: 2, state: "CLOSED", provisionality: "FIRM" },
      { version: 1, state: "REOPENED", provisionality: "PROVISIONAL" },
    ]);
  });

  it("FIN-03.a: valida centro activo de la misma empresa, rechaza inactivos (409) y ajenos (404), y sin centro devuelve UNASSIGNED", async () => {
    const ccActive = crypto.randomUUID();
    const ccInactive = crypto.randomUUID();
    const ccOtherCo = crypto.randomUUID();

    await testDb.insert(costCenters).values([
      { id: ccActive, companyId: companyA, code: "4101", name: "Renta", active: true },
      { id: ccInactive, companyId: companyA, code: "4199", name: "Inactivo", active: false },
      { id: ccOtherCo, companyId: companyB, code: "4101", name: "Renta B", active: true },
    ]);

    const ok = await validateExplicitCostCenterInDb({ companyId: companyA, requestedCostCenterId: ccActive });
    expect(ok).toMatchObject({ costCenterId: ccActive, code: "4101", isUnassigned: false, inferred: false });

    const unassigned = await validateExplicitCostCenterInDb({ companyId: companyA, requestedCostCenterId: null });
    expect(unassigned).toMatchObject({ costCenterId: null, code: "UNASSIGNED", isUnassigned: true, inferred: false });

    await expect(
      validateExplicitCostCenterInDb({ companyId: companyA, requestedCostCenterId: ccInactive }),
    ).rejects.toMatchObject({ statusCode: 409 });

    await expect(
      validateExplicitCostCenterInDb({ companyId: companyA, requestedCostCenterId: ccOtherCo }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});
