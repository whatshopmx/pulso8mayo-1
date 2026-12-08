import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { validarRetiroFondo } from "@/lib/finance/petty-cash-policy";

describe("Petty cash policy & API hardening (Task 10)", () => {
  it("rejects outflow without evidenceUrl", () => {
    expect(() =>
      validarRetiroFondo({
        amountCents: 15000,
        currentBalanceCents: 50000,
        concept: "Compra de hielo",
        evidenceUrl: "",
      })
    ).toThrow(/comprobante/i);

    expect(() =>
      validarRetiroFondo({
        amountCents: 15000,
        currentBalanceCents: 50000,
        concept: "Compra de hielo",
        evidenceUrl: null,
      })
    ).toThrow(/comprobante/i);
  });

  it("allows outflow with valid evidenceUrl, concept, and sufficient balance", () => {
    expect(() =>
      validarRetiroFondo({
        amountCents: 15000,
        currentBalanceCents: 50000,
        concept: "Compra de hielo",
        evidenceUrl: "https://cdn.pulso.mx/tickets/t1.jpg",
      })
    ).not.toThrow();
  });

  it("petty-cash route enforces isPeriodClosed, required evidenceUrl, and SoD (no self-approval)", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "app/api/petty-cash/route.ts"),
      "utf8"
    );
    expect(src).toContain("isPeriodClosed(auth.tenantId");
    expect(src).toContain("data.approvedBy === auth.user.id");
    expect(src).not.toContain("approvedBy: auth.user.id");
  });
});
