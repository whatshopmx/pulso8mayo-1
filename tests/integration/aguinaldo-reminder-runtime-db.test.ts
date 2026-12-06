import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { parse } from "dotenv";
import { Pool, neonConfig } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import ws from "ws";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/lib/db/schema";
import {
  destinatariosPorEmpresa,
  enumerarEmpresasRecordatorio,
  leerEstadoAguinaldo,
} from "@/lib/services/aguinaldo-reminder-service";
import { executeAguinaldoReminderJob } from "@/lib/inngest/functions/cron-aguinaldo-reminder";
import { RUNTIME_ROLE, runtimeUrl } from "./helpers/runtime-role";
import { applyNominaRlsBatch, NOMINA_RLS_TABLES } from "./helpers/nomina-rls-batch";

/**
 * OPS-02.nomina.D — recordatorio de aguinaldo con rol runtime y RLS.
 *
 * F.1 aplica el lote definitivo 0123 sobre copias privadas de sus cuatro tablas.
 * Comprueba lo que el cron anterior no podía cumplir:
 *   (1) cada empresa se lee en su propia transacción con contexto;
 *   (2) sin contexto el rol runtime no ve corridas (no hay bypass);
 *   (3) dos empresas con el mismo año no se mezclan y la conexión reutilizada
 *       (pool max=1) no hereda el contexto anterior;
 *   (4) `OWNER` no es destinatario (no existe en `UserRole`/rutas) y la empresa
 *       que sólo tiene OWNER se reporta en `sinDestinatario`.
 *
 * No acredita la autenticación HTTP ni el handler completo del cron de F.2.
 */

neonConfig.webSocketConstructor = ws;

const namespace = `nomina_d_${randomUUID().replaceAll("-", "")}`;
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
const tables = [...NOMINA_RLS_TABLES, "users", "notifications"];
const companyA = randomUUID();
const companyB = randomUUID();
const companyC = randomUUID();
let created = false;

async function seedRun(companyId: string, status: string, anioFiscal = 2026) {
  const [run] = await owner
    .insert(schema.payrollRuns)
    .values({
      companyId,
      periodStart: `${anioFiscal}-01-01`,
      periodEnd: `${anioFiscal}-12-31`,
      status,
      aguinaldoFiscalYear: anioFiscal,
    })
    .returning();
  return run.id;
}

describe("OPS-02.nomina.F.1 — lectura del recordatorio con el lote real 0123", () => {
  beforeAll(async () => {
    // Misma salvaguarda que el resto de pruebas de runtime: nunca la operativa.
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
      await admin.query(
        `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname=$1`,
        [RUNTIME_ROLE],
      )
    ).rows;
    expect(role).toEqual([{ rolsuper: false, rolbypassrls: false }]);

    await admin.query(`CREATE SCHEMA "${namespace}"`);
    created = true;
    for (const table of tables) {
      await admin.query(
        `CREATE TABLE "${namespace}".${table} (LIKE public.${table} INCLUDING ALL)`,
      );
    }
    // 0122 y 0166 pueden no estar aplicadas en la base de pruebas: asegurar
    // las columnas que el esquema actual declara para poder insertar corridas.
    await admin.query(
      `ALTER TABLE "${namespace}".payroll_runs
         ADD COLUMN IF NOT EXISTS aguinaldo_snapshot jsonb,
         ADD COLUMN IF NOT EXISTS snapshot_version integer DEFAULT 0 NOT NULL,
         ADD COLUMN IF NOT EXISTS input_fingerprint text,
         ADD COLUMN IF NOT EXISTS approved_by text,
         ADD COLUMN IF NOT EXISTS approved_at timestamp,
         ADD COLUMN IF NOT EXISTS ordinary_snapshot jsonb`,
    );

    await admin.query(`GRANT USAGE ON SCHEMA "${namespace}" TO "${RUNTIME_ROLE}"`);
    for (const table of ["users", "notifications"]) {
      await admin.query(
        `GRANT SELECT,INSERT,UPDATE,DELETE ON "${namespace}".${table} TO "${RUNTIME_ROLE}"`,
      );
    }

    await applyNominaRlsBatch(admin, namespace);

    const connection = (
      await runtimePool.query(
        "SELECT current_user role, current_schema() namespace, pg_backend_pid() pid",
      )
    ).rows[0];
    expect(connection.role).toBe(RUNTIME_ROLE);
    expect(connection.namespace).toBe(namespace);
  });

  beforeEach(async () => {
    await admin.query(
      `TRUNCATE ${tables.map((table) => `"${namespace}".${table}`).join(",")}`,
    );
    await admin.query(`INSERT INTO "${namespace}".users
      (id,name,email,company_id,role,active,created_at,updated_at) VALUES
      ($1,'Admin A',$2,$3,'ADMIN',true,now(),now()),
      ($4,'Super A',$5,$3,'SUPER_ADMIN',true,now(),now()),
      ($6,'Dueño B',$7,$8,'OWNER',true,now(),now()),
      ($9,'Gerente A',$10,$3,'GERENTE',true,now(),now())`,
      [
        randomUUID(), `${randomUUID()}@nomina-d.test`, companyA,
        randomUUID(), `${randomUUID()}@nomina-d.test`,
        randomUUID(), `${randomUUID()}@nomina-d.test`, companyB,
        randomUUID(), `${randomUUID()}@nomina-d.test`,
      ],
    );
  });

  afterAll(async () => {
    try {
      await runtimePool.end();
      if (created) await admin.query(`DROP SCHEMA "${namespace}" CASCADE`);
    } finally {
      await admin.end();
    }
  });

  it("sin contexto el rol runtime no ve corridas; con contexto ve sólo la propia", async () => {
    await seedRun(companyA, "COMPLETED");
    await seedRun(companyB, "PROCESSING");

    expect((await runtimePool.query("SELECT * FROM payroll_runs")).rows).toHaveLength(0);

    const a = await leerEstadoAguinaldo(companyA, 2026, runtime);
    const b = await leerEstadoAguinaldo(companyB, 2026, runtime);

    expect(a).toMatchObject({
      companyId: companyA,
      estado: "TIMBRADO",
      estadoCorrida: "COMPLETED",
      timbradoCompleto: true,
    });
    expect(b).toMatchObject({
      companyId: companyB,
      estado: "EN_PROCESO",
      estadoCorrida: "PROCESSING",
      timbradoCompleto: false,
    });

    // La conexión reutilizada no hereda el contexto de la lectura anterior.
    expect((await runtimePool.query("SELECT * FROM payroll_runs")).rows).toHaveLength(0);
  });

  it("una empresa sin corrida del año no ve la corrida ajena", async () => {
    await seedRun(companyA, "COMPLETED", 2026);

    const vacia = await leerEstadoAguinaldo(companyB, 2026, runtime);
    expect(vacia).toMatchObject({
      companyId: companyB,
      estado: "SIN_CORRIDA",
      estadoCorrida: null,
      timbradoCompleto: false,
    });

    // Otro año tampoco aparece.
    const otroAnio = await leerEstadoAguinaldo(companyA, 2025, runtime);
    expect(otroAnio.estado).toBe("SIN_CORRIDA");
  });

  it("COMPLETED_WITH_ERRORS no se confunde con timbrado completo", async () => {
    await seedRun(companyA, "COMPLETED_WITH_ERRORS");
    const estado = await leerEstadoAguinaldo(companyA, 2026, runtime);
    expect(estado.estado).toBe("EN_PROCESO");
    expect(estado.timbradoCompleto).toBe(false);
  });

  it("los destinatarios excluyen OWNER y la empresa sin rol reconocido se reporta", async () => {
    const empresas = await enumerarEmpresasRecordatorio(owner);
    expect(empresas.conDestinatario).toEqual([companyA]);
    expect(empresas.sinDestinatario).toEqual([companyB]);

    const destinatarios = await destinatariosPorEmpresa([companyA, companyB], owner);
    // ADMIN y SUPER_ADMIN de A; el GERENTE no ejecuta nómina y OWNER no es rol de rutas.
    expect(destinatarios[companyA]).toHaveLength(2);
    expect(destinatarios[companyB]).toBeUndefined();
  });

  it("dos conexiones runtime con pool max=1 conservan el aislamiento", async () => {
    await seedRun(companyA, "COMPLETED");
    const secondPool = new Pool({
      connectionString: runtimeUrl(),
      max: 1,
      allowExitOnIdle: true,
      connectionTimeoutMillis: 5000,
      options,
    });
    const second = drizzle(secondPool, { schema });
    try {
      const [a, b] = await Promise.all([
        leerEstadoAguinaldo(companyA, 2026, runtime),
        leerEstadoAguinaldo(companyB, 2026, second),
      ]);
      expect(a.estado).toBe("TIMBRADO");
      expect(b.estado).toBe("SIN_CORRIDA");
    } finally {
      await secondPool.end();
    }
  });

  it("OPS-02.nomina.F.2 — handler completo del cron bajo RLS 0123: dedupe, transición y canal simulado", async () => {
    // Agregamos una tercera empresa con ADMIN válido y sin corrida (SIN_CORRIDA),
    // mientras companyA tiene TIMBRADO y companyB sólo tiene OWNER (sinDestinatario).
    const adminC = randomUUID();
    await admin.query(
      `INSERT INTO "${namespace}".users
        (id,name,email,company_id,role,active,created_at,updated_at) VALUES
        ($1,'Admin C',$2,$3,'ADMIN',true,now(),now())`,
      [adminC, `${randomUUID()}@nomina-d.test`, companyC],
    );
    await seedRun(companyA, "COMPLETED", 2026);

    const sent: Array<{
      userId: string;
      title: string;
      message: string;
      metadata?: Record<string, unknown>;
    }> = [];
    const step = {
      run: async <T,>(_id: string, fn: () => Promise<T> | T): Promise<T> => fn(),
    };
    const simulatedSend = async (payload: {
      userId: string;
      title: string;
      message: string;
      type?: "info" | "warning" | "error";
      metadata?: Record<string, unknown>;
    }) => {
      sent.push({
        userId: payload.userId,
        title: payload.title,
        message: payload.message,
        metadata: payload.metadata,
      });
      // Persistimos en `notifications` igual que NotificationDispatcher in-app
      // para comprobar la deduplicación real de la segunda corrida.
      await runtime.insert(schema.notifications).values({
        userId: payload.userId,
        title: payload.title,
        message: payload.message,
        type: payload.type ?? "info",
      });
      return { success: true, channelsSent: ["IN_APP"] as const };
    };

    const first = await executeAguinaldoReminderJob({
      step,
      client: runtime,
      sendNotification: simulatedSend as never,
      now: new Date("2026-12-05T14:00:00Z"),
    });

    // companyA (2 destinatarios: ADMIN + SUPER_ADMIN) + companyC (1 destinatario: ADMIN) = 3 avisos.
    // companyB sólo tiene OWNER → sinDestinatario = 1.
    expect(first).toEqual({
      anio: 2026,
      empresas: 2,
      sinDestinatario: 1,
      notificadas: 3,
    });
    expect(sent).toHaveLength(3);
    const avisosA = sent.filter((s) => s.metadata?.companyId === companyA);
    const avisosC = sent.filter((s) => s.metadata?.companyId === companyC);
    expect(avisosA).toHaveLength(2);
    expect(avisosA.every((a) => a.metadata?.estado === "TIMBRADO")).toBe(true);
    expect(avisosA[0].message).toContain("no puede confirmar el pago");
    expect(avisosC).toHaveLength(1);
    expect(avisosC[0].metadata?.estado).toBe("SIN_CORRIDA");

    // Segunda corrida idéntica → dedupe real por título/destinatario: 0 avisos nuevos.
    const second = await executeAguinaldoReminderJob({
      step,
      client: runtime,
      sendNotification: simulatedSend as never,
      now: new Date("2026-12-06T14:00:00Z"),
    });
    expect(second.notificadas).toBe(0);
    expect(sent).toHaveLength(3);

    // Transición en companyC (SIN_CORRIDA → TIMBRADO): avisa sólo a companyC sin duplicar companyA.
    await seedRun(companyC, "COMPLETED", 2026);
    const third = await executeAguinaldoReminderJob({
      step,
      client: runtime,
      sendNotification: simulatedSend as never,
      now: new Date("2026-12-07T14:00:00Z"),
    });
    expect(third.notificadas).toBe(1);
    expect(sent).toHaveLength(4);
    expect(sent[3].metadata).toMatchObject({ companyId: companyC, estado: "TIMBRADO" });

    // Pool max=1 no fuga contexto tras terminar el job.
    expect((await runtimePool.query("SELECT * FROM payroll_runs")).rows).toHaveLength(0);
  });
});
