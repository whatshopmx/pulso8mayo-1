/**
 * INV-05 — Verificación V2 en Neon PostgreSQL real (esquema efímero aislado).
 *
 * Comprueba sobre Postgres real:
 * 1. Capturar parámetros PAR/min-max distintos por sucursal (Sucursal A vs Sucursal B)
 *    para el mismo insumo, con auditoría `AUD-02` atómica.
 * 2. Leer parámetros por sucursal respetando aislamiento multi-tenant (Empresa B -> 404).
 * 3. Efecto visible inmediato en `InventoryReportsService.getParLevelReport`:
 *    - Mismo stock (8 KG): en Sucursal A (`min=15, par=25`) → `BELOW_MIN`, `suggestedOrderQty=17`,
 *      `configSource='BRANCH'`; en Sucursal B (`min=2, max=5`) → `ABOVE_MAX`, `suggestedOrderQty=0`.
 *    - Faltante con stock 0 (insumo sin lotes ni movimientos pero con PAR configurado en Sucursal A)
 *      aparece visible en el reporte como `BELOW_MIN` con `currentStock=0` y `suggestedOrderQty=20`.
 *    - Cambiar parámetro en Sucursal A (`min=5, par=8`) cambia inmediatamente el estado a `OK`
 *      y `suggestedOrderQty=0`.
 * 4. Snapshots por sucursal (`INV-04`): congelar período en Sucursal A se consulta por
 *    alcance de sucursal sin mezclar con Sucursal B.
 */
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import * as schema from "@/lib/db/schema";
import {
  branches,
  companies,
  inventoryAuditLog,
  inventoryBatches,
  inventoryItems,
  inventoryMovements,
  users,
} from "@/lib/db/schema";

const dbState = vi.hoisted(() => ({
  db: null as unknown as ReturnType<typeof drizzle<typeof schema>>,
}));

vi.mock("@/lib/db", () => ({
  get db() {
    return dbState.db;
  },
}));

import {
  listBranchParConfigs,
  upsertBranchParConfig,
} from "@/lib/services/branch-par-config-service";
import { InventoryReportsService } from "@/lib/services/inventory-reports-service";
import {
  freezeInventoryPeriodSnapshot,
  getFrozenInventoryPeriodSnapshot,
} from "@/lib/services/inventory-period-snapshot-service";

const TEST_DB_URL = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
const describeDb = TEST_DB_URL ? describe : describe.skip;

describeDb("INV-05 — PAR/min-max por sucursal, efecto en reporte y snapshots (V2 Neon)", () => {
  let pool: Pool;
  let testDb: ReturnType<typeof drizzle<typeof schema>>;

  const suffix = crypto.randomBytes(4).toString("hex");
  const namespace = `inv05_${suffix}`;
  let schemaCreated = false;

  const companyA = crypto.randomUUID();
  const companyB = crypto.randomUUID();
  const branchA = crypto.randomUUID();
  const branchB = crypto.randomUUID();
  const itemStocked = crypto.randomUUID();
  const itemZeroStock = crypto.randomUUID();
  const adminA = `inv05-adm-${suffix}`;

  beforeAll(async () => {
    const setupPool = new Pool({ connectionString: TEST_DB_URL, max: 2 });
    try {
      await setupPool.query(`CREATE SCHEMA "${namespace}"`);
      schemaCreated = true;
      const tablesToClone = [
        "companies",
        "branches",
        "users",
        "inventory_items",
        "inventory_batches",
        "inventory_movements",
        "inventory_audit_log",
        "workflow_templates",
        "workflow_instances",
      ];
      for (const t of tablesToClone) {
        await setupPool.query(
          `CREATE TABLE "${namespace}"."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES)`,
        );
      }

      const client = await setupPool.connect();
      try {
        await client.query(`SET search_path TO "${namespace}", public`);
        for (const file of [
          "drizzle/0171_inv04_inventory_period_snapshots.sql",
          "drizzle/0172_inv05_branch_inventory_par.sql",
        ]) {
          const migSql = readFileSync(file, "utf8");
          for (const stmt of migSql.split("--> statement-breakpoint")) {
            const trimmed = stmt.trim();
            if (trimmed) await client.query(trimmed);
          }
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
      { id: companyA, name: `INV05 Co A ${suffix}` },
      { id: companyB, name: `INV05 Co B ${suffix}` },
    ]);
    await testDb.insert(branches).values([
      { id: branchA, companyId: companyA, name: `Suc A ${suffix}` },
      { id: branchB, companyId: companyA, name: `Suc B ${suffix}` },
    ]);
    await testDb.insert(users).values({
      id: adminA,
      email: `${adminA}@test.local`,
      name: "Admin INV05",
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
      role: "ADMIN",
      companyId: companyA,
      active: true,
    });
    await testDb.insert(inventoryItems).values([
      {
        id: itemStocked,
        companyId: companyA,
        name: "Queso Oaxaca",
        sku: `QOX-${suffix}`,
        unit: "KG",
        category: "DAIRY",
        minLevel: 3, // default global
        maxLevel: 10,
        lastCost: 14000,
        averageCost: 14000,
        active: true,
      },
      {
        id: itemZeroStock,
        companyId: companyA,
        name: "Aguacate Hass",
        sku: `AGU-${suffix}`,
        unit: "KG",
        category: "PRODUCE",
        minLevel: 0,
        lastCost: 9000,
        averageCost: 9000,
        active: true,
      },
    ]);

    // Mismo stock (8 KG) en Sucursal A y Sucursal B para itemStocked; 0 lotes para itemZeroStock
    await testDb.insert(inventoryBatches).values([
      {
        itemId: itemStocked,
        branchId: branchA,
        initialQuantity: "8",
        currentQuantity: "8",
        status: "AVAILABLE",
        lotNumber: "LOT-A",
      },
      {
        itemId: itemStocked,
        branchId: branchB,
        initialQuantity: "8",
        currentQuantity: "8",
        status: "AVAILABLE",
        lotNumber: "LOT-B",
      },
    ]);
    await testDb.insert(inventoryMovements).values({
      branchId: branchA,
      itemId: itemStocked,
      type: "USAGE",
      quantityChange: "-5",
      reason: "consumo A",
      performedBy: adminA,
      timestamp: new Date("2026-11-10T12:00:00Z"),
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

  it("captura PAR/min-max por sucursal, demuestra efecto en reporte (faltantes, cambios y alcance) y snapshots", async () => {
    // 1. Capturar parámetros distintos por sucursal
    await upsertBranchParConfig({
      companyId: companyA,
      branchId: branchA,
      itemId: itemStocked,
      minLevel: 15,
      maxLevel: 40,
      parLevel: 25,
      actorId: adminA,
    });
    await upsertBranchParConfig({
      companyId: companyA,
      branchId: branchA,
      itemId: itemZeroStock,
      minLevel: 12,
      maxLevel: 30,
      parLevel: 20,
      actorId: adminA,
    });
    await upsertBranchParConfig({
      companyId: companyA,
      branchId: branchB,
      itemId: itemStocked,
      minLevel: 2,
      maxLevel: 5,
      parLevel: 4,
      actorId: adminA,
    });

    // 2. Lectura por sucursal y aislamiento multi-tenant (Empresa B -> 404)
    const configsA = await listBranchParConfigs({ companyId: companyA, branchId: branchA });
    expect(configsA).toHaveLength(2);
    await expect(
      listBranchParConfigs({ companyId: companyB, branchId: branchA }),
    ).rejects.toMatchObject({ statusCode: 404 });

    // 3. Efecto visible en reporte por sucursal
    const reportA = await InventoryReportsService.getParLevelReport(branchA);
    expect(reportA.belowParCount).toBe(2);
    const rowAStocked = reportA.rows.find((r) => r.itemId === itemStocked)!;
    expect(rowAStocked).toMatchObject({
      currentStock: 8,
      minLevel: 15,
      maxLevel: 40,
      parLevel: 25,
      suggestedOrderQty: 17,
      status: "BELOW_MIN",
      configSource: "BRANCH",
    });
    // Faltante con stock 0 aparece visible en el reporte
    const rowAZero = reportA.rows.find((r) => r.itemId === itemZeroStock)!;
    expect(rowAZero).toMatchObject({
      currentStock: 0,
      minLevel: 12,
      parLevel: 20,
      suggestedOrderQty: 20,
      status: "BELOW_MIN",
      configSource: "BRANCH",
    });

    // Sucursal B con el mismo stock (8 KG) refleja su propio alcance (ABOVE_MAX)
    const reportB = await InventoryReportsService.getParLevelReport(branchB);
    expect(reportB.belowParCount).toBe(0);
    const rowBStocked = reportB.rows.find((r) => r.itemId === itemStocked)!;
    expect(rowBStocked).toMatchObject({
      currentStock: 8,
      minLevel: 2,
      maxLevel: 5,
      suggestedOrderQty: 0,
      status: "ABOVE_MAX",
      configSource: "BRANCH",
    });

    // 4. Cambiar parámetros en Sucursal A tiene efecto inmediato en el reporte
    await upsertBranchParConfig({
      companyId: companyA,
      branchId: branchA,
      itemId: itemStocked,
      minLevel: 5,
      maxLevel: 15,
      parLevel: 8,
      actorId: adminA,
      reason: "Ajuste por temporada baja",
    });
    const reportAAfter = await InventoryReportsService.getParLevelReport(branchA);
    const rowAUpdated = reportAAfter.rows.find((r) => r.itemId === itemStocked)!;
    expect(rowAUpdated).toMatchObject({
      currentStock: 8,
      minLevel: 5,
      parLevel: 8,
      suggestedOrderQty: 0,
      status: "OK",
      configSource: "BRANCH",
    });

    // 5. Snapshot congelado por sucursal: Sucursal A tiene su snapshot; Sucursal B no
    const snapA = await freezeInventoryPeriodSnapshot({
      companyId: companyA,
      branchId: branchA,
      periodStart: "2026-11-01",
      periodEnd: "2026-11-15",
      actorId: adminA,
      actorRole: "ADMIN",
    });
    expect(snapA.usageCostCents).toBe(70000); // 5 KG * 14,000c
    const readA = await getFrozenInventoryPeriodSnapshot({
      companyId: companyA,
      branchId: branchA,
      periodStart: "2026-11-01",
      periodEnd: "2026-11-15",
    });
    const readB = await getFrozenInventoryPeriodSnapshot({
      companyId: companyA,
      branchId: branchB,
      periodStart: "2026-11-01",
      periodEnd: "2026-11-15",
    });
    expect(readA?.id).toBe(snapA.id);
    expect(readB).toBeNull();

    // Auditoría AUD-02 registrada para las capturas/actualizaciones de PAR
    const audits = await testDb
      .select()
      .from(inventoryAuditLog)
      .where(eq(inventoryAuditLog.branchId, branchA));
    expect(audits.length).toBeGreaterThanOrEqual(4);
  });
});
