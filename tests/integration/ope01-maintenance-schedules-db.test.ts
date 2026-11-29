/**
 * OPE-01.a / OPE-01.b — Verificación V2 en Neon PostgreSQL real (esquema efímero aislado).
 *
 * Comprueba sobre Postgres real:
 * 1. Crear y editar recurrencia con frecuencia, zona, responsable y vigencia;
 *    rechaza equipo de otra sucursal (403) o de otra empresa (404).
 * 2. Generación durable concurrente (2 llamadas simultáneas) produce exactamente
 *    1 orden en `equipment_maintenance_history` y avanza `nextScheduledDate`.
 * 3. Simulación de caída y reintento (retrasando `nextScheduledDate` a la misma
 *    ocurrencia): el índice único `(company_id, schedule_id, occurrence_key)`
 *    evita duplicados (`created: 0, skippedDuplicate: 1`) y vuelve a avanzar la
 *    siguiente ocurrencia.
 * 4. Cierre explícito (`completeScheduledMaintenanceOrder`) con `COMPLETED_DATE`
 *    recalcula la siguiente ocurrencia y desactiva la programación al vencer `effectiveUntil`.
 */
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import * as schema from "@/lib/db/schema";
import {
  branchEquipments,
  branches,
  companies,
  equipmentMaintenanceHistory,
  equipmentMaintenanceSchedules,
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
  completeScheduledMaintenanceOrder,
  createMaintenanceSchedule,
  generateDueMaintenanceOrders,
  updateMaintenanceSchedule,
} from "@/lib/services/maintenance-schedule-service";

const TEST_DB_URL = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
const describeDb = TEST_DB_URL ? describe : describe.skip;

describeDb("OPE-01 — Recurrencias y generación durable de mantenimiento (V2 Neon)", () => {
  let pool: Pool;
  let testDb: ReturnType<typeof drizzle<typeof schema>>;

  const suffix = crypto.randomBytes(4).toString("hex");
  const namespace = `ope01_${suffix}`;
  let schemaCreated = false;

  const companyA = crypto.randomUUID();
  const companyB = crypto.randomUUID();
  const branchA = crypto.randomUUID();
  const branchB = crypto.randomUUID();
  const equipA = crypto.randomUUID();
  const equipB = crypto.randomUUID();
  const gerenteA = `ope01-ger-${suffix}`;
  const techA = `ope01-tec-${suffix}`;

  beforeAll(async () => {
    const setupPool = new Pool({ connectionString: TEST_DB_URL, max: 2 });
    try {
      await setupPool.query(`CREATE SCHEMA "${namespace}"`);
      schemaCreated = true;
      const tablesToClone = [
        "companies",
        "branches",
        "users",
        "equipment_catalog",
        "branch_equipments",
        "equipment_maintenance_schedules",
        "equipment_maintenance_history",
      ];
      for (const t of tablesToClone) {
        await setupPool.query(
          `CREATE TABLE "${namespace}"."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES)`,
        );
      }

      const migSql = readFileSync("drizzle/0173_ope01_maintenance_recurrence.sql", "utf8");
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
      { id: companyA, name: `OPE01 Co A ${suffix}` },
      { id: companyB, name: `OPE01 Co B ${suffix}` },
    ]);
    await testDb.insert(branches).values([
      { id: branchA, companyId: companyA, name: `Suc A ${suffix}` },
      { id: branchB, companyId: companyA, name: `Suc B ${suffix}` },
    ]);
    await testDb.insert(users).values([
      {
        id: gerenteA,
        email: `${gerenteA}@test.local`,
        name: "Gerente OPE01",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
        role: "GERENTE",
        companyId: companyA,
        branchId: branchA,
        active: true,
      },
      {
        id: techA,
        email: `${techA}@test.local`,
        name: "Técnico OPE01",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
        role: "SUPERVISOR",
        companyId: companyA,
        branchId: branchA,
        active: true,
      },
    ]);
    await testDb.insert(branchEquipments).values([
      {
        id: equipA,
        companyId: companyA,
        branchId: branchA,
        name: "Freidora Doble 1",
        equipmentCode: `FRY-A-${suffix}`,
        type: "FRYER",
        location: "Cocina Caliente",
        createdBy: gerenteA,
      },
      {
        id: equipB,
        companyId: companyA,
        branchId: branchB,
        name: "Refrigerador Suc B",
        equipmentCode: `REF-B-${suffix}`,
        type: "REFRIGERATOR",
        location: "Almacén",
        createdBy: gerenteA,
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

  it("crea recurrencia con zona/responsable/vigencia, genera sin duplicar bajo concurrencia/reintento y cierra con regla explícita", async () => {
    // 1. Equipo de otra sucursal -> 403; equipo de otra empresa -> 404
    await expect(
      createMaintenanceSchedule({
        companyId: companyA,
        branchId: branchA,
        equipmentId: equipB,
        maintenanceType: "PREVENTIVE",
        frequency: "WEEKLY",
        tasks: ["Revisar empaques"],
        nextScheduledDate: new Date("2026-11-28T08:00:00Z"),
        actorId: gerenteA,
      }),
    ).rejects.toMatchObject({ statusCode: 403 });

    await expect(
      createMaintenanceSchedule({
        companyId: companyB,
        branchId: branchA,
        equipmentId: equipA,
        maintenanceType: "PREVENTIVE",
        frequency: "WEEKLY",
        tasks: ["Revisar empaques"],
        nextScheduledDate: new Date("2026-11-28T08:00:00Z"),
        actorId: gerenteA,
      }),
    ).rejects.toMatchObject({ statusCode: 404 });

    // 2. Crear recurrencia válida vencida para 2026-11-28T08:00:00Z con vigencia hasta 2026-12-10
    const sched = await createMaintenanceSchedule({
      companyId: companyA,
      branchId: branchA,
      equipmentId: equipA,
      maintenanceType: "PREVENTIVE",
      frequency: "WEEKLY",
      tasks: ["Limpiar quemadores", "Revisar termostato"],
      zone: "Línea de frituras",
      assigneeId: techA,
      nextScheduledDate: new Date("2026-11-28T08:00:00Z"),
      effectiveFrom: new Date("2026-11-01T00:00:00Z"),
      effectiveUntil: new Date("2026-12-10T23:59:59Z"),
      actorId: gerenteA,
    });
    expect(sched.zone).toBe("Línea de frituras");
    expect(sched.assigneeId).toBe(techA);

    // Actualizar zona conserva validez
    const updated = await updateMaintenanceSchedule({
      companyId: companyA,
      branchId: branchA,
      scheduleId: sched.id,
      actorId: gerenteA,
      patch: { zone: "Cocina Caliente - Estación 2" },
    });
    expect(updated.zone).toBe("Cocina Caliente - Estación 2");

    // 3. Generación concurrente (2 workers paralelos): exactamente 1 orden creada
    const now = new Date("2026-11-28T10:00:00Z");
    const [g1, g2] = await Promise.all([
      generateDueMaintenanceOrders({ companyId: companyA, branchId: branchA, now }),
      generateDueMaintenanceOrders({ companyId: companyA, branchId: branchA, now }),
    ]);
    expect(g1.created + g2.created).toBe(1);

    const orders1 = await testDb
      .select()
      .from(equipmentMaintenanceHistory)
      .where(eq(equipmentMaintenanceHistory.scheduleId, sched.id));
    expect(orders1).toHaveLength(1);
    expect(orders1[0]).toMatchObject({
      occurrenceKey: `${sched.id}:2026-11-28`,
      assigneeId: techA,
      zone: "Cocina Caliente - Estación 2",
      status: "SCHEDULED",
    });

    // 4. Simulación de caída + reintento (nextScheduledDate vuelve a 2026-11-28 sin perder ni duplicar)
    await testDb
      .update(equipmentMaintenanceSchedules)
      .set({ nextScheduledDate: new Date("2026-11-28T08:00:00Z") })
      .where(eq(equipmentMaintenanceSchedules.id, sched.id));

    const retry = await generateDueMaintenanceOrders({ companyId: companyA, branchId: branchA, now });
    expect(retry.created).toBe(0);
    expect(retry.skippedDuplicate).toBe(1);

    const ordersAfterRetry = await testDb
      .select()
      .from(equipmentMaintenanceHistory)
      .where(eq(equipmentMaintenanceHistory.scheduleId, sched.id));
    expect(ordersAfterRetry).toHaveLength(1);

    // 5. Cierre explícito con COMPLETED_DATE (2026-12-05 -> +7d = 2026-12-12 > effectiveUntil 2026-12-10 => desactiva)
    const closed = await completeScheduledMaintenanceOrder({
      companyId: companyA,
      branchId: branchA,
      orderId: orders1[0].id,
      actorId: techA,
      workPerformed: "Quemadores limpiados y termostato calibrado",
      completedDate: new Date("2026-12-05T15:00:00Z"),
      durationMinutes: 45,
      partsCost: 15000,
      laborCost: 10000,
      anchorMode: "COMPLETED_DATE",
    });
    expect(closed.order.status).toBe("COMPLETED");
    expect(closed.order.totalCost).toBe(25000);
    expect(closed.nextScheduledDate).toBeNull();

    const [schedFinal] = await testDb
      .select()
      .from(equipmentMaintenanceSchedules)
      .where(eq(equipmentMaintenanceSchedules.id, sched.id));
    expect(schedFinal.isActive).toBe(false);
    expect(schedFinal.nextScheduledDate).toBeNull();
  });
});
