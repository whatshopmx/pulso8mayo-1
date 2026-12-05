import { describe, it, expect } from "vitest";
import {
  parseInventoryWhatsAppCommand,
  canActorApproveByOperatingConfig,
} from "@/lib/whatsapp/inventory-approval-handler";

describe("INV-REM-15: comandos WhatsApp de inventario gobernados por tenantOperatingConfig", () => {
  it("parsea comandos APROBAR/RECHAZAR para OC y MERMA con motivo opcional", () => {
    expect(parseInventoryWhatsAppCommand("APROBAR OC OC-ROM-2026-001")).toEqual({
      kind: "PO",
      action: "APPROVE",
      target: "OC-ROM-2026-001",
      reason: undefined,
    });
    expect(parseInventoryWhatsAppCommand("rechazar merma abc-123 Precio fuera de presupuesto")).toEqual({
      kind: "WASTE",
      action: "REJECT",
      target: "abc-123",
      reason: "Precio fuera de presupuesto",
    });
    expect(parseInventoryWhatsAppCommand("Hola buenos días")).toBeNull();
  });

  it("respeta managerAutonomy, managerAuthLimitCents y doubleApprovalThresholdCents", () => {
    const mediaConfig = {
      managerAutonomy: "MEDIA",
      managerAuthLimitCents: 100000, // $1,000
      doubleApprovalThresholdCents: 1000000, // $10,000
    };

    expect(
      canActorApproveByOperatingConfig({ role: "EMPLEADO", amountCents: 5000, config: mediaConfig }).allowed,
    ).toBe(false);

    expect(
      canActorApproveByOperatingConfig({ role: "GERENTE", amountCents: 80000, config: mediaConfig }).allowed,
    ).toBe(true);

    expect(
      canActorApproveByOperatingConfig({ role: "GERENTE", amountCents: 150000, config: mediaConfig }).allowed,
    ).toBe(false);

    expect(
      canActorApproveByOperatingConfig({
        role: "GERENTE",
        amountCents: 5000,
        config: { ...mediaConfig, managerAutonomy: "BAJA" },
      }).allowed,
    ).toBe(false);

    expect(
      canActorApproveByOperatingConfig({ role: "ADMIN", amountCents: 2500000, config: mediaConfig }).allowed,
    ).toBe(true);
  });
});
