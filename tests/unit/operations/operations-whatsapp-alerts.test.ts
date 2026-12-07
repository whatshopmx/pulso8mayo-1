import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  buildDeliveryOutageWhatsAppMessage,
  buildHandoffWhatsAppMessage,
  buildOilAlertWhatsAppMessage,
} from "@/lib/services/operations-whatsapp-alerts";

describe("Operations WhatsApp alerts — message formatting & route hooks", () => {
  it("builds clear Spanish WhatsApp messages with deep links for handoff, oil, and delivery", () => {
    const handoffMsg = buildHandoffWhatsAppMessage({
      branchName: "Sucursal Roma",
      outgoingShift: "MATUTINO",
      incomingShift: "VESPERTINO",
      itemCount: 3,
      summaryNotes: "Falta proveedor de hielo",
      appUrl: "https://pulso.mx",
    });
    expect(handoffMsg).toContain("Sucursal Roma");
    expect(handoffMsg).toContain("MATUTINO → VESPERTINO");
    expect(handoffMsg).toContain("Pendientes transferidos: 3");
    expect(handoffMsg).toContain("https://pulso.mx/dashboard/operations?tab=handoff");

    const oilMsg = buildOilAlertWhatsAppMessage({
      branchName: "Sucursal Condesa",
      stationName: "Freidora 1",
      readingValue: 28,
      unit: "TPM_PERCENT",
      maxAllowedValue: 24,
      actionRequired: "DISCARD_AND_CLEAN",
      appUrl: "https://pulso.mx",
    });
    expect(oilMsg).toContain("Sucursal Condesa");
    expect(oilMsg).toContain("Freidora 1");
    expect(oilMsg).toContain("28 % TPM");
    expect(oilMsg).toContain("Descartar aceite y limpiar freidora");
    expect(oilMsg).toContain("https://pulso.mx/dashboard/operations?tab=inocuidad");

    const deliveryMsg = buildDeliveryOutageWhatsAppMessage({
      branchName: "Sucursal Polanco",
      channel: "UBER_EATS",
      reason: "Saturación cocina en rush",
      estimatedDowntimeMinutes: 45,
      appUrl: "https://pulso.mx",
    });
    expect(deliveryMsg).toContain("Uber Eats");
    expect(deliveryMsg).toContain("Sucursal Polanco");
    expect(deliveryMsg).toContain("45 min est.");
    expect(deliveryMsg).toContain("https://pulso.mx/dashboard/operations?tab=delivery");
  });

  it("wires WhatsApp dispatch into handoff, oil, and delivery routes and adds wa.me share in ShiftHandoffsPanel", () => {
    const handoffRoute = fs.readFileSync(
      path.resolve(process.cwd(), "app/api/operations/shift-handoffs/route.ts"),
      "utf8",
    );
    expect(handoffRoute).toContain("notifyShiftHandoffCreated(");

    const oilRoute = fs.readFileSync(
      path.resolve(process.cwd(), "app/api/operations/oil-measurements/route.ts"),
      "utf8",
    );
    expect(oilRoute).toContain("notifyOilOutOfRange(");

    const deliveryRoute = fs.readFileSync(
      path.resolve(process.cwd(), "app/api/operations/delivery-availability/route.ts"),
      "utf8",
    );
    expect(deliveryRoute).toContain("notifyDeliveryOutageThreshold(");

    const panel = fs.readFileSync(
      path.resolve(process.cwd(), "components/operations/shift-handoffs-panel.tsx"),
      "utf8",
    );
    expect(panel).toContain("https://wa.me/?text=");
  });
});
