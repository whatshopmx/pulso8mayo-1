import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  AguinaldoDispersionInvalidaError,
  registrarDispersionExcedente,
} from "@/lib/services/aguinaldo-payroll-service";
import { calcularAguinaldoAnual } from "@/lib/services/aguinaldo-service";

/**
 * AGU-04 — Revalidación de bases (REGISTERED/EFFECTIVE), gap y veracidad de la bitácora.
 *
 * Acredita:
 *  - Ambas bases y cálculo del gap funcionan sin regresión (centavos enteros).
 *  - `registrarDispersionExcedente` rechaza base REGISTERED (gap es contingencia, no pago),
 *    montos no enteros/no positivos, motivo vacío y empleado fuera de la empresa.
 *  - En base EFFECTIVE registra `source: "MANUAL"` con actor, motivo y monto exactos,
 *    sin equipararlo a conciliación bancaria.
 */

const getTenantOperatingConfigMock = vi.fn();
const dbSelectResult = vi.hoisted(() => ({ users: [] as Array<{ id: string }> }));
const insertedValues = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[] }));

vi.mock("@/lib/services/tenant-config-service", () => ({
  getTenantOperatingConfig: (...args: unknown[]) => getTenantOperatingConfigMock(...args),
}));

vi.mock("@/lib/db/tenant-context", () => ({
  withCompanyContext: async (
    _ctx: { companyId: string; actorId?: string },
    fn: (tx: unknown) => Promise<unknown>,
  ) => {
    const tx = {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => dbSelectResult.users,
          }),
        }),
      }),
      insert: () => ({
        values: (vals: Record<string, unknown>) => {
          insertedValues.rows.push(vals);
          return {
            returning: async () => [
              {
                id: "disp-001",
                fechaDispersion: new Date("2026-12-15T12:00:00Z"),
                ...vals,
              },
            ],
          };
        },
      }),
    };
    return fn(tx);
  },
}));

describe("AGU-04 — bases REGISTERED/EFFECTIVE y veracidad de bitácora de dispersión", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    dbSelectResult.users = [{ id: "u-1" }];
    insertedValues.rows = [];
  });

  it("calcula ambas bases y el gap sin regresión para caso FORMAL y MIXED", () => {
    const seniorityDate = "2024-01-01";

    // FORMAL: registrado === efectivo → gap 0
    const formalReg = calcularAguinaldoAnual({
      anioFiscal: 2026,
      salarioDiarioCents: 40000,
      seniorityDate,
      diasLaborados: 365,
      aguinaldoDaysMxn: 15,
      umaDailyCents: 11731,
      base: "REGISTERED",
    });
    const formalEf = calcularAguinaldoAnual({
      anioFiscal: 2026,
      salarioDiarioCents: 40000,
      seniorityDate,
      diasLaborados: 365,
      aguinaldoDaysMxn: 15,
      umaDailyCents: 11731,
      base: "EFFECTIVE",
    });
    expect(formalReg.brutoCents).toBe(600000);
    expect(formalReg.exentoCents + formalReg.gravadoCents).toBe(formalReg.brutoCents);
    expect(formalEf.brutoCents - formalReg.brutoCents).toBe(0);

    // MIXED: registrado $400/día, efectivo $600/día → gap = $3,000 (300000 centavos)
    const mixedEf = calcularAguinaldoAnual({
      anioFiscal: 2026,
      salarioDiarioCents: 60000,
      seniorityDate,
      diasLaborados: 365,
      aguinaldoDaysMxn: 15,
      umaDailyCents: 11731,
      base: "EFFECTIVE",
    });
    expect(mixedEf.brutoCents).toBe(900000);
    expect(mixedEf.brutoCents - formalReg.brutoCents).toBe(300000);
    expect(mixedEf.exentoCents).toBe(Math.round(30 * 11731));
    expect(mixedEf.exentoCents + mixedEf.gravadoCents).toBe(mixedEf.brutoCents);
  });

  it("rechaza registrar dispersión en efectivo si la empresa usa base REGISTERED", async () => {
    getTenantOperatingConfigMock.mockResolvedValue({ aguinaldoBase: "REGISTERED" });

    await expect(
      registrarDispersionExcedente("comp-1", {
        userId: "u-1",
        anioFiscal: 2026,
        montoCents: 300000,
        motivo: "Entrega en sobre",
        performedBy: "admin-1",
      }),
    ).rejects.toThrow(AguinaldoDispersionInvalidaError);
    expect(insertedValues.rows).toHaveLength(0);
  });

  it("rechaza montos inválidos, motivo vacío o empleado de otra empresa", async () => {
    getTenantOperatingConfigMock.mockResolvedValue({ aguinaldoBase: "EFFECTIVE" });

    await expect(
      registrarDispersionExcedente("comp-1", {
        userId: "u-1",
        anioFiscal: 2026,
        montoCents: 0,
        motivo: "Entrega",
        performedBy: "admin-1",
      }),
    ).rejects.toThrow(AguinaldoDispersionInvalidaError);

    await expect(
      registrarDispersionExcedente("comp-1", {
        userId: "u-1",
        anioFiscal: 2026,
        montoCents: 100.5,
        motivo: "Entrega",
        performedBy: "admin-1",
      }),
    ).rejects.toThrow(AguinaldoDispersionInvalidaError);

    await expect(
      registrarDispersionExcedente("comp-1", {
        userId: "u-1",
        anioFiscal: 2026,
        montoCents: 300000,
        motivo: "   ",
        performedBy: "admin-1",
      }),
    ).rejects.toThrow(AguinaldoDispersionInvalidaError);

    dbSelectResult.users = [];
    await expect(
      registrarDispersionExcedente("comp-1", {
        userId: "u-other-company",
        anioFiscal: 2026,
        montoCents: 300000,
        motivo: "Entrega verificada",
        performedBy: "admin-1",
      }),
    ).rejects.toThrow(AguinaldoDispersionInvalidaError);
  });

  it("registra entrega MANUAL con actor, motivo recortado y monto exacto en base EFFECTIVE", async () => {
    getTenantOperatingConfigMock.mockResolvedValue({ aguinaldoBase: "EFFECTIVE" });

    const row = await registrarDispersionExcedente("comp-1", {
      userId: "u-1",
      anioFiscal: 2026,
      montoCents: 300000,
      motivo: "  Entrega en efectivo con recibo firmado #42  ",
      performedBy: "admin-1",
    });

    expect(row.source).toBe("MANUAL");
    expect(row.montoCents).toBe(300000);
    expect(row.motivo).toBe("Entrega en efectivo con recibo firmado #42");
    expect(row.performedBy).toBe("admin-1");
    expect(insertedValues.rows).toHaveLength(1);
  });
});
