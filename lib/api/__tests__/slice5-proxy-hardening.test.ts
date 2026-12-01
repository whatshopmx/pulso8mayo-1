import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

describe("Slice 5 — proxy.ts fail-closed auth and no duplicate session fetch on API routes", () => {
  it("dashboard/onboarding fails closed when session verification returns null", () => {
    const content = fs.readFileSync(path.resolve(process.cwd(), "proxy.ts"), "utf8");
    expect(content).toContain("if (!authData?.user)");
    expect(content).not.toContain("Session verification error, allowing with cookie");
    expect(content).not.toContain("if (!authData && !sessionCookie)");
  });

  it("API rate limiting does not call verifySession() on every request", () => {
    const content = fs.readFileSync(path.resolve(process.cwd(), "proxy.ts"), "utf8");
    const apiBlockStart = content.indexOf('if (isApiRoute && !request.nextUrl.pathname.startsWith("/api/auth"))');
    const dashboardBlockStart = content.indexOf("if (isDashboardRoute || isOnboardingRoute)");
    expect(apiBlockStart).toBeGreaterThan(-1);
    expect(dashboardBlockStart).toBeGreaterThan(apiBlockStart);
    const apiBlock = content.slice(apiBlockStart, dashboardBlockStart);
    expect(apiBlock).not.toContain("verifySession(");
  });
});
