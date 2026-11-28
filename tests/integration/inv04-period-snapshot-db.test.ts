/**
 * INV-04 — Verificación V2 en Neon PostgreSQL real (esquema efímero aislado).
 *
 * Comprueba sobre Postgres real:
 * 1. Bloqueo de cierre (409) si existe un conteo físico COMPLETED con
 *    `adjustmentsStatus = 'PENDING'` dentro del período (dependencia INV-03).
 * 2. Cierre exitoso crea `v1` (`ACTIVE`) con fuentes (`sources`), líneas por ítem
 *    con unidad y costo congelados (`itemLines`), varianza, `wastePercentBps`,
 *    huella SHA-256 y auditoría `AUD-02` en la misma transacción.
 * 3. Repetir cierre sobre período activo devuelve `409 Conflict`.
 * 4. Inmutabilidad histórica: modificar `inventory_items.last_cost` y
 *    `average_cost` (x10) después del cierre NO altera en nada la lectura histórica
 *    de `getFrozenInventoryPeriodSnapshot`.
 * 5. Reglas de reapertura: `GERENTE` -> 403, motivo corto -> 400, `ADMIN` con
 *    motivo >= 10 chars marca `v1` como `SUPERSEDED` (conservando historia) + `AUD-02`.
 * 6. Nuevo cierre crea `v2` (`ACTIVE`) preservando `v1` en el historial de versiones.
 * 7. Aislamiento multi-tenant: empresa B no ve snapshots de empresa A.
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
  workflowInstances,
  workflowTemplates,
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
  freezeInventoryPeriodSnapshot,
  getFrozenInventoryPeriodSnapshot,
  listInventoryPeriodSnapshotVersions,
  reopenInventoryPeriodSnapshot,
} from "@/lib/services/inventory-period-snapshot-service";

const TEST_DB_URL = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
const describeDb = TEST_DB_URL ? describe : describe.skip;

describeDb("INV-04 — Snapshot congelado de costo y varianza del período (V2 Neon)", () => {
  let pool: Pool;
  let testDb: ReturnType<typeof drizzle<typeof schema>>;

  const suffix = crypto.randomBytes(4).toString("hex");
  const namespace = `inv04_${suffix}`;
  let schemaCreated = false;

  const companyA = crypto.randomUUID();
  const companyB = crypto.randomUUID();
  const branchA = crypto.randomUUID();
  const itemA = crypto.randomUUID();
  const batchA = crypto.randomUUID();
  const templateId = crypto.randomUUID();
  const gerenteA = `inv04-ger-${suffix}`;
  const adminA = `inv04-adm-${suffix}`;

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

      // Aplicar migración candidata 0171 dentro del esquema efímero (sin tocar public).
      const migSql = readFileSync("drizzle/0171_inv04_inventory_period_snapshots.sql", "utf8");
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
      { id: companyA, name: `INV04 Co A ${suffix}`, costingMethod: "AVERAGE_COST" },
      { id: companyB, name: `INV04 Co B ${suffix}` },
    ]);
    await testDb.insert(branches).values({
      id: branchA,
      companyId: companyA,
      name: `Suc INV04 ${suffix}`,
      costingMethod: "AVERAGE_COST",
    });
    await testDb.insert(users).values([
      {
        id: gerenteA,
        email: `${gerenteA}@test.local`,
        name: "Gerente INV04",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
        role: "GERENTE",
        companyId: companyA,
        branchId: branchA,
        active: true,
      },
      {
        id: adminA,
        email: `${adminA}@test.local`,
        name: "Admin INV04",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
        role: "ADMIN",
        companyId: companyA,
        active: true,
      },
    ]);
    await testDb.insert(inventoryItems).values({
      id: itemA,
      companyId: companyA,
      name: "Filete de Res",
      sku: `RES-${suffix}`,
      unit: "KG",
      category: "PROTEINS",
      lastCost: 22000,
      averageCost: 20000,
    });
    await testDb.insert(inventoryBatches).values({
      id: batchA,
      itemId: itemA,
      branchId: branchA,
      initialQuantity: "50",
      currentQuantity: "40",
      status: "AVAILABLE",
      lotNumber: "LOT-RES-1",
    });
    await testDb.insert(workflowTemplates).values({
      id: templateId,
      companyId: companyA,
      name: "Conteo de Inventario",
      category: "INVENTORY",
      steps: [],
      isActive: true,
    });

    // Movimientos del período 2026-11-01..2026-11-15
    await testDb.insert(inventoryMovements).values([
      {
        branchId: branchA,
        itemId: itemA,
        batchId: batchA,
        type: "USAGE",
        quantityChange: "-10",
        reason: "consumo ventas",
        performedBy: gerenteA,
        timestamp: new Date("2026-11-05T14:00:00Z"),
      },
      {
        branchId: branchA,
        itemId: itemA,
        batchId: batchA,
        type: "WASTE",
        quantityChange: "-1",
        reason: "merma cocción",
        performedBy: gerenteA,
        timestamp: new Date("2026-11-08T16:00:00Z"),
      },
      {
        branchId: branchA,
        itemId: itemA,
        batchId: batchA,
        type: "ADJUSTMENT",
        quantityChange: "-0.5",
        reason: "ajuste conteo físico",
        performedBy: adminA,
        timestamp: new Date("2026-11-14T20:00:00Z"),
      },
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

  it("bloquea cierre con conteo PENDING, congela v1 inmutable ante cambio de costo actual, y versiona reapertura → v2", async () => {
    const periodStart = "2026-11-01";
    const periodEnd = "2026-11-15";

    // 1. Conteo COMPLETED pero con adjustmentsStatus = PENDING bloquea el cierre (409)
    const countId = crypto.randomUUID();
    await testDb.insert(workflowInstances).values({
      id: countId,
      workflowTemplateId: templateId,
      branchId: branchA,
      assigneeId: gerenteA,
      status: "COMPLETED",
      completedAt: new Date("2026-11-14T19:00:00Z"),
      data: { adjustmentsStatus: "PENDING" },
    });

    await expect(
      freezeInventoryPeriodSnapshot({
        companyId: companyA,
        branchId: branchA,
        periodStart,
        periodEnd,
        actorId: gerenteA,
        actorRole: "GERENTE",
      }),
    ).rejects.toMatchObject({ statusCode: 409 });

    // Aprobar el conteo (APPLIED) destraba el cierre
    await testDb
      .update(workflowInstances)
      .set({ data: { adjustmentsStatus: "APPLIED" } })
      .where(eq(workflowInstances.id, countId));

    // 2. Cierre v1 exitoso
    const v1 = await freezeInventoryPeriodSnapshot({
      companyId: companyA,
      branchId: branchA,
      periodStart,
      periodEnd,
      actorId: gerenteA,
      actorRole: "GERENTE",
      closeReason: "Cierre quincenal verificado",
    });

    expect(v1.version).toBe(1);
    expect(v1.status).toBe("ACTIVE");
    expect(v1.costingMethod).toBe("AVERAGE_COST");
    // 10 KG * 20,000c = 200,000c; 1 KG merma = 20,000c; -0.5 KG adj = -10,000c; variance = 30,000c
    expect(v1.usageCostCents).toBe(200000);
    expect(v1.wasteCostCents).toBe(20000);
    expect(v1.adjustmentCostCents).toBe(-10000);
    expect(v1.varianceCostCents).toBe(30000);
    expect(v1.wastePercentBps).toBe(909); // 20000 / 220000 = 9.09%
    expect(v1.sources.stockCountInstanceIds).toEqual([countId]);
    expect(v1.itemLines[0]).toMatchObject({
      itemId: itemA,
      unit: "KG",
      unitCostCents: 20000,
      costSource: "AVERAGE_COST",
    });

    // 3. Cierre duplicado -> 409
    await expect(
      freezeInventoryPeriodSnapshot({
        companyId: companyA,
        branchId: branchA,
        periodStart,
        periodEnd,
        actorId: adminA,
        actorRole: "ADMIN",
      }),
    ).rejects.toMatchObject({ statusCode: 409 });

    // 4. Inmutabilidad histórica: subir costo actual del catálogo x10 NO altera la lectura histórica
    await testDb
      .update(inventoryItems)
      .set({ lastCost: 220000, averageCost: 200000 })
      .where(eq(inventoryItems.id, itemA));

    const readV1 = await getFrozenInventoryPeriodSnapshot({
      companyId: companyA,
      branchId: branchA,
      periodStart,
      periodEnd,
    });
    expect(readV1).not.toBeNull();
    expect(readV1!.usageCostCents).toBe(200000);
    expect(readV1!.wasteCostCents).toBe(20000);
    expect(readV1!.varianceCostCents).toBe(30000);
    expect(readV1!.itemLines[0].unitCostCents).toBe(20000);
    expect(readV1!.fingerprint).toBe(v1.fingerprint);

    // 5. Aislamiento multi-tenant: empresa B recibe null
    const crossTenant = await getFrozenInventoryPeriodSnapshot({
      companyId: companyB,
      branchId: branchA,
      periodStart,
      periodEnd,
    });
    expect(crossTenant).toBeNull();

    // 6. Reglas de reapertura: GERENTE -> 403, motivo corto -> 400, ADMIN -> SUPERSEDED
    await expect(
      reopenInventoryPeriodSnapshot({
        companyId: companyA,
        branchId: branchA,
        periodStart,
        periodEnd,
        actorId: gerenteA,
        actorRole: "GERENTE",
        reason: "Intento sin autoridad suficiente",
      }),
    ).rejects.toMatchObject({ statusCode: 403 });

    await expect(
      reopenInventoryPeriodSnapshot({
        companyId: companyA,
        branchId: branchA,
        periodStart,
        periodEnd,
        actorId: adminA,
        actorRole: "ADMIN",
        reason: "corto",
      }),
    ).rejects.toMatchObject({ statusCode: 400 });

    const reopenedV1 = await reopenInventoryPeriodSnapshot({
      companyId: companyA,
      branchId: branchA,
      periodStart,
      periodEnd,
      actorId: adminA,
      actorRole: "ADMIN",
      reason: "Ajuste de costo por nota de crédito de proveedor",
    });
    expect(reopenedV1.status).toBe("SUPERSEDED");
    expect(reopenedV1.reopenedBy).toBe(adminA);

    // 7. Nuevo cierre genera v2 preservando v1 en historial
    const v2 = await freezeInventoryPeriodSnapshot({
      companyId: companyA,
      branchId: branchA,
      periodStart,
      periodEnd,
      actorId: adminA,
      actorRole: "ADMIN",
      closeReason: "Recierre tras corrección de costo",
    });
    expect(v2.version).toBe(2);
    expect(v2.status).toBe("ACTIVE");
    expect(v2.usageCostCents).toBe(2000000); // refleja el nuevo costo 200,000c/KG en v2

    const versions = await listInventoryPeriodSnapshotVersions({
      companyId: companyA,
      branchId: branchA,
      periodStart,
      periodEnd,
    });
    expect(versions.map((v) => ({ version: v.version, status: v.status, usageCostCents: v.usageCostCents }))).toEqual([
      { version: 2, status: "ACTIVE", usageCostCents: 2000000 },
      { version: 1, status: "SUPERSEDED", usageCostCents: 200000 },
    ]);

    // Auditoría AUD-02 registró cierre v1, reapertura v1 y cierre v2
    const audits = await testDb
      .select()
      .from(inventoryAuditLog)
      .where(eq(inventoryAuditLog.branchId, branchA));
    expect(audits.length).toBeGreaterThanOrEqual(3);
  });
});
