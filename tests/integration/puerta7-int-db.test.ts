/**
 * INT-01, INT-02 (5 fuentes) & INT-03 — Verificación V2 en Neon PostgreSQL real
 * (esquema efímero aislado con migración candidata 0180).
 */
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "@/lib/db/schema";
import { branches, companies, recipes, users } from "@/lib/db/schema";

const dbState = vi.hoisted(() => ({
  db: null as unknown as ReturnType<typeof drizzle<typeof schema>>,
}));

vi.mock("@/lib/db", () => ({
  get db() {
    return dbState.db;
  },
}));

import {
  resolveChannelSkuMappingAtDate,
  upsertChannelSkuMapping,
} from "@/lib/services/channel-mapping-service";
import {
  evaluateCutToDepositChain,
  importChannelBatch,
  voidChannelImportBatch,
} from "@/lib/services/channel-import-service";

const TEST_DB_URL = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
const describeDb = TEST_DB_URL ? describe : describe.skip;

describeDb("INT-01, INT-02 (pos/uber/rappi/didi/otros) & INT-03 (V2 Neon PostgreSQL real)", () => {
  let pool: Pool;
  let testDb: ReturnType<typeof drizzle<typeof schema>>;

  const suffix = crypto.randomBytes(4).toString("hex");
  const namespace = `f73_${suffix}`;
  let schemaCreated = false;

  const companyA = crypto.randomUUID();
  const branchA = crypto.randomUUID();
  const recipe1 = crypto.randomUUID();
  const recipe2 = crypto.randomUUID();
  const adminA = `f73-adm-${suffix}`;

  beforeAll(async () => {
    const setupPool = new Pool({ connectionString: TEST_DB_URL, max: 2 });
    try {
      await setupPool.query(`CREATE SCHEMA "${namespace}"`);
      schemaCreated = true;
      for (const t of ["companies", "branches", "users", "inventory_items", "recipes"]) {
        await setupPool.query(
          `CREATE TABLE "${namespace}"."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES)`,
        );
      }

      const migSql = readFileSync("drizzle/0180_int01_int02_channel_integrations.sql", "utf8");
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
    await testDb.insert(companies).values({ id: companyA, name: `F73 Co A ${suffix}` });
    await testDb.insert(branches).values({ id: branchA, companyId: companyA, name: `Suc F73 ${suffix}` });
    await testDb.insert(users).values({
      id: adminA,
      email: `${adminA}@test.local`,
      name: "Admin F73",
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
      role: "ADMIN",
      companyId: companyA,
      active: true,
    });
    await testDb.insert(recipes).values([
      { id: recipe1, companyId: companyA, name: "Hamburguesa Clásica v1" },
      { id: recipe2, companyId: companyA, name: "Hamburguesa Clásica v2" },
    ]);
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

  it("INT-01: versiona mapeo sin remapear históricos y marca SKU ambiguo como PENDING_AMBIGUOUS", async () => {
    const v1 = await upsertChannelSkuMapping({
      companyId: companyA,
      source: "uber",
      channel: "UBER_EATS",
      externalProductCode: "UB-BURGER-1",
      recipeId: recipe1,
      effectiveFrom: new Date("2026-11-01T00:00:00Z"),
      actorId: adminA,
    });
    expect(v1.version).toBe(1);
    expect(v1.status).toBe("ACTIVE");

    const v2 = await upsertChannelSkuMapping({
      companyId: companyA,
      source: "uber",
      channel: "UBER_EATS",
      externalProductCode: "UB-BURGER-1",
      recipeId: recipe2,
      effectiveFrom: new Date("2026-11-15T00:00:00Z"),
      actorId: adminA,
    });
    expect(v2.version).toBe(2);
    expect(v2.status).toBe("ACTIVE");

    // Consumo histórico del 10-nov sigue resolviendo a v1 (recipe1); 20-nov resuelve a v2 (recipe2)
    const hist = await resolveChannelSkuMappingAtDate({
      companyId: companyA,
      source: "uber",
      channel: "UBER_EATS",
      externalProductCode: "UB-BURGER-1",
      atDate: new Date("2026-11-10T12:00:00Z"),
    });
    const current = await resolveChannelSkuMappingAtDate({
      companyId: companyA,
      source: "uber",
      channel: "UBER_EATS",
      externalProductCode: "UB-BURGER-1",
      atDate: new Date("2026-11-20T12:00:00Z"),
    });
    expect(hist?.version).toBe(1);
    expect(hist?.recipeId).toBe(recipe1);
    expect(current?.version).toBe(2);
    expect(current?.recipeId).toBe(recipe2);

    // SKU ambiguo queda pendiente sin asignar receta
    const ambig = await upsertChannelSkuMapping({
      companyId: companyA,
      source: "rappi",
      channel: "RAPPI",
      externalProductCode: "RP-COMBO-AMBIG",
      isAmbiguous: true,
      effectiveFrom: new Date("2026-11-01T00:00:00Z"),
      actorId: adminA,
    });
    expect(ambig.status).toBe("PENDING_AMBIGUOUS");
    expect(ambig.recipeId).toBeNull();
  });

  it("INT-02 (5 fuentes) & INT-03: importa, repite sin duplicar, anula/corrige con errores por fila y concilia corte→depósito", async () => {
    for (const source of ["pos", "uber", "rappi", "didi", "otros"] as const) {
      const first = await importChannelBatch({
        companyId: companyA,
        branchId: branchA,
        source,
        importKey: `${source}:2026-11-28`,
        fileName: `${source}-2026-11-28.csv`,
        fileContent: `src=${source},v1`,
        importedBy: adminA,
        rows: [
          {
            rowNumber: 1,
            externalOrderId: `${source}-ord-1`,
            businessDate: "2026-11-28",
            externalProductCode: "SKU-OK",
            quantity: 2,
            grossCents: 50_000,
            commissionCents: 10_000,
          },
          {
            rowNumber: 2,
            externalOrderId: "",
            businessDate: "fecha-mala",
            externalProductCode: "SKU-ERR",
            quantity: -1,
            grossCents: 0,
          },
        ],
      });
      expect(first.created).toBe(true);
      expect(first.batch.status).toBe("PARTIAL_ERROR");
      expect(first.batch.validRowCount).toBe(1);
      expect(first.batch.errorRowCount).toBe(1);

      // Repetir no duplica
      const repeat = await importChannelBatch({
        companyId: companyA,
        branchId: branchA,
        source,
        importKey: `${source}:2026-11-28`,
        fileName: `${source}-2026-11-28.csv`,
        fileContent: `src=${source},v1`,
        importedBy: adminA,
        rows: [],
      });
      expect(repeat.created).toBe(false);
      expect(repeat.batch.id).toBe(first.batch.id);

      // Anular y corregir -> revision 2 IMPORTED limpia
      await voidChannelImportBatch({
        companyId: companyA,
        batchId: first.batch.id,
        actorId: adminA,
        reason: "Archivo corregido sin fila dañada",
      });
      const corrected = await importChannelBatch({
        companyId: companyA,
        branchId: branchA,
        source,
        importKey: `${source}:2026-11-28`,
        fileName: `${source}-2026-11-28-v2.csv`,
        fileContent: `src=${source},v2`,
        importedBy: adminA,
        rows: [
          {
            rowNumber: 1,
            externalOrderId: `${source}-ord-1`,
            businessDate: "2026-11-28",
            externalProductCode: "SKU-OK",
            quantity: 2,
            grossCents: 50_000,
            commissionCents: 10_000,
          },
        ],
      });
      expect(corrected.created).toBe(true);
      expect(corrected.batch.revision).toBe(2);
      expect(corrected.batch.status).toBe("IMPORTED");

      // INT-03: cadena corte → mix → settlement → depósito con identidad propia
      const chain = evaluateCutToDepositChain({
        cut: { id: `cut-${source}`, businessDate: "2026-11-28", grossSalesCents: 50_000 },
        mix: {
          batchId: corrected.batch.id,
          businessDate: "2026-11-28",
          grossCents: 50_000,
          revision: corrected.batch.revision,
        },
        settlement: {
          id: `set-${source}`,
          settlementDate: "2026-11-29",
          grossCents: 50_000,
          commissionCents: 10_000,
          netCents: 40_000,
        },
        candidateDeposits: [{ id: `dep-${source}`, depositDate: "2026-11-30", amountCents: 40_000 }],
      });
      expect(chain.status).toBe("RECONCILED");
      expect(chain.stages.mixBatchId).toBe(corrected.batch.id);
    }
  });
});
