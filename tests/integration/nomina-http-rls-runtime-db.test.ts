import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { parse } from "dotenv";
import { Pool, neonConfig } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import ws from "ws";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/lib/db/schema";
import { RUNTIME_ROLE, runtimeUrl } from "./helpers/runtime-role";
import { applyNominaRlsBatch, NOMINA_RLS_TABLES } from "./helpers/nomina-rls-batch";

/**
 * OPS-02.nomina.F.2 + AGU-03C.3 — aceptación HTTP real bajo políticas 0123 y rol runtime.
 *
 * Ejecuta los handlers HTTP reales (`/api/payroll/aguinaldo`, `/api/finance/treasury/payroll/unpaid`),
 * pasando por `requireRoleApi` → `requirePermissionApi` → `evaluateAccess` → `withCompanyContext`
 * sobre PostgreSQL aislado con el rol `pulso_app` (NOBYPASSRLS), pool `max=1` y el lote SQL real
 * `drizzle/0123_rls_nomina.sql`.
 *
 * Sólo se inyecta la frontera de sesión (`auth.api.getSession` y `next/headers`) para simular
 * los actores HTTP (sin sesión, EMPLEADO, READONLY, ADMIN empresa A, ADMIN empresa B) sin alterar
 * el motor RBAC/ABAC ni las consultas SQL.
 */

neonConfig.webSocketConstructor = ws;

const sessionState = vi.hoisted(() => ({
  current: null as null | {
    user: {
      id: string;
      email: string;
      name: string;
      role: string;
      companyId: string;
      branchId: string | null;
      functionalProfile?: string | null;
    };
  },
}));

const dbHolder = vi.hoisted(() => ({
  runtime: null as ReturnType<typeof drizzle<typeof schema>> | null,
}));

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
}));

vi.mock("@/lib/auth", () => ({
  auth: {
    api: {
      getSession: async () => sessionState.current,
    },
  },
}));

vi.mock("@/lib/security/audit", () => ({
  logDataAccess: async () => undefined,
}));

vi.mock("@/lib/db", () => ({
  get db() {
    if (!dbHolder.runtime) throw new Error("Runtime DB no inicializada");
    return dbHolder.runtime;
  },
}));

import { GET as aguinaldoGET } from "@/app/api/payroll/aguinaldo/route";
import { GET as unpaidPayrollGET } from "@/app/api/finance/treasury/payroll/unpaid/route";

const namespace = `nomina_f_${randomUUID().replaceAll("-", "")}`;
const options = `-c search_path=${namespace},public -c statement_timeout=15000 -c lock_timeout=10000`;
const admin = new Pool({
  connectionString: process.env.TEST_DATABASE_URL,
  max: 1,
  allowExitOnIdle: true,
  connectionTimeoutMillis: 5000,
  options,
});
const owner = drizzle(admin, { schema });
const runtimePool = new Pool({
  connectionString: runtimeUrl(),
  max: 1,
  allowExitOnIdle: true,
  connectionTimeoutMillis: 5000,
  options,
});
const runtime = drizzle(runtimePool, { schema });

const extraTables = ["users", "payment_runs"];
const allTables = [...NOMINA_RLS_TABLES, ...extraTables];
const companyA = randomUUID();
const companyB = randomUUID();
const adminA = randomUUID();
const adminB = randomUUID();
const empA = randomUUID();
const readonlyA = randomUUID();
let created = false;

describe("OPS-02.nomina.F.2 + AGU-03C.3 — HTTP 401/403/cross-tenant con políticas reales 0123", () => {
  beforeAll(async () => {
    const target = new URL(process.env.TEST_DATABASE_URL!);
    for (const file of [".env", ".env.local"]) {
      if (!existsSync(file)) continue;
      const configured = parse(readFileSync(file)).DATABASE_URL;
      if (!configured) continue;
      const operative = new URL(configured);
      if (
        target.hostname.replace("-pooler", "") === operative.hostname.replace("-pooler", "") &&
        target.pathname === operative.pathname
      ) {
        throw new Error("La base de pruebas coincide con la operativa.");
      }
    }

    const role = (
      await admin.query(`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname=$1`, [
        RUNTIME_ROLE,
      ])
    ).rows;
    expect(role).toEqual([{ rolsuper: false, rolbypassrls: false }]);

    await admin.query(`CREATE SCHEMA "${namespace}"`);
    created = true;
    for (const table of allTables) {
      await admin.query(
        `CREATE TABLE "${namespace}".${table} (LIKE public.${table} INCLUDING ALL)`,
      );
    }

    await admin.query(
      `ALTER TABLE "${namespace}".payroll_runs
         ADD COLUMN IF NOT EXISTS aguinaldo_snapshot jsonb,
         ADD COLUMN IF NOT EXISTS snapshot_version integer DEFAULT 0 NOT NULL,
         ADD COLUMN IF NOT EXISTS input_fingerprint text,
         ADD COLUMN IF NOT EXISTS approved_by text,
         ADD COLUMN IF NOT EXISTS approved_at timestamp,
         ADD COLUMN IF NOT EXISTS ordinary_snapshot jsonb`,
    );
    await admin.query(
      `ALTER TABLE "${namespace}".payroll_payslips
         ADD COLUMN IF NOT EXISTS bonuses_cents integer DEFAULT 0 NOT NULL,
         ADD COLUMN IF NOT EXISTS isr_retenido_cents integer DEFAULT 0 NOT NULL,
         ADD COLUMN IF NOT EXISTS imss_obrero_cents integer DEFAULT 0 NOT NULL,
         ADD COLUMN IF NOT EXISTS loan_deductions_cents integer DEFAULT 0 NOT NULL,
         ADD COLUMN IF NOT EXISTS net_pay_cents integer DEFAULT 0 NOT NULL,
         ADD COLUMN IF NOT EXISTS ordinary_snapshot jsonb`,
    );

    await admin.query(`GRANT USAGE ON SCHEMA "${namespace}" TO "${RUNTIME_ROLE}"`);
    for (const table of extraTables) {
      await admin.query(
        `GRANT SELECT,INSERT,UPDATE,DELETE ON "${namespace}".${table} TO "${RUNTIME_ROLE}"`,
      );
    }

    await applyNominaRlsBatch(admin, namespace);
    dbHolder.runtime = runtime;
  });

  beforeEach(async () => {
    sessionState.current = null;
    await admin.query(`TRUNCATE ${allTables.map((t) => `"${namespace}".${t}`).join(",")}`);

    // Seed users in both companies
    await admin.query(
      `INSERT INTO "${namespace}".users
        (id,name,email,company_id,role,active,created_at,updated_at) VALUES
        ($1,'Admin A',$2,$3,'ADMIN',true,now(),now()),
        ($4,'Admin B',$5,$6,'ADMIN',true,now(),now()),
        ($7,'Empleado A',$8,$3,'EMPLEADO',true,now(),now()),
        ($9,'Readonly A',$10,$3,'READONLY',true,now(),now())`,
      [
        adminA, `${randomUUID()}@f2.test`, companyA,
        adminB, `${randomUUID()}@f2.test`, companyB,
        empA, `${randomUUID()}@f2.test`,
        readonlyA, `${randomUUID()}@f2.test`,
      ],
    );

    // Seed one COMPLETED payroll run + one aguinaldo dispersion per company
    const [runA] = await owner
      .insert(schema.payrollRuns)
      .values({
        companyId: companyA,
        periodStart: "2026-01-01",
        periodEnd: "2026-12-31",
        status: "COMPLETED",
        aguinaldoFiscalYear: 2026,
      })
      .returning();
    const [runB] = await owner
      .insert(schema.payrollRuns)
      .values({
        companyId: companyB,
        periodStart: "2026-01-01",
        periodEnd: "2026-12-31",
        status: "COMPLETED",
        aguinaldoFiscalYear: 2026,
      })
      .returning();

    await owner.insert(schema.payrollPayslips).values([
      {
        runId: runA.id,
        userId: empA,
        basePayCents: 100000,
        overtimePayCents: 0,
        sundayPremiumCents: 0,
        holidayPremiumCents: 0,
        totalPercepcionesCents: 100000,
        totalDeduccionesCents: 5000,
        totalPayCents: 100000,
        netPayCents: 95000,
        status: "STAMPED",
      },
      {
        runId: runB.id,
        userId: adminB,
        basePayCents: 200000,
        overtimePayCents: 0,
        sundayPremiumCents: 0,
        holidayPremiumCents: 0,
        totalPercepcionesCents: 200000,
        totalDeduccionesCents: 15000,
        totalPayCents: 200000,
        netPayCents: 185000,
        status: "STAMPED",
      },
    ]);

    await owner.insert(schema.payrollAguinaldoDispersiones).values([
      {
        companyId: companyA,
        runId: runA.id,
        userId: empA,
        anioFiscal: 2026,
        montoCents: 50000,
        motivo: "Bono A",
        performedBy: adminA,
      },
      {
        companyId: companyB,
        runId: runB.id,
        userId: adminB,
        anioFiscal: 2026,
        montoCents: 80000,
        motivo: "Bono B",
        performedBy: adminB,
      },
    ]);
  });

  afterAll(async () => {
    dbHolder.runtime = null;
    try {
      await runtimePool.end();
      if (created) await admin.query(`DROP SCHEMA "${namespace}" CASCADE`);
    } finally {
      await admin.end();
    }
  });

  it("rechaza con 401 sin sesión en aguinaldo y tesorería", async () => {
    const resAgu = await aguinaldoGET(
      new NextRequest("http://localhost:3000/api/payroll/aguinaldo?dispersiones=1&anioFiscal=2026"),
    );
    expect(resAgu.status).toBe(401);

    const resUnpaid = await unpaidPayrollGET(
      new NextRequest("http://localhost:3000/api/finance/treasury/payroll/unpaid"),
    );
    expect(resUnpaid.status).toBe(401);
  });

  it("rechaza con 403 a EMPLEADO y READONLY en aguinaldo y tesorería", async () => {
    for (const [id, role] of [
      [empA, "EMPLEADO"],
      [readonlyA, "READONLY"],
    ] as const) {
      sessionState.current = {
        user: {
          id,
          email: `${role.toLowerCase()}@f2.test`,
          name: role,
          role,
          companyId: companyA,
          branchId: null,
        },
      };

      const resAgu = await aguinaldoGET(
        new NextRequest(
          "http://localhost:3000/api/payroll/aguinaldo?dispersiones=1&anioFiscal=2026",
        ),
      );
      expect(resAgu.status).toBe(403);

      const resUnpaid = await unpaidPayrollGET(
        new NextRequest("http://localhost:3000/api/finance/treasury/payroll/unpaid"),
      );
      expect(resUnpaid.status).toBe(403);
    }
  });

  it("aísla dos empresas bajo pulso_app + 0123_rls_nomina.sql con pool max=1 sin fuga entre requests", async () => {
    // Request 1: ADMIN de Empresa A
    sessionState.current = {
      user: {
        id: adminA,
        email: "admin-a@f2.test",
        name: "Admin A",
        role: "ADMIN",
        companyId: companyA,
        branchId: null,
      },
    };
    const resAguA = await aguinaldoGET(
      new NextRequest("http://localhost:3000/api/payroll/aguinaldo?dispersiones=1&anioFiscal=2026"),
    );
    expect(resAguA.status).toBe(200);
    const bodyAguA = await resAguA.json();
    expect(bodyAguA.data.dispersiones).toHaveLength(1);
    expect(bodyAguA.data.dispersiones[0].motivo).toBe("Bono A");

    const resUnpaidA = await unpaidPayrollGET(
      new NextRequest("http://localhost:3000/api/finance/treasury/payroll/unpaid"),
    );
    expect(resUnpaidA.status).toBe(200);
    const bodyUnpaidA = await resUnpaidA.json();
    expect(bodyUnpaidA.data).toHaveLength(1);
    expect(bodyUnpaidA.data[0].totalAmountCents).toBe(95000);

    // Request 2 (mismo pool max=1): ADMIN de Empresa B
    sessionState.current = {
      user: {
        id: adminB,
        email: "admin-b@f2.test",
        name: "Admin B",
        role: "ADMIN",
        companyId: companyB,
        branchId: null,
      },
    };
    const resAguB = await aguinaldoGET(
      new NextRequest("http://localhost:3000/api/payroll/aguinaldo?dispersiones=1&anioFiscal=2026"),
    );
    expect(resAguB.status).toBe(200);
    const bodyAguB = await resAguB.json();
    expect(bodyAguB.data.dispersiones).toHaveLength(1);
    expect(bodyAguB.data.dispersiones[0].motivo).toBe("Bono B");

    const resUnpaidB = await unpaidPayrollGET(
      new NextRequest("http://localhost:3000/api/finance/treasury/payroll/unpaid"),
    );
    expect(resUnpaidB.status).toBe(200);
    const bodyUnpaidB = await resUnpaidB.json();
    expect(bodyUnpaidB.data).toHaveLength(1);
    expect(bodyUnpaidB.data[0].totalAmountCents).toBe(185000);

    // Sin contexto en el pool reutilizado no se ve ninguna fila
    expect((await runtimePool.query("SELECT * FROM payroll_runs")).rows).toHaveLength(0);
    expect(
      (await runtimePool.query("SELECT * FROM payroll_aguinaldo_dispersiones")).rows,
    ).toHaveLength(0);
  });
});
