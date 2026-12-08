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

describe("OWNER API role coverage", () => {
  it("every API route role allowlist that permits ADMIN also permits OWNER", () => {
    const root = path.resolve(process.cwd(), "app/api");
    const routes = walkApiRoutes(root);
    const missingOwner: string[] = [];

    for (const file of routes) {
      const content = fs.readFileSync(file, "utf8");
      if (!/(withRoleAuth|requireRoleAuth|requireRoleApi|ALLOWED_ROLES|ROLES_)/.test(content)) {
        continue;
      }
      if (content.includes('"ADMIN"') || content.includes("'ADMIN'")) {
        if (!content.includes('"OWNER"') && !content.includes("'OWNER'")) {
          missingOwner.push(path.relative(process.cwd(), file).replace(/\\/g, "/"));
        }
      }
    }

    expect(missingOwner).toEqual([]);
  });

  it("includes OWNER in MANAGEMENT_ROLES and IMSS access helpers", () => {
    const requireRoleSrc = fs.readFileSync(
      path.resolve(process.cwd(), "lib/rbac/require-role.ts"),
      "utf8"
    );
    expect(requireRoleSrc).toMatch(/MANAGEMENT_ROLES[^;]*'OWNER'/);

    const imssHttpSrc = fs.readFileSync(
      path.resolve(process.cwd(), "lib/services/compliance/imss-http.ts"),
      "utf8"
    );
    expect(imssHttpSrc).toMatch(/canConfigureImss[\s\S]*?'OWNER'/);
    expect(imssHttpSrc).toMatch(/imssAccess[\s\S]*?'OWNER'/);
    expect(imssHttpSrc).toMatch(/imssConfigAccess[\s\S]*?'OWNER'/);
  });

  it("exposes functionalProfile in better-auth additionalFields and uses isBranchScopedRole in tenant-context", () => {
    const authSrc = fs.readFileSync(path.resolve(process.cwd(), "lib/auth.ts"), "utf8");
    expect(authSrc).toContain("functionalProfile:");

    const tenantCtxSrc = fs.readFileSync(
      path.resolve(process.cwd(), "lib/tenant-context.ts"),
      "utf8"
    );
    expect(tenantCtxSrc).toContain("isBranchScopedRole");
  });
});
