import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { POST as receivePhotoPost } from "@/app/api/whatsapp/receive-photo/route";
import { POST as socketPost } from "@/app/api/socket/route";

describe("Slice 2 — Security hardening for communications, receive-photo, and socket", () => {
  it("POST /api/whatsapp/receive-photo is disabled with 410 Gone", async () => {
    const res = await receivePhotoPost();
    expect(res.status).toBe(410);
  });

  it("POST /api/socket is disabled with 410 Gone", async () => {
    const res = await socketPost();
    expect(res.status).toBe(410);
  });

  it("app/api/communications/route.ts enforces session auth and tenant isolation", () => {
    const file = path.resolve(process.cwd(), "app/api/communications/route.ts");
    const content = fs.readFileSync(file, "utf8");

    expect(content).toContain("export const GET = withTenantAuth");
    expect(content).toContain("export const POST = withRoleAuth");
    expect(content).toContain("export const PATCH = withTenantAuth");
    expect(content).not.toContain("searchParams.get('companyId')");
    expect(content).not.toContain("validated.data.userId");
    expect(content).toContain("auth.tenantId");
    expect(content).toContain("auth.user.id");
  });
});
