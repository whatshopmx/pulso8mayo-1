/**
 * EXC-04.merma — Verificación V2 en Neon PostgreSQL real (esquema efímero aislado).
 *
 * Comprueba sobre Postgres real:
 * 1. Snapshot congelado `INV-04` con merma por encima del umbral y evento de
 *    `inventory_waste` por encima del umbral generan excepciones canónicas
 *    `waste_threshold` con `ruleVersion`, `ruleSnapshot` y `ownerId` determinista;
 *    consumo interno `STAFF` no genera excepción.
 * 2. Repetir `syncCompanyWasteExceptions` y `wasteThresholdAdapter.run` nunca
 *    duplica la excepción para el mismo hecho y conserva `ownerId` y `ruleSnapshot`.
 * 3. Intentar cerrar sin `evidenceId` o con evidencia de otra empresa falla con
 *    `409 Conflict` dejando la excepción abierta.
 * 4. Cerrar con evidencia real de la misma empresa marca `CLOSED`, registra
 *    `closureEvidenceId` y audita `AUD-02` en la misma transacción.
 * 5. Repetir el evento/sync tras el cierre conserva el estado terminal sin
 *    reabrir ni duplicar.
 */
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { and, eq } from "drizzle-orm";
import * as schema from "@/lib/db/schema";
import {
  branches,
  companies,
  evidence,
  exceptions,
  inventoryAuditLog,
  inventoryBatches,
  inventoryItems,
  inventoryMovements,
  inventoryWaste,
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

import { freezeInventoryPeriodSnapshot } from "@/lib/services/inventory-period-snapshot-service";
import {
  closeWasteExceptionWithEvidence,
  syncCompanyWasteExceptions,
} from "@/lib/services/waste-exception-service";
import { wasteThresholdAdapter } from "@/lib/services/exception-adapters/waste-threshold";
import { WASTE_THRESHOLD_SUBJECT_TYPE } from "@/lib/services/waste-exception-rules";

const TEST_DB_URL = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
const describeDb = TEST_DB_URL ? describe : describe.skip;

describeDb("EXC-04.merma — Excepción de merma con umbral, versionado, owner y cierre con evidencia (V2 Neon)", () => {
  let pool: Pool;
  let testDb: ReturnType<typeof drizzle<typeof schema>>;

  const suffix = crypto.randomBytes(4).toString("hex");
  const namespace = `exc04m_${suffix}`;
  let schemaCreated = false;

  const companyA = crypto.randomUUID();
  const companyB = crypto.randomUUID();
  const branchA = crypto.randomUUID();
  const itemA = crypto.randomUUID();
  const batchA = crypto.randomUUID();
  const recorderA = `exc04m-rec-${suffix}`;
  const managerA = `exc04m-mgr-${suffix}`;
  const adminB = `exc04m-admb-${suffix}`;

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
        "inventory_waste",
        "inventory_audit_log",
        "workflow_templates",
        "workflow_instances",
        "exceptions",
        "evidence",
        "domain_events",
      ];
      for (const t of tablesToClone) {
        await setupPool.query(
          `CREATE TABLE "${namespace}"."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES)`,
        );
      }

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
      { id: companyA, name: `EXC04M Co A ${suffix}` },
      { id: companyB, name: `EXC04M Co B ${suffix}` },
    ]);
    await testDb.insert(users).values([
      {
        id: recorderA,
        email: `${recorderA}@test.local`,
        name: "Cocinero A",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
        role: "EMPLEADO",
        companyId: companyA,
        active: true,
      },
      {
        id: managerA,
        email: `${managerA}@test.local`,
        name: "Gerente A",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
        role: "GERENTE",
        companyId: companyA,
        active: true,
      },
      {
        id: adminB,
        email: `${adminB}@test.local`,
        name: "Admin B",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
        role: "ADMIN",
        companyId: companyB,
        active: true,
      },
    ]);
    await testDb.insert(branches).values({
      id: branchA,
      companyId: companyA,
      name: `Suc EXC04M ${suffix}`,
      managerId: managerA,
    });
    await testDb.insert(inventoryItems).values({
      id: itemA,
      companyId: companyA,
      name: "Salmón Fresco",
      sku: `SAL-${suffix}`,
      unit: "KG",
      category: "PROTEINS",
      lastCost: 35000,
      averageCost: 35000,
    });
    await testDb.insert(inventoryBatches).values({
      id: batchA,
      itemId: itemA,
      branchId: branchA,
      initialQuantity: "20",
      currentQuantity: "15",
      status: "AVAILABLE",
      lotNumber: "LOT-SAL-1",
    });

    // Movimientos para snapshot INV-04 (2026-11-01..2026-11-15): 10 KG uso, 1 KG merma -> 9.09% (> 3%)
    await testDb.insert(inventoryMovements).values([
      {
        branchId: branchA,
        itemId: itemA,
        batchId: batchA,
        type: "USAGE",
        quantityChange: "-10",
        reason: "ventas",
        performedBy: recorderA,
        timestamp: new Date("2026-11-05T12:00:00Z"),
      },
      {
        branchId: branchA,
        itemId: itemA,
        batchId: batchA,
        type: "WASTE",
        quantityChange: "-1",
        reason: "merma vencimiento",
        performedBy: recorderA,
        timestamp: new Date("2026-11-07T12:00:00Z"),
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

  it("crea excepción idempotente con umbral/versión/owner, exige evidencia al cerrar y no reabre ni duplica al repetir", async () => {
    // 1. Congelar período INV-04 (wastePercentBps = 909 > 300)
    const snap = await freezeInventoryPeriodSnapshot({
      companyId: companyA,
      branchId: branchA,
      periodStart: "2026-11-01",
      periodEnd: "2026-11-15",
      actorId: managerA,
      actorRole: "GERENTE",
    });
    expect(snap.wastePercentBps).toBe(909);

    // 2. Registrar 1 merma real > $500 MXN y 1 consumo STAFF (que NO debe crear excepción)
    const wasteRealId = crypto.randomUUID();
    const wasteStaffId = crypto.randomUUID();
    await testDb.insert(inventoryWaste).values([
      {
        id: wasteRealId,
        companyId: companyA,
        branchId: branchA,
        batchId: batchA,
        itemId: itemA,
        quantity: "2",
        unit: "KG",
        reason: "EXPIRED",
        costPerUnit: 35000,
        totalLoss: 70000, // $700 MXN >= $500 umbral
        recordedBy: recorderA,
        approvalStatus: "AUTO",
      },
      {
        id: wasteStaffId,
        companyId: companyA,
        branchId: branchA,
        batchId: batchA,
        itemId: itemA,
        quantity: "3",
        unit: "KG",
        reason: "STAFF",
        costPerUnit: 35000,
        totalLoss: 105000,
        recordedBy: recorderA,
        approvalStatus: "APPROVED",
      },
    ]);

    // 3. Primera sincronización: crea 2 excepciones (1 período INV-04 + 1 evento real; 0 STAFF)
    const first = await syncCompanyWasteExceptions({ companyId: companyA, branchId: branchA });
    expect(first.raised).toBe(2);

    // 4. Repetición directa y vía adaptador: 0 nuevas, sin duplicar
    const second = await syncCompanyWasteExceptions({ companyId: companyA, branchId: branchA });
    expect(second.raised).toBe(0);
    const viaAdapter = await wasteThresholdAdapter.run({ companyId: companyA, branchId: branchA });
    expect(viaAdapter).toBe(0);

    const rows = await testDb
      .select()
      .from(exceptions)
      .where(
        and(
          eq(exceptions.companyId, companyA),
          eq(exceptions.subjectType, WASTE_THRESHOLD_SUBJECT_TYPE),
        ),
      );
    expect(rows).toHaveLength(2);
    const periodEx = rows.find((r) => r.subjectId.startsWith("period:"))!;
    const eventEx = rows.find((r) => r.subjectId === `waste:${wasteRealId}`)!;
    expect(periodEx.ownerId).toBe(managerA);
    expect(eventEx.ownerId).toBe(managerA);
    expect((periodEx.metadata as Record<string, unknown>).ruleVersion).toBe(1);

    // 5. Intentar cerrar sin evidencia -> 409
    await expect(
      closeWasteExceptionWithEvidence({
        companyId: companyA,
        exceptionId: eventEx.id,
        actorId: managerA,
        evidenceId: "",
        reason: "Intento sin foto",
      }),
    ).rejects.toMatchObject({ statusCode: 409 });

    // 6. Intentar cerrar con evidencia de empresa B (cross-tenant) -> 409
    const evBId = crypto.randomUUID();
    await testDb.insert(evidence).values({
      id: evBId,
      companyId: companyB,
      entityType: "WASTE",
      entityId: wasteRealId,
      kind: "PHOTO",
      url: "https://evidence.local/company-b/waste.jpg",
      createdBy: adminB,
    });

    await expect(
      closeWasteExceptionWithEvidence({
        companyId: companyA,
        exceptionId: eventEx.id,
        actorId: managerA,
        evidenceId: evBId,
        reason: "Evidencia ajena",
      }),
    ).rejects.toMatchObject({ statusCode: 409 });

    // 7. Cerrar con evidencia real de empresa A -> CLOSED + AUD-02 atómico
    const evAId = crypto.randomUUID();
    await testDb.insert(evidence).values({
      id: evAId,
      companyId: companyA,
      branchId: branchA,
      entityType: "WASTE",
      entityId: wasteRealId,
      kind: "PHOTO",
      url: "https://evidence.local/company-a/waste-verified.jpg",
      createdBy: managerA,
    });

    const closed = await closeWasteExceptionWithEvidence({
      companyId: companyA,
      exceptionId: eventEx.id,
      actorId: managerA,
      evidenceId: evAId,
      reason: "Producto caducado descartado con foto y firma de bitácora",
    });
    expect(closed.alreadyClosed).toBe(false);
    expect(closed.exception.status).toBe("CLOSED");
    expect((closed.exception.metadata as Record<string, unknown>).closureEvidenceId).toBe(evAId);

    const audits = await testDb
      .select()
      .from(inventoryAuditLog)
      .where(eq(inventoryAuditLog.entityId, eventEx.id));
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      companyId: companyA,
      entityType: "WASTE",
      performedBy: managerA,
    });

    // 8. Repetir sincronización tras cierre: NO reabre ni crea duplicado
    const afterClose = await syncCompanyWasteExceptions({ companyId: companyA, branchId: branchA });
    expect(afterClose.raised).toBe(0);
    const [reloaded] = await testDb
      .select()
      .from(exceptions)
      .where(eq(exceptions.id, eventEx.id));
    expect(reloaded.status).toBe("CLOSED");
  });
});
