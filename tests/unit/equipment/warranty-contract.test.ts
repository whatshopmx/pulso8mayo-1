import { describe, expect, it } from "vitest";
import { warrantyInputSchema, warrantyTiming, warrantyStatusLabel } from "@/lib/equipment/warranty";

const input = { provider: "Fabricante", startDate: "2026-01-01", endDate: "2026-12-24" };
describe("Warranty civil validity and input", () => {
  it("keeps zero warning days and treats expiry as the complete displayed day", () => {
    expect(warrantyInputSchema.parse({ ...input, alertDaysBefore: 0 }).alertDaysBefore).toBe(0);
    expect(warrantyTiming(input.startDate, input.endDate, 0, new Date("2026-12-24T05:59:59Z")).due).toBe(false);
    expect(warrantyTiming(input.startDate, input.endDate, 0, new Date("2026-12-24T06:00:00Z"))).toMatchObject({ due: true, expired: false, daysRemaining: 0 });
    expect(warrantyTiming(input.startDate, input.endDate, 0, new Date("2026-12-25T06:00:00Z")).expired).toBe(true);
  });
  it.each([{ endDate: "2025-01-01" }, { startDate: "2026-02-30" }, { alertDaysBefore: -1 }, { alertDaysBefore: 1.5 }, { maxClaims: 0 }, { maxClaims: 2147483648 }, { warrantyDocumentUrl: "javascript:alert(1)" }])("rejects invalid input %j", value => {
    expect(warrantyInputSchema.safeParse({ ...input, ...value }).success).toBe(false);
  });
  it("supports existing local files and HTTP documents", () => {
    expect(warrantyInputSchema.safeParse({ ...input, warrantyDocumentUrl: "/uploads/warranty.pdf", purchaseReceiptUrl: "https://example.test/receipt.pdf" }).success).toBe(true);
    expect(warrantyInputSchema.safeParse({ ...input, warrantyDocumentUrl: "//external.test/file" }).success).toBe(false);
  });
  it("does not present expired or future ACTIVE records as currently valid", () => {
    const now = new Date("2027-01-01T12:00:00Z");
    expect(warrantyStatusLabel({ ...input, status: "ACTIVE" }, now)).toBe("Vencida");
    expect(warrantyStatusLabel({ ...input, startDate: "2028-01-01", endDate: "2029-01-01", status: "ACTIVE" }, now)).toBe("Aún no inicia");
    expect(warrantyStatusLabel({ ...input, status: "VOID" }, now)).toBe("Anulada");
  });
});
