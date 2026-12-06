import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { parse } from "dotenv";
import { Pool, neonConfig } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import ws from "ws";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/lib/db/schema";

/**
 * DIA-02D — aceptación V2 en PostgreSQL aislado para fuentes reales de días de aguinaldo.
 *
 * Comprueba contra SQL real (esquema privado en `.env.test`):
 *  1. Turnos nocturnos que cruzan medianoche UTC (p. ej. 23:30 America/Mexico_City del 31-dic
 *     = 05:30Z del 1-ene siguiente) se asignan al día civil local del año correcto.
 *  2. Cruce sin duplicar entre vacaciones aprobadas y permisos solapados (los días ya cubiertos
 *     por vacaciones se restan del permiso), exclusión de permisos sin goce aprobados y omisión
 *     de permisos PENDING.
 *  3. Dos empresas aisladas: los turnos, vacaciones y permisos de Empresa A no afectan a Empresa B.
 *  4. Un solo turno en el año NO reduce el calendario anual; y `manual: 0` / positivo prevalecen.
 */

neonConfig.webSocketConstructor = ws;

const dbHolder = vi.hoisted(() => ({
  client: null as ReturnType<typeof drizzle<typeof schema>> | null,
}));

vi.mock("@/lib/db", () => ({
  get db() {
    if (!dbHolder.client) throw new Error("DB de prueba DIA-02D no inicializada");
    return dbHolder.client;
  },
}));

import { cargarFuentesDiasAguinaldo } from "@/lib/services/aguinaldo-days-adapter";
import { proponerDiasAguinaldo } from "@/lib/services/aguinaldo-days-policy";

const namespace = `dia02d_${randomUUID().replaceAll("-", "")}`;
const options = `-c search_path=${namespace},public -c statement_timeout=15000 -c lock_timeout=10000`;
const pool = new Pool({
  connectionString: process.env.TEST_DATABASE_URL,
  max: 1,
  allowExitOnIdle: true,
  connectionTimeoutMillis: 5000,
  options,
});
const testDb = drizzle(pool, { schema });

const tables = [
  "branches",
  "users",
  "shift_sessions",
  "leave_types",
  "leave_requests",
  "vacation_requests",
];

const companyA = randomUUID();
const companyB = randomUUID();
const branchCdmx = randomUUID();
const branchTij = randomUUID();
const branchB = randomUUID();
const empA1 = randomUUID();
const empA2 = randomUUID();
const empB1 = randomUUID();
let created = false;

describe("DIA-02D — fuentes reales de días computables en PostgreSQL aislado", () => {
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

    await pool.query(`CREATE SCHEMA "${namespace}"`);
    created = true;
    for (const table of tables) {
      await pool.query(
        `CREATE TABLE "${namespace}".${table} (LIKE public.${table} INCLUDING ALL)`,
      );
    }
    dbHolder.client = testDb;
  });

  beforeEach(async () => {
    await pool.query(`TRUNCATE ${tables.map((t) => `"${namespace}".${t}`).join(",")}`);

    await testDb.insert(schema.branches).values([
      { id: branchCdmx, companyId: companyA, name: "CDMX Centro", timezone: "America/Mexico_City", active: true },
      { id: branchTij, companyId: companyA, name: "Tijuana Norte", timezone: "America/Tijuana", active: true },
      { id: branchB, companyId: companyB, name: "Sucursal B", timezone: "America/Mexico_City", active: true },
    ]);

    await pool.query(
      `INSERT INTO "${namespace}".users (id, name, email, company_id, branch_id, role, active, created_at, updated_at) VALUES
        ($1, 'Nocturno CDMX', $4, $7, $9, 'EMPLEADO', true, now(), now()),
        ($2, 'Solapado TIJ', $5, $7, $10, 'EMPLEADO', true, now(), now()),
        ($3, 'Empleado B', $6, $8, $11, 'EMPLEADO', true, now(), now())`,
      [
        empA1,
        empA2,
        empB1,
        `${randomUUID()}@dia02d.test`,
        `${randomUUID()}@dia02d.test`,
        `${randomUUID()}@dia02d.test`,
        companyA,
        companyB,
        branchCdmx,
        branchTij,
        branchB,
      ],
    );
  });

  afterAll(async () => {
    dbHolder.client = null;
    try {
      if (created) await pool.query(`DROP SCHEMA "${namespace}" CASCADE`);
    } finally {
      await pool.end();
    }
  });

  it("turnos nocturnos que cruzan medianoche UTC caen en el día civil local y no reducen el año", async () => {
    // 2026-12-31 23:30 America/Mexico_City (UTC-6) = 2027-01-01T05:30:00Z
    // 2026-01-01 00:15 America/Tijuana (UTC-8) = 2026-01-01T08:15:00Z
    await testDb.insert(schema.shiftSessions).values([
      {
        id: randomUUID(),
        userId: empA1,
        branchId: branchCdmx,
        startedAt: new Date("2027-01-01T05:30:00Z"),
        endedAt: new Date("2027-01-01T13:30:00Z"),
        status: "COMPLETED",
      },
      {
        id: randomUUID(),
        userId: empA2,
        branchId: branchTij,
        startedAt: new Date("2026-01-01T08:15:00Z"),
        endedAt: new Date("2026-01-01T16:15:00Z"),
        status: "COMPLETED",
      },
    ]);

    const fuentes = await cargarFuentesDiasAguinaldo({
      companyId: companyA,
      anioFiscal: 2026,
      fechaCorte: "2026-12-31",
      hoy: "2026-12-31",
      empleados: [
        { userId: empA1, branchId: branchCdmx },
        { userId: empA2, branchId: branchTij },
      ],
    });

    expect(fuentes.coberturaFuentes).toBe("PARCIAL");
    expect(fuentes.porUsuario[empA1].zona).toBe("America/Mexico_City");
    expect(fuentes.porUsuario[empA1].diasConTurno).toEqual(["2026-12-31"]);
    expect(fuentes.porUsuario[empA2].zona).toBe("America/Tijuana");
    expect(fuentes.porUsuario[empA2].diasConTurno).toEqual(["2026-01-01"]);

    // Un turno aislado NO prueba ausencia el resto del año: propone los 365 días de 2026.
    const propuesta = proponerDiasAguinaldo({
      anioFiscal: 2026,
      fechaAntiguedad: "2025-01-01",
      fechaCorte: "2026-12-31",
      zona: fuentes.porUsuario[empA1].zona,
      diasConTurno: fuentes.porUsuario[empA1].diasConTurno,
      ausencias: fuentes.porUsuario[empA1].ausencias,
    });
    expect(propuesta.diasUsados).toBe(365);
    expect(propuesta.requiereRevision).toBe(false);

    // MANUAL 0 y positivo prevalecen sobre la propuesta auditable.
    const manualCero = proponerDiasAguinaldo({
      anioFiscal: 2026,
      fechaAntiguedad: "2025-01-01",
      fechaCorte: "2026-12-31",
      zona: fuentes.porUsuario[empA1].zona,
      diasConTurno: fuentes.porUsuario[empA1].diasConTurno,
      ausencias: fuentes.porUsuario[empA1].ausencias,
      manual: 0,
    });
    expect(manualCero.diasUsados).toBe(0);
    expect(manualCero.fuente).toBe("MANUAL");
  });

  it("cruza vacaciones y permisos sin duplicar, excluye sin goce aprobados e ignora PENDING y otra empresa", async () => {
    const tipoSinGoceA = randomUUID();
    const tipoPersonalA = randomUUID();
    const tipoSinGoceB = randomUUID();

    await testDb.insert(schema.leaveTypes).values([
      { id: tipoSinGoceA, companyId: companyA, name: "Permiso sin goce", isPaid: false, active: true },
      { id: tipoPersonalA, companyId: companyA, name: "Permiso personal especial", isPaid: true, active: true },
      { id: tipoSinGoceB, companyId: companyB, name: "Permiso sin goce", isPaid: false, active: true },
    ]);

    // Vacación aprobada 2026-06-10..2026-06-12 (3 días) para empA1
    await testDb.insert(schema.vacationRequests).values({
      id: randomUUID(),
      companyId: companyA,
      userId: empA1,
      startDate: new Date("2026-06-10T00:00:00Z"),
      endDate: new Date("2026-06-12T00:00:00Z"),
      totalDays: 3,
      status: "APPROVED",
    });

    // Permiso sin goce APROBADO solapado con vacaciones: 2026-06-11..2026-06-14
    // (11 y 12 quedan protegidos por vacación → sólo 13 y 14 = 2 días NO_COMPUTABLE)
    // + Permiso sin goce PENDING 2026-08-01..2026-08-05 (debe ignorarse)
    // + Permiso sin goce APROBADO en Empresa B (no debe filtrarse a Empresa A)
    await testDb.insert(schema.leaveRequests).values([
      {
        id: randomUUID(),
        companyId: companyA,
        userId: empA1,
        leaveTypeId: tipoSinGoceA,
        startDate: new Date("2026-06-11T00:00:00Z"),
        endDate: new Date("2026-06-14T00:00:00Z"),
        totalDays: 4,
        reason: "Asunto personal A",
        status: "APPROVED",
      },
      {
        id: randomUUID(),
        companyId: companyA,
        userId: empA1,
        leaveTypeId: tipoSinGoceA,
        startDate: new Date("2026-08-01T00:00:00Z"),
        endDate: new Date("2026-08-05T00:00:00Z"),
        totalDays: 5,
        reason: "Pendiente A",
        status: "PENDING",
      },
      {
        id: randomUUID(),
        companyId: companyB,
        userId: empB1,
        leaveTypeId: tipoSinGoceB,
        startDate: new Date("2026-07-01T00:00:00Z"),
        endDate: new Date("2026-07-10T00:00:00Z"),
        totalDays: 10,
        reason: "Asunto personal B",
        status: "APPROVED",
      },
    ]);

    const fuentesA = await cargarFuentesDiasAguinaldo({
      companyId: companyA,
      anioFiscal: 2026,
      fechaCorte: "2026-12-31",
      hoy: "2026-12-31",
      empleados: [{ userId: empA1, branchId: branchCdmx }],
    });
    const propA = proponerDiasAguinaldo({
      anioFiscal: 2026,
      fechaAntiguedad: "2025-01-01",
      fechaCorte: "2026-12-31",
      zona: fuentesA.porUsuario[empA1].zona,
      diasConTurno: fuentesA.porUsuario[empA1].diasConTurno,
      ausencias: fuentesA.porUsuario[empA1].ausencias,
    });
    // 365 - 2 días sin goce fuera de vacaciones (13 y 14 jun) = 363
    expect(propA.diasUsados).toBe(363);
    expect(propA.requiereRevision).toBe(false);

    // Empresa B sólo ve sus propios 10 días sin goce (365 - 10 = 355)
    const fuentesB = await cargarFuentesDiasAguinaldo({
      companyId: companyB,
      anioFiscal: 2026,
      fechaCorte: "2026-12-31",
      hoy: "2026-12-31",
      empleados: [{ userId: empB1, branchId: branchB }],
    });
    const propB = proponerDiasAguinaldo({
      anioFiscal: 2026,
      fechaAntiguedad: "2025-01-01",
      fechaCorte: "2026-12-31",
      zona: fuentesB.porUsuario[empB1].zona,
      diasConTurno: fuentesB.porUsuario[empB1].diasConTurno,
      ausencias: fuentesB.porUsuario[empB1].ausencias,
    });
    expect(propB.diasUsados).toBe(355);
  });
});
