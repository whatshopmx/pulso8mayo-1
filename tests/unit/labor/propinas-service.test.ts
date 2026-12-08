import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { distributeWeightedCents } from "@/lib/services/propinas-distribution";

describe("Propinas distribution & role filter (Task 11)", () => {
  it("conserves 100% of cents when splitting 100,000 cents across 3 equal employees", () => {
    const res = distributeWeightedCents(100_000, [
      { userId: "u-1", hoursWorked: 8 },
      { userId: "u-2", hoursWorked: 8 },
      { userId: "u-3", hoursWorked: 8 },
    ]);

    expect(res.totalDistributedCents).toBe(100_000);
    const sum = res.asignaciones.reduce((a, b) => a + b.assignedAmountCents, 0);
    expect(sum).toBe(100_000);
    expect(res.asignaciones.map((a) => a.assignedAmountCents)).toEqual([33334, 33333, 33333]);
  });

  it("allocates proportionally to hours worked from shiftSessions without losing cents", () => {
    const res = distributeWeightedCents(10_001, [
      { userId: "u-a", hoursWorked: 8 },
      { userId: "u-b", hoursWorked: 4 },
    ]);

    expect(res.totalDistributedCents).toBe(10_001);
    expect(res.asignaciones.find((a) => a.userId === "u-a")?.assignedAmountCents).toBe(6667);
    expect(res.asignaciones.find((a) => a.userId === "u-b")?.assignedAmountCents).toBe(3334);
  });

  it("propinas-service includes EMPLEADO (not inverted management-only filter) and reads shiftSessions", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "lib/services/propinas-service.ts"),
      "utf8"
    );
    expect(src).toContain('u.role === "EMPLEADO"');
    expect(src).toContain("from(shiftSessions)");
    expect(src).toContain("distributeWeightedCents");
  });
});
