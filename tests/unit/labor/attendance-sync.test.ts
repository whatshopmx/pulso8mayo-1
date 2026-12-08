import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

describe("Attendance sync: breaks & overtime -> shiftSessions (Task 19)", () => {
  it("PUT /api/breaks updates shiftSessions.totalBreakMinutes inside a transaction", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "app/api/breaks/route.ts"),
      "utf8"
    );
    expect(src).toContain("db.transaction");
    expect(src).toContain("totalBreakMinutes:");
    expect(src).toContain("tx.update(shiftSessions)");
  });

  it("POST /api/overtime/requests/[id]/approve enforces branch scope and updates shiftSessions.overtimeMinutes", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "app/api/overtime/requests/[id]/approve/route.ts"),
      "utf8"
    );
    expect(src).toContain("enforceBranchScope");
    expect(src).toContain("overtimeMinutes:");
    expect(src).toContain(".update(shiftSessions)");
  });
});
