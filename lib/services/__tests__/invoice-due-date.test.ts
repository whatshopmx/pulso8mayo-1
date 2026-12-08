import { describe, expect, it } from "vitest";
import {
  isValidIsoDay,
  resolveInvoiceDueDate,
  validateInvoiceReschedule,
} from "@/lib/services/invoice-due-date";

describe("invoice-due-date", () => {
  describe("isValidIsoDay", () => {
    it("accepts real calendar dates and rejects invalid ones", () => {
      expect(isValidIsoDay("2026-12-07")).toBe(true);
      expect(isValidIsoDay("2024-02-29")).toBe(true);
      expect(isValidIsoDay("2026-02-29")).toBe(false);
      expect(isValidIsoDay("2026-02-30")).toBe(false);
      expect(isValidIsoDay("2026-13-01")).toBe(false);
      expect(isValidIsoDay("07-12-2026")).toBe(false);
    });
  });

  describe("resolveInvoiceDueDate", () => {
    it("prefers explicit valid dueDate over supplier payment terms", () => {
      expect(
        resolveInvoiceDueDate({
          invoiceDateIso: "2026-11-01T14:30:00",
          explicitDueDate: "2026-11-25",
          supplierPaymentTermsDays: 15,
        }),
      ).toBe("2026-11-25");
    });

    it("adds supplierPaymentTermsDays to emission date when explicitDueDate is omitted", () => {
      expect(
        resolveInvoiceDueDate({
          invoiceDateIso: "2026-11-01T14:30:00",
          explicitDueDate: null,
          supplierPaymentTermsDays: 30,
        }),
      ).toBe("2026-12-01");
    });

    it("falls back to emission date (contado) when supplier has 0 or null credit days", () => {
      expect(
        resolveInvoiceDueDate({
          invoiceDateIso: "2026-11-01T14:30:00",
          supplierPaymentTermsDays: 0,
        }),
      ).toBe("2026-11-01");

      expect(
        resolveInvoiceDueDate({
          invoiceDateIso: "2026-11-01T14:30:00",
          supplierPaymentTermsDays: null,
        }),
      ).toBe("2026-11-01");
    });

    it("rejects dueDate earlier than emission date or invalid calendar dates", () => {
      expect(() =>
        resolveInvoiceDueDate({
          invoiceDateIso: "2026-11-10T10:00:00",
          explicitDueDate: "2026-11-09",
        }),
      ).toThrow(/no puede ser anterior/i);

      expect(() =>
        resolveInvoiceDueDate({
          invoiceDateIso: "2026-11-10T10:00:00",
          explicitDueDate: "2026-02-30",
        }),
      ).toThrow(/formato YYYY-MM-DD/i);
    });
  });

  describe("validateInvoiceReschedule", () => {
    it("allows initial capture without reason when currentDueDate is null", () => {
      expect(
        validateInvoiceReschedule({
          currentDueDate: null,
          newDueDate: "2026-11-15",
          emissionDateIso: "2026-11-01T10:00:00",
          reason: null,
        }),
      ).toEqual({
        normalizedDueDate: "2026-11-15",
        normalizedReason: null,
      });
    });

    it("requires a reason (>= 5 chars) when rescheduling an existing dueDate", () => {
      expect(() =>
        validateInvoiceReschedule({
          currentDueDate: "2026-11-15",
          newDueDate: "2026-11-30",
          emissionDateIso: "2026-11-01T10:00:00",
          reason: "abc",
        }),
      ).toThrow(/motivo/i);

      expect(
        validateInvoiceReschedule({
          currentDueDate: "2026-11-15",
          newDueDate: "2026-11-30",
          emissionDateIso: "2026-11-01T10:00:00",
          reason: "Acuerdo de extensión con proveedor",
        }),
      ).toEqual({
        normalizedDueDate: "2026-11-30",
        normalizedReason: "Acuerdo de extensión con proveedor",
      });
    });

    it("rejects rescheduling before CFDI emission date", () => {
      expect(() =>
        validateInvoiceReschedule({
          currentDueDate: null,
          newDueDate: "2026-10-31",
          emissionDateIso: "2026-11-01T10:00:00",
        }),
      ).toThrow(/no puede ser anterior/i);
    });
  });
});
