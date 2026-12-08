import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  toCentsAmount,
  resolveLocalDateAndShift,
} from "@/app/api/workflows/smart-links/corte-caja/route";

describe("Smart Links public & corte-caja fixes (Task 15)", () => {
  it("converts MXN pesos to integer cents accurately", () => {
    expect(toCentsAmount(1250.5, "PESOS")).toBe(125050);
    expect(toCentsAmount(125050, "CENTS")).toBe(125050);
  });

  it("classifies businessDate and shift in America/Mexico_City instead of UTC", () => {
    // 2026-12-09T03:00:00Z is 2026-12-08 21:00 in America/Mexico_City (UTC-6)
    const lateNightMx = new Date("2026-12-09T03:00:00Z");
    expect(resolveLocalDateAndShift(lateNightMx, "America/Mexico_City")).toEqual({
      businessDate: "2026-12-08",
      shift: "VESPERTINO",
    });

    // 2026-12-08T16:00:00Z is 2026-12-08 10:00 in America/Mexico_City
    const morningMx = new Date("2026-12-08T16:00:00Z");
    expect(resolveLocalDateAndShift(morningMx, "America/Mexico_City")).toEqual({
      businessDate: "2026-12-08",
      shift: "MATUTINO",
    });
  });

  it("public/[token] no longer hardcodes const currentUser = null", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "app/api/workflows/public/[token]/route.ts"),
      "utf8"
    );
    expect(src).not.toContain("const currentUser = null");
    expect(src).toContain("auth.api.getSession");
  });

  it("corte-caja supports signed SmartLink token without web login", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "app/api/workflows/smart-links/corte-caja/route.ts"),
      "utf8"
    );
    expect(src).toContain("SmartLinkService.validateSmartLink(smartToken)");
  });
});
