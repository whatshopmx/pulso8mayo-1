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
});
