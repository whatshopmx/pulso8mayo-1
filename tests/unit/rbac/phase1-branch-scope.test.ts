import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const BRANCH_SCOPED_ENDPOINTS = [
  "app/api/civil-protection/drills/[id]/route.ts",
  "app/api/civil-protection/exits/[id]/route.ts",
  "app/api/civil-protection/extinguishers/[id]/route.ts",
  "app/api/compliance/nom-035/action-plan/route.ts",
  "app/api/compliance/action-plans/[id]/lifecycle/route.ts",
  "app/api/workflows/history/route.ts",
  "app/api/compliance/corporate-status/route.ts",
  "app/api/analytics/compliance/route.ts",
  "app/api/analytics/predictions/route.ts",
  "app/api/equipment/stats/route.ts",
];

describe("Branch scope enforcement across Civil Protection, Compliance & Analytics (Tasks 7-8)", () => {
  it.each(BRANCH_SCOPED_ENDPOINTS)("%s enforces branch scope", (relPath) => {
    const src = fs.readFileSync(path.resolve(process.cwd(), relPath), "utf8");
    expect(src).toMatch(/enforceBranchScope|getAccessibleBranchIds|resolveEquipmentScope/);
  });
});
