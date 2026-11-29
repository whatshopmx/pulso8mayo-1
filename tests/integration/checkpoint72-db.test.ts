/**
 * Checkpoint 7.2 (FIN-04, FIN-05, FIN-02.b) — Verificación V2 en Neon PostgreSQL real
 * (esquema efímero aislado con migraciones candidatas 0178 y 0179).
 */
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { and, eq, inArray, sql } from "drizzle-orm";
import * as schema from "@/lib/db/schema";
import {
  branchBudgets,
  branches,
  companies,
  costCenters,
  operatingExpenses,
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
  approvePaymentRequest,
  createOrGetPaymentRequest,
  recordPaymentRequestExecution,
} from "@/lib/services/payment-request-service";
import { EXPENSE_COMMITTING_STATUSES } from "@/lib/services/budget-service";
import {
  freezePeriodPnLClose,
  readFrozenPeriodPnL,
} from "@/lib/services/frozen-pnl-service";
import { reopenFinancialPeriodContract } from "@/lib/services/financial-close-contract-service";

const TEST_DB_URL = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
const describeDb = TEST_DB_URL ? describe : describe.skip;

describeDb("Checkpoint 7.2 — FIN-04, FIN-05 y FIN-02.b (V2 Neon PostgreSQL real)", () => {
  let pool: Pool;
  let testDb: ReturnType<typeof drizzle<typeof schema>>;

  const suffix = crypto.randomBytes(4).toString("hex");
  const namespace = `f72_${suffix}`;
  let schemaCreated = false;

  const companyA = crypto.randomUUID();
  const branchA = crypto.randomUUID();
  const ccA = crypto.randomUUID();
  const requester = `f72-req-${suffix}`;
  const approver = `f72-apr-${suffix}`;

  beforeAll(async () => {
    const setupPool = new Pool({ connectionString: TEST_DB_URL, max: 2 });
    try {
      await setupPool.query(`CREATE SCHEMA "${namespace}"`);
      schemaCreated = true;
      for (const t of [
        "companies",
        "branches",
        "users",
        "cost_centers",
        "branch_budgets",
        "operating_expenses",
        "employee_audit_logs",
      ]) {
        await setupPool.query(
          `CREATE TABLE "${namespace}"."${t}" (LIKE public."${t}" INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES)`,
        );
      }

      const client = await setupPool.connect();
      try {
        await client.query(`SET search_path TO "${namespace}", public`);
        for (const file of [
          "drizzle/0178_fin02a_financial_period_closes.sql",
          "drizzle/0179_fin04_payment_requests.sql",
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
    await testDb.insert(companies).values({ id: companyA, name: `F72 Co A ${suffix}` });
    await testDb.insert(branches).values({ id: branchA, companyId: companyA, name: `Suc F72 ${suffix}` });
    await testDb.insert(users).values([
      {
        id: requester,
        email: `${requester}@test.local`,
        name: "Solicitante F72",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
        role: "GERENTE",
        companyId: companyA,
        branchId: branchA,
        active: true,
      },
      {
        id: approver,
        email: `${approver}@test.local`,
        name: "Admin F72",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
        role: "ADMIN",
        companyId: companyA,
        active: true,
      },
    ]);
    await testDb.insert(costCenters).values({
      id: ccA,
      companyId: companyA,
      code: "4101",
      name: "Renta",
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

  it("FIN-04: obligación única sin duplicar deuda, aprobación y ejecución independientes, y control exacto de saldo", async () => {
    const first = await createOrGetPaymentRequest({
      companyId: companyA,
      branchId: branchA,
      obligationType: "INVOICE",
      obligationId: "inv-unique-001",
      description: "Factura proveedor proteínas",
      totalAmountCents: 100_000,
      requestedBy: requester,
    });
    expect(first.created).toBe(true);
    expect(first.request.remainingBalanceCents).toBe(100_000);

    // Repetir solicitud para misma obligación NO duplica deuda
    const repeat = await createOrGetPaymentRequest({
      companyId: companyA,
      branchId: branchA,
      obligationType: "INVOICE",
      obligationId: "inv-unique-001",
      description: "Factura proveedor proteínas",
      totalAmountCents: 100_000,
      requestedBy: requester,
    });
    expect(repeat.created).toBe(false);
    expect(repeat.request.id).toBe(first.request.id);

    // No se puede ejecutar antes de aprobar (409)
    await expect(
      recordPaymentRequestExecution({
        companyId: companyA,
        requestId: first.request.id,
        amountCents: 40_000,
      }),
    ).rejects.toMatchObject({ statusCode: 409 });

    // Autoaprobación bloqueada (403)
    await expect(
      approvePaymentRequest({
        companyId: companyA,
        requestId: first.request.id,
        approvedBy: requester,
      }),
    ).rejects.toMatchObject({ statusCode: 403 });

    // Aprobación por distinto actor mantiene executionStatus = UNPAID (independiente)
    const approved = await approvePaymentRequest({
      companyId: companyA,
      requestId: first.request.id,
      approvedBy: approver,
      reason: "Factura verificada contra recepción",
    });
    expect(approved.approvalStatus).toBe("APPROVED");
    expect(approved.executionStatus).toBe("UNPAID");

    // Pago parcial -> PARTIAL, saldo 60,000; sobrepago -> 409; pago final -> PAID, saldo 0
    const partial = await recordPaymentRequestExecution({
      companyId: companyA,
      requestId: first.request.id,
      amountCents: 40_000,
    });
    expect(partial).toMatchObject({
      executionStatus: "PARTIAL",
      paidAmountCents: 40_000,
      remainingBalanceCents: 60_000,
    });

    await expect(
      recordPaymentRequestExecution({
        companyId: companyA,
        requestId: first.request.id,
        amountCents: 70_000,
      }),
    ).rejects.toMatchObject({ statusCode: 409 });

    const paid = await recordPaymentRequestExecution({
      companyId: companyA,
      requestId: first.request.id,
      amountCents: 60_000,
    });
    expect(paid).toMatchObject({
      executionStatus: "PAID",
      paidAmountCents: 100_000,
      remainingBalanceCents: 0,
    });
  });

  it("FIN-05 & FIN-02.b: presupuesto excluye REJECTED; P&L congelado no cambia con mutaciones operativas y versiona reapertura", async () => {
    // 1. Alta de presupuesto y consumo: APPROVED suma, REJECTED no consume presupuesto
    await testDb.insert(branchBudgets).values({
      branchId: branchA,
      costCenterId: ccA,
      month: "2026-11",
      amount: 200_000,
    });
    await testDb.execute(sql`
      INSERT INTO operating_expenses (company_id, branch_id, cost_center_id, category, description, amount, status, requested_by)
      VALUES
        (${companyA}::uuid, ${branchA}::uuid, ${ccA}::uuid, 'RENTA', 'Renta noviembre', 120000, 'APPROVED', ${requester}),
        (${companyA}::uuid, ${branchA}::uuid, ${ccA}::uuid, 'RENTA', 'Gasto rechazado no debe consumir presupuesto', 95000, 'REJECTED', ${requester})
    `);

    const [consumedRow] = await testDb
      .select({ total: sql<number>`COALESCE(SUM(${operatingExpenses.amount}), 0)::int` })
      .from(operatingExpenses)
      .where(
        and(
          eq(operatingExpenses.companyId, companyA),
          eq(operatingExpenses.branchId, branchA),
          eq(operatingExpenses.costCenterId, ccA),
          inArray(operatingExpenses.status, [...EXPENSE_COMMITTING_STATUSES]),
        ),
      );
    expect(consumedRow.total).toBe(120_000); // REJECTED (95,000) excluido

    // 2. Congelar P&L v1 con costo laboral consistente con snapshot aprobado de nómina
    const v1 = await freezePeriodPnLClose({
      companyId: companyA,
      year: 2026,
      month: 11,
      actorId: approver,
      branches: [
        {
          branchId: branchA,
          branchName: `Suc F72 ${suffix}`,
          salesCents: 1_000_000,
          foodCostCents: 280_000,
          wasteCents: 20_000,
          laborCostCents: 250_000,
          laborSource: "APPROVED_PAYROLL_SNAPSHOT",
          operatingExpensesCents: 120_000,
          commissionsCents: 30_000,
          operatingProfitCents: 300_000,
          weakestSource: "MEASURED",
        },
      ],
    });
    expect(v1.close.version).toBe(1);
    expect(v1.payload.laborConsistentWithApprovedPayroll).toBe(true);

    // 3. Mutación operativa posterior (nuevo gasto enorme) NO altera la lectura congelada v1
    await testDb.execute(sql`
      INSERT INTO operating_expenses (company_id, branch_id, cost_center_id, category, description, amount, status, requested_by)
      VALUES (${companyA}::uuid, ${branchA}::uuid, ${ccA}::uuid, 'RENTA', 'Cargo tardío post-cierre', 500000, 'APPROVED', ${requester})
    `);

    const readV1 = await readFrozenPeriodPnL({ companyId: companyA, year: 2026, month: 11 });
    expect(readV1?.version).toBe(1);
    expect(readV1?.payload?.branches[0].operatingExpensesCents).toBe(120_000);
    expect(readV1?.payload?.branches[0].laborCostCents).toBe(250_000);

    // 4. Reapertura crea versión auditable v2 conservando v1 intacta
    await reopenFinancialPeriodContract({
      companyId: companyA,
      year: 2026,
      month: 11,
      actorId: approver,
      actorRole: "ADMIN",
      reason: "Incorporación de cargo tardío autorizado por dirección",
    });

    const v2 = await freezePeriodPnLClose({
      companyId: companyA,
      year: 2026,
      month: 11,
      actorId: approver,
      branches: [
        {
          branchId: branchA,
          branchName: `Suc F72 ${suffix}`,
          salesCents: 1_000_000,
          foodCostCents: 280_000,
          wasteCents: 20_000,
          laborCostCents: 250_000,
          laborSource: "APPROVED_PAYROLL_SNAPSHOT",
          operatingExpensesCents: 620_000,
          commissionsCents: 30_000,
          operatingProfitCents: -200_000,
          weakestSource: "MEASURED",
        },
      ],
    });
    expect(v2.close.version).toBe(2);

    const histV1 = await readFrozenPeriodPnL({ companyId: companyA, year: 2026, month: 11, version: 1 });
    const histV2 = await readFrozenPeriodPnL({ companyId: companyA, year: 2026, month: 11, version: 2 });
    expect(histV1?.payload?.branches[0].operatingExpensesCents).toBe(120_000);
    expect(histV2?.payload?.branches[0].operatingExpensesCents).toBe(620_000);
  });
});
