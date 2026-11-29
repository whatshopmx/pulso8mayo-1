/**
 * OPE-03.handoff & CMP-01 — Verificación V2 en Neon PostgreSQL real
 * (esquema efímero aislado con migraciones candidatas 0175 y 0177).
 *
 * Comprueba sobre Postgres real:
 * 1. OPE-03.handoff: crear entrega con pendientes (origen + responsable),
 *    reintentar no pierde ni duplica pendientes, autoaceptación devuelve 403,
 *    receptor distinto acepta explícitamente (ACCEPTED + acceptedBy/acceptedAt).
 * 2. CMP-01: cerrar plan correctivo sin evidencia o con evidencia de otro tenant
 *    devuelve 409, auto-verificación devuelve 403, cierre válido con evidencia
 *    real y verificador independiente marca COMPLETED y registra evento CLOSED
 *    sin cerrar automáticamente la excepción canónica asociada; reabrir conserva
 *    todo el historial en `corrective_plan_events`.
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
  evidence,
  exceptions,
  nom035ActionPlans,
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
  acceptShiftHandoff,
  createOrSyncShiftHandoff,
} from "@/lib/services/shift-handoff-service";
import {
  closeCorrectivePlan,
  getCorrectivePlanHistory,
  reopenCorrectivePlan,
} from "@/lib/services/corrective-plan-service";

const TEST_DB_URL = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
const describeDb = TEST_DB_URL ? describe : describe.skip;

describeDb("OPE-03.handoff & CMP-01 — Entrega de turno y planes correctivos (V2 Neon)", () => {
  let pool: Pool;
  let testDb: ReturnType<typeof drizzle<typeof schema>>;

  const suffix = crypto.randomBytes(4).toString("hex");
  const namespace = `f6_${suffix}`;
  let schemaCreated = false;

  const companyA = crypto.randomUUID();
  const companyB = crypto.randomUUID();
  const branchA = crypto.randomUUID();
  const userOut = `f6-out-${suffix}`;
  const userIn = `f6-in-${suffix}`;
  const adminB = `f6-admb-${suffix}`;

  beforeAll(async () => {
    const setupPool = new Pool({ connectionString: TEST_DB_URL, max: 2 });
    try {
      await setupPool.query(`CREATE SCHEMA "${namespace}"`);
      schemaCreated = true;
      const tablesToClone = [
        "companies",
        "branches",
        "users",
        "evidence",
        "exceptions",
        "nom035_action_plans",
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
          "drizzle/0175_ope03_shift_handoffs.sql",
          "drizzle/0177_cmp01_corrective_plan_history.sql",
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
      { id: companyA, name: `F6 Co A ${suffix}` },
      { id: companyB, name: `F6 Co B ${suffix}` },
    ]);
    await testDb.insert(branches).values({
      id: branchA,
      companyId: companyA,
      name: `Suc F6 ${suffix}`,
    });
    await testDb.insert(users).values([
      {
        id: userOut,
        email: `${userOut}@test.local`,
        name: "Turno Saliente",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
        role: "SUPERVISOR",
        companyId: companyA,
        branchId: branchA,
        active: true,
      },
      {
        id: userIn,
        email: `${userIn}@test.local`,
        name: "Turno Entrante",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
        role: "GERENTE",
        companyId: companyA,
        branchId: branchA,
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

  it("OPE-03.handoff: reintento no duplica ni pierde pendientes y receptor distinto acepta explícitamente", async () => {
    const items = [
      {
        itemKey: "exc:1",
        originType: "EXCEPTION" as const,
        originId: "exc-100",
        ownerId: userIn,
        title: "Revisar temperatura de cámara fría",
      },
      {
        itemKey: "mnt:2",
        originType: "MAINTENANCE" as const,
        originId: "mnt-200",
        ownerId: userIn,
        title: "Confirmar cambio de aceite freidora 2",
      },
    ];

    const first = await createOrSyncShiftHandoff({
      companyId: companyA,
      branchId: branchA,
      handoffKey: `${branchA}:2026-11-28:MAT->VES`,
      outgoingShift: "MATUTINO",
      incomingShift: "VESPERTINO",
      handedOverBy: userOut,
      items,
    });
    expect(first.items).toHaveLength(2);
    expect(first.handoff.status).toBe("PENDING_ACCEPTANCE");

    // Reintento con los mismos pendientes: mismo ID, 0 duplicados, nada perdido
    const retry = await createOrSyncShiftHandoff({
      companyId: companyA,
      branchId: branchA,
      handoffKey: `${branchA}:2026-11-28:MAT->VES`,
      outgoingShift: "MATUTINO",
      incomingShift: "VESPERTINO",
      handedOverBy: userOut,
      items,
    });
    expect(retry.handoff.id).toBe(first.handoff.id);
    expect(retry.items).toHaveLength(2);

    // Quien entrega no puede autoaceptar (403)
    await expect(
      acceptShiftHandoff({
        companyId: companyA,
        branchId: branchA,
        handoffId: first.handoff.id,
        acceptedBy: userOut,
      }),
    ).rejects.toMatchObject({ statusCode: 403 });

    // Receptor distinto acepta explícitamente
    const accepted = await acceptShiftHandoff({
      companyId: companyA,
      branchId: branchA,
      handoffId: first.handoff.id,
      acceptedBy: userIn,
      acceptanceNotes: "Recibo turno con 2 pendientes asignados",
    });
    expect(accepted.alreadyAccepted).toBe(false);
    expect(accepted.handoff.status).toBe("ACCEPTED");
    expect(accepted.handoff.acceptedBy).toBe(userIn);
  });

  it("CMP-01: exige evidencia y verificador independiente, conserva historial al reabrir y no cierra excepción vinculada", async () => {
    const planId = crypto.randomUUID();
    await testDb.insert(nom035ActionPlans).values({
      id: planId,
      companyId: companyA,
      branchId: branchA,
      title: "Plan correctivo de ergonomía y pausas",
      riskCategory: "ERGONOMIA",
      priority: "HIGH",
      status: "IN_PROGRESS",
      assignedTo: userOut,
    });

    // Excepción canónica asociada al mismo plan: NO debe cerrarse automáticamente al cerrar el plan
    const excId = crypto.randomUUID();
    await testDb.insert(exceptions).values({
      id: excId,
      companyId: companyA,
      branchId: branchA,
      domain: "cumplimiento",
      qsrCategory: "PERSONAL",
      severity: "high",
      subjectType: "nom035_action_plan",
      subjectId: planId,
      reason: "Plan correctivo vencido",
      status: "OPEN",
    });

    // Evidencia de empresa B -> 409
    const evBId = crypto.randomUUID();
    await testDb.insert(evidence).values({
      id: evBId,
      companyId: companyB,
      entityType: "DOCUMENT",
      entityId: planId,
      kind: "FILE",
      url: "https://ev.local/b.pdf",
      createdBy: adminB,
    });
    await expect(
      closeCorrectivePlan({
        companyId: companyA,
        planId,
        actorId: userIn,
        verifierId: userIn,
        actionSummary: "Se impartió capacitación y se instalaron sillas",
        evidenceId: evBId,
      }),
    ).rejects.toMatchObject({ statusCode: 409 });

    // Evidencia real de empresa A
    const evAId = crypto.randomUUID();
    await testDb.insert(evidence).values({
      id: evAId,
      companyId: companyA,
      branchId: branchA,
      entityType: "DOCUMENT",
      entityId: planId,
      kind: "FILE",
      url: "https://ev.local/plan-cerrado.pdf",
      createdBy: userIn,
    });

    // Auto-verificación (assignedTo === verifierId) -> 403
    await expect(
      closeCorrectivePlan({
        companyId: companyA,
        planId,
        actorId: userOut,
        verifierId: userOut,
        actionSummary: "Se impartió capacitación y se instalaron sillas",
        evidenceId: evAId,
      }),
    ).rejects.toMatchObject({ statusCode: 403 });

    // Cierre válido con verificador independiente
    const closed = await closeCorrectivePlan({
      companyId: companyA,
      planId,
      actorId: userIn,
      verifierId: userIn,
      actionSummary: "Se impartió capacitación y se instalaron sillas ergonómicas",
      evidenceId: evAId,
    });
    expect(closed.plan.status).toBe("COMPLETED");
    expect(closed.event.eventType).toBe("CLOSED");
    expect(closed.event.cycleNumber).toBe(1);

    // La excepción canónica permanece OPEN (no se cierra mutuamente sin verificar criterios)
    const [excAfter] = await testDb.select().from(exceptions).where(eq(exceptions.id, excId));
    expect(excAfter.status).toBe("OPEN");

    // Reapertura conserva toda la historia previa
    const reopened = await reopenCorrectivePlan({
      companyId: companyA,
      planId,
      actorId: userIn,
      reason: "Inspección de seguimiento detectó falta de bitácora en turno nocturno",
    });
    expect(reopened.plan.status).toBe("IN_PROGRESS");
    expect(reopened.event.eventType).toBe("REOPENED");

    const history = await getCorrectivePlanHistory({ companyId: companyA, planId });
    expect(history.events.map((e) => e.eventType)).toEqual(["CLOSED", "REOPENED"]);
    expect(history.events[0].evidenceId).toBe(evAId);
    expect(history.events[0].verifiedBy).toBe(userIn);
  });
});
