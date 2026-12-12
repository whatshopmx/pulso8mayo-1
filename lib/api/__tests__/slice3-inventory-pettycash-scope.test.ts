import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

function walkApiRoutes(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkApiRoutes(full, out);
    else if (entry.name === "route.ts") out.push(full);
  }
  return out;
}

describe("Slice 3 — Inventory tenant scope, petty-cash RBAC, and fail-closed roles", () => {
  it("no API route falls back to ADMIN when session role is missing", () => {
    const root = path.resolve(process.cwd(), "app/api");
    const routes = walkApiRoutes(root);
    const unsafeFallbacks: string[] = [];

    for (const file of routes) {
      const content = fs.readFileSync(file, "utf8");
      if (/role\s*(\?\?|\|\|)\s*['"]ADMIN['"]/.test(content)) {
        unsafeFallbacks.push(path.relative(process.cwd(), file).replace(/\\/g, "/"));
      }
    }

    expect(unsafeFallbacks).toEqual([]);
  });

  it("branch-scoped inventory and petty-cash endpoints enforce assertBranchOfCompany", () => {
    const required = [
      "app/api/inventory/receiving/route.ts",
      "app/api/inventory/low-stock/route.ts",
      "app/api/inventory/reports/variance/route.ts",
      "app/api/inventory/production/suggestions/route.ts",
      "app/api/inventory/suggested-orders/route.ts",
      "app/api/petty-cash/route.ts",
    ];

    for (const rel of required) {
      const content = fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");
      expect(content, `${rel} must call assertBranchOfCompany`).toContain("assertBranchOfCompany(");
    }
  });

  it("petty-cash route requires management role and derives registeredBy from session", () => {
    const content = fs.readFileSync(path.resolve(process.cwd(), "app/api/petty-cash/route.ts"), "utf8");
    expect(content).toContain("withRoleAuth");
    expect(content).toContain("enforceBranchScope");
    expect(content).not.toContain("data.approvedBy || auth.user.id");
    expect(content).toContain("registeredBy: auth.user.id");
    expect(content).toContain("data.approvedBy === auth.user.id");
  });
});
