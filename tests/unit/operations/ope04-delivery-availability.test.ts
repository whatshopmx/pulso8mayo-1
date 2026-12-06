/**
 * OPE-04 — Pruebas V1 (reglas puras) + V3 HTTP (`/api/operations/delivery-availability`).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { evaluateDeliveryAvailabilityEvent } from "@/lib/services/delivery-availability-rules";

const mocks = vi.hoisted(() => ({
  auth: {
    tenantId: "11111111-1111-4111-8111-111111111111",
    user: {
      id: "u-ger",
      role: "GERENTE",
      branchId: "22222222-2222-4222-8222-222222222222",
    },
  },
  recordDeliveryAvailability: vi.fn(),
  listDeliveryAvailability: vi.fn(),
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

vi.mock("@/lib/services/delivery-availability-service", () => ({
  recordDeliveryAvailability: mocks.recordDeliveryAvailability,
  listDeliveryAvailability: mocks.listDeliveryAvailability,
}));

import { GET, POST } from "@/app/api/operations/delivery-availability/route";

const BRANCH_A = "22222222-2222-4222-8222-222222222222";
const BRANCH_B = "33333333-3333-4333-8333-333333333333";

describe("OPE-04 — Reglas puras de disponibilidad delivery manual (V1)", () => {
  it("exige motivo para OFFLINE, dispara alerta por umbral y nunca afirma control remoto", () => {
    expect(
      evaluateDeliveryAvailabilityEvent({ channel: "UBER_EATS", status: "OFFLINE", reason: "" }),
    ).toMatchObject({ ok: false });

    const shortOffline = evaluateDeliveryAvailabilityEvent({
      channel: "UBER_EATS",
      status: "OFFLINE",
      reason: "Saturación temporal de cocina",
      estimatedDowntimeMinutes: 15,
      recentOfflineEvents24h: 0,
    });
    expect(shortOffline).toMatchObject({
      ok: true,
      evaluation: {
        controlMode: "MANUAL_REPORTED",
        remoteControlVerified: false,
        thresholdAlertTriggered: false,
      },
    });

    const overThreshold = evaluateDeliveryAvailabilityEvent({
      channel: "RAPPI",
      status: "OFFLINE",
      reason: "Falta de empaques",
      estimatedDowntimeMinutes: 45,
      recentOfflineEvents24h: 0,
    });
    expect(overThreshold).toMatchObject({
      ok: true,
      evaluation: {
        controlMode: "MANUAL_REPORTED",
        remoteControlVerified: false,
        thresholdAlertTriggered: true,
        severity: "high",
      },
    });
  });
});

describe("OPE-04 — Contrato HTTP V3 (/api/operations/delivery-availability)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.recordDeliveryAvailability.mockResolvedValue({
      record: { id: "rec-1", channel: "UBER_EATS", status: "OFFLINE", controlMode: "MANUAL_REPORTED" },
      evaluation: { controlMode: "MANUAL_REPORTED", remoteControlVerified: false, thresholdAlertTriggered: true },
    });
    mocks.listDeliveryAvailability.mockResolvedValue([{ id: "rec-1", channel: "UBER_EATS", status: "OFFLINE" }]);
  });

  it("registra disponibilidad manual con remoteControlVerified=false y bloquea otra sucursal (403)", async () => {
    const postOk = await POST(
      new NextRequest("http://localhost/api/operations/delivery-availability", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branchId: BRANCH_A,
          channel: "UBER_EATS",
          status: "OFFLINE",
          reason: "Cocina saturada en rush",
          estimatedDowntimeMinutes: 40,
        }),
      }),
    );
    expect(postOk.status).toBe(200);
    const body = await postOk.json();
    expect(body.data.remoteControlVerified).toBe(false);
    expect(body.data.controlMode).toBe("MANUAL_REPORTED");

    const postForbidden = await POST(
      new NextRequest("http://localhost/api/operations/delivery-availability", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branchId: BRANCH_B,
          channel: "RAPPI",
          status: "ONLINE",
        }),
      }),
    );
    expect(postForbidden.status).toBe(403);

    const getRes = await GET(
      new NextRequest(`http://localhost/api/operations/delivery-availability?branchId=${BRANCH_A}`),
    );
    expect(getRes.status).toBe(200);
    const getBody = await getRes.json();
    expect(getBody.data.remoteControlVerified).toBe(false);
  });

  it("la UI muestra estado actual por canal con reactivación en 1 clic, sucursal y sin text-[10px]", () => {
    const ui = fs.readFileSync(
      path.resolve(process.cwd(), "components/operations/delivery-availability-panel.tsx"),
      "utf8",
    );
    expect(ui).toContain("currentChannelStates");
    expect(ui).toContain("Marcar activo");
    expect(ui).toContain("showBranchColumn");
    expect(ui).not.toContain("text-[10px]");
  });
});
