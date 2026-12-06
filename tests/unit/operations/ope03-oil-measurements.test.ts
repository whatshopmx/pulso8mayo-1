/**
 * OPE-03.aceite — Pruebas V1 (reglas puras) + V3 HTTP (`/api/operations/oil-measurements`).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import {
  evaluateOilMeasurement,
  validateOilReplacement,
} from "@/lib/services/oil-measurement-rules";

const mocks = vi.hoisted(() => ({
  auth: {
    tenantId: "11111111-1111-4111-8111-111111111111",
    user: {
      id: "u-ger",
      role: "GERENTE",
      branchId: "22222222-2222-4222-8222-222222222222",
    },
  },
  recordOilMeasurement: vi.fn(),
  markOilMeasurementReplaced: vi.fn(),
  listOilMeasurements: vi.fn(),
}));

vi.mock("@/lib/api/with-auth", () => ({
  withTenantAuth:
    (handler: (req: NextRequest, ctx: { auth: typeof mocks.auth }) => Promise<Response>) =>
    async (req: NextRequest) => {
      try {
        return await handler(req, { auth: mocks.auth });
      } catch (err: unknown) {
        const e = err as { statusCode?: number; message?: string };
        return new Response(JSON.stringify({ error: e.message ?? "error" }), {
          status: e.statusCode ?? 500,
          headers: { "Content-Type": "application/json" },
        });
      }
    },
}));

vi.mock("@/lib/services/oil-measurement-service", () => ({
  recordOilMeasurement: mocks.recordOilMeasurement,
  markOilMeasurementReplaced: mocks.markOilMeasurementReplaced,
  listOilMeasurements: mocks.listOilMeasurements,
}));

import { GET, PATCH, POST } from "@/app/api/operations/oil-measurements/route";

const BRANCH_A = "22222222-2222-4222-8222-222222222222";
const BRANCH_B = "33333333-3333-4333-8333-333333333333";
const MEAS_1 = "55555555-5555-4555-8555-555555555555";

describe("OPE-03.aceite — Reglas puras de medición y recambio (V1)", () => {
  it("evalúa rango TPM, límite vigente y acción automática fuera de rango", () => {
    const ok = evaluateOilMeasurement({ readingValue: 18.5, unit: "TPM_PERCENT" });
    expect(ok).toMatchObject({
      ok: true,
      evaluation: {
        readingValue: 18.5,
        maxAllowedValue: 24,
        outOfRange: false,
        actionRequired: "NONE",
      },
    });

    const high = evaluateOilMeasurement({ readingValue: 25.5, unit: "TPM_PERCENT" });
    expect(high).toMatchObject({
      ok: true,
      evaluation: {
        outOfRange: true,
        actionRequired: "REPLACE_OIL",
        severity: "high",
      },
    });

    const critical = evaluateOilMeasurement({ readingValue: 28.0, unit: "TPM_PERCENT" });
    expect(critical).toMatchObject({
      ok: true,
      evaluation: {
        outOfRange: true,
        actionRequired: "DISCARD_AND_CLEAN",
        severity: "critical",
      },
    });

    expect(evaluateOilMeasurement({ readingValue: -1, unit: "TPM_PERCENT" })).toMatchObject({ ok: false });
    expect(validateOilReplacement({ oilReplaced: true, replacedBy: "" })).toMatchObject({ ok: false });
    expect(validateOilReplacement({ oilReplaced: true, replacedBy: "u-coc" })).toEqual({ ok: true });
  });
});

describe("OPE-03.aceite — Contrato HTTP V3 (/api/operations/oil-measurements)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.recordOilMeasurement.mockResolvedValue({
      id: MEAS_1,
      outOfRange: true,
      actionRequired: "REPLACE_OIL",
      actionExceptionId: "exc-oil-1",
      evidenceUrl: "https://evidence.local/oil.jpg",
    });
    mocks.markOilMeasurementReplaced.mockResolvedValue({
      id: MEAS_1,
      oilReplaced: true,
      replacedBy: "u-ger",
    });
    mocks.listOilMeasurements.mockResolvedValue([
      { id: MEAS_1, stationName: "Freidora 1", readingValue: "25.50", evidenceUrl: "https://evidence.local/oil.jpg" },
    ]);
  });

  it("registra medición con evidencia, genera acción fuera de rango, registra recambio y bloquea otra sucursal (403)", async () => {
    const postOk = await POST(
      new NextRequest("http://localhost/api/operations/oil-measurements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branchId: BRANCH_A,
          stationName: "Freidora 1",
          readingValue: 25.5,
          unit: "TPM_PERCENT",
          evidenceUrl: "https://evidence.local/oil.jpg",
        }),
      }),
    );
    expect(postOk.status).toBe(200);
    expect(mocks.recordOilMeasurement).toHaveBeenCalledTimes(1);

    const postForbidden = await POST(
      new NextRequest("http://localhost/api/operations/oil-measurements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branchId: BRANCH_B,
          stationName: "Freidora 2",
          readingValue: 20,
          unit: "TPM_PERCENT",
        }),
      }),
    );
    expect(postForbidden.status).toBe(403);

    const patchOk = await PATCH(
      new NextRequest("http://localhost/api/operations/oil-measurements", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          measurementId: MEAS_1,
          branchId: BRANCH_A,
          evidenceUrl: "https://evidence.local/oil-replaced.jpg",
        }),
      }),
    );
    expect(patchOk.status).toBe(200);
    expect(mocks.markOilMeasurementReplaced).toHaveBeenCalledWith(
      expect.objectContaining({ measurementId: MEAS_1, replacedBy: "u-ger" }),
    );

    const getRes = await GET(
      new NextRequest(`http://localhost/api/operations/oil-measurements?branchId=${BRANCH_A}`),
    );
    expect(getRes.status).toBe(200);
  });

  it("la UI lee outOfRange/actionRequired reales (no m.status) y el servicio resuelve la excepción al reemplazar", () => {
    const ui = fs.readFileSync(
      path.resolve(process.cwd(), "components/operations/oil-measurements-panel.tsx"),
      "utf8",
    );
    expect(ui).toContain("row.outOfRange");
    expect(ui).toContain("row.actionRequired");
    expect(ui).not.toContain('m.status === "OK"');
    expect(ui).not.toContain("text-[10px]");

    const svc = fs.readFileSync(
      path.resolve(process.cwd(), "lib/services/oil-measurement-service.ts"),
      "utf8",
    );
    expect(svc).toContain("ExceptionService.resolve(");
  });
});
