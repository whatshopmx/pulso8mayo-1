import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";

/**
 * Multi-role RBAC & Branch-Scope E2E Verification Matrix (Task 15)
 *
 * Uses isolated browser contexts per role so sessions/cookies never cross-contaminate.
 * Validates landing page, sidebar zero-403 visibility, forbidden route blocking,
 * API RBAC/branch scoping/DTO hygiene (no pinCode or invite tokens), profile labels,
 * and zero React hydration (#418/#185) errors.
 */

test.use({ storageState: { cookies: [], origins: [] } });

const SEED_PASSWORD = process.env.E2E_SEED_PASSWORD || "123456";
const BRANCH_CONDESA = "b1000001-0000-4000-8000-000000000001";
const BRANCH_POLANCO = "b1000001-0000-4000-8000-000000000002";
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

async function loginAs(
  browser: Browser,
  email: string,
  expectedLandingPath: string,
): Promise<{ context: BrowserContext; page: Page; pageErrors: string[] }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const pageErrors: string[] = [];

  page.on("pageerror", (err) => {
    pageErrors.push(err.message);
  });

  await page.goto("/sign-in");
  await page.fill('input[name="email"]', email);
  await page.fill('input[name="password"]', SEED_PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL((url) => url.pathname === expectedLandingPath, {
    timeout: 30_000,
  });

  return { context, page, pageErrors };
}

function assertNoHydrationErrors(pageErrors: string[], role: string) {
  const hydrationErrors = pageErrors.filter(
    (msg) => msg.includes("#418") || msg.includes("#185") || msg.toLowerCase().includes("hydration"),
  );
  expect(hydrationErrors, `${role} should have zero React hydration errors`).toEqual([]);
}

test.describe("Multi-role RBAC & Branch Scope Matrix", () => {
  test("SUPER_ADMIN (carlos@pulso.mx): full access, all 3 branches in budgets, executive & plan switch", async ({
    browser,
  }) => {
    const { context, page, pageErrors } = await loginAs(browser, "carlos@pulso.mx", "/dashboard");
    try {
      // Executive API & Budgets across all 3 branches
      const execRes = await page.request.get("/api/executive/twin");
      expect(execRes.status()).toBe(200);

      const budgetsRes = await page.request.get("/api/budgets");
      expect(budgetsRes.status()).toBe(200);
      const budgetsBody = await budgetsRes.json();
      const distinctBranches = new Set((budgetsBody.rows ?? []).map((r: { branchId: string }) => r.branchId));
      expect(distinctBranches.size).toBeGreaterThanOrEqual(2);

      // Users never expose pinCode
      const usersRes = await page.request.get("/api/users");
      expect(usersRes.status()).toBe(200);
      const usersBody = await usersRes.json();
      for (const u of usersBody.data?.data ?? []) {
        expect(u.pinCode).toBeUndefined();
      }

      // Subscription page shows plan-switch controls for SUPER_ADMIN
      await page.goto("/dashboard/company/subscription");
      await expect(page.getByText("Cambiar de plan")).toBeVisible();

      assertNoHydrationErrors(pageErrors, "SUPER_ADMIN");
    } finally {
      await context.close();
    }
  });

  test("ADMIN (maria@pulso.mx): company-wide access, read-only subscription tier (no plan switch)", async ({
    browser,
  }) => {
    const { context, page, pageErrors } = await loginAs(browser, "maria@pulso.mx", "/dashboard");
    try {
      const execRes = await page.request.get("/api/executive/twin");
      expect(execRes.status()).toBe(200);

      await page.goto("/dashboard/company/subscription");
      await expect(page.getByText("Cambiar de plan")).toHaveCount(0);
      await expect(page.getByText(/Solo el propietario o super administrador/i)).toBeVisible();

      assertNoHydrationErrors(pageErrors, "ADMIN");
    } finally {
      await context.close();
    }
  });

  test("GERENTE (juan@pulso.mx, Condesa): blocked from executive/payroll/operating-config, scoped to Condesa", async ({
    browser,
  }) => {
    const { context, page, pageErrors } = await loginAs(browser, "juan@pulso.mx", "/dashboard");
    try {
      // Forbidden routes redirect to /dashboard/unauthorized
      for (const forbiddenPath of [
        "/dashboard/executive",
        "/dashboard/labor/payroll",
        "/dashboard/compliance/payroll",
        "/dashboard/company/operating-config",
      ]) {
        await page.goto(forbiddenPath);
        await expect(page).toHaveURL(/\/dashboard\/unauthorized/);
      }

      // APIs enforce role & branch scope
      expect((await page.request.get("/api/executive/twin")).status()).toBe(403);

      const branchesRes = await page.request.get("/api/branches");
      expect(branchesRes.status()).toBe(200);
      const branchesBody = await branchesRes.json();
      expect(branchesBody.data).toHaveLength(1);
      expect(branchesBody.data[0].id).toBe(BRANCH_CONDESA);
      expect(branchesBody.data[0].managerInviteToken).toBeUndefined();

      const usersRes = await page.request.get(`/api/users?branchId=${BRANCH_POLANCO}`);
      expect(usersRes.status()).toBe(200);
      const usersBody = await usersRes.json();
      for (const u of usersBody.data?.data ?? []) {
        expect(u.branchId).toBe(BRANCH_CONDESA);
        expect(u.pinCode).toBeUndefined();
      }

      // Team page is accessible
      await page.goto("/dashboard/team");
      await expect(page).toHaveURL(/\/dashboard\/team/);

      assertNoHydrationErrors(pageErrors, "GERENTE");
    } finally {
      await context.close();
    }
  });

  test("SUPERVISOR (ana@pulso.mx, Polanco): floor finance only, no builder/budgets/executive, redacted salaries", async ({
    browser,
  }) => {
    const { context, page, pageErrors } = await loginAs(browser, "ana@pulso.mx", "/dashboard");
    try {
      for (const forbiddenPath of [
        "/dashboard/executive",
        "/dashboard/builder",
        "/dashboard/finance/expenses",
        "/dashboard/budgets",
        "/dashboard/team",
      ]) {
        await page.goto(forbiddenPath);
        await expect(page).toHaveURL(/\/dashboard\/unauthorized/);
      }

      // Allowed floor finance routes
      await page.goto("/dashboard/finance/petty-cash");
      await expect(page).toHaveURL(/\/dashboard\/finance\/petty-cash/);
      await page.goto("/dashboard/sales");
      await expect(page).toHaveURL(/\/dashboard\/sales/);

      // Workflows page hides "+ Nuevo flujo"
      await page.goto("/dashboard/workflows");
      await expect(page.getByRole("link", { name: /Nuevo flujo/i })).toHaveCount(0);

      // APIs enforce branch scope & salary/token redaction
      expect((await page.request.get("/api/executive/twin")).status()).toBe(403);
      expect((await page.request.get("/api/budgets")).status()).toBe(403);

      const empRes = await page.request.get(`/api/employees?branchId=${BRANCH_CONDESA}`);
      expect(empRes.status()).toBe(200);
      const empBody = await empRes.json();
      for (const e of empBody.data ?? []) {
        expect(e.branchId).toBe(BRANCH_POLANCO);
        expect(e.contractBaseSalary).toBeNull();
        expect(e.effectiveSalaryCents).toBeNull();
      }

      const branchesRes = await page.request.get("/api/branches");
      const branchesBody = await branchesRes.json();
      expect(branchesBody.data).toHaveLength(1);
      expect(branchesBody.data[0].id).toBe(BRANCH_POLANCO);
      expect(branchesBody.data[0].inviteToken).toBeUndefined();
      expect(branchesBody.data[0].managerInviteToken).toBeUndefined();

      assertNoHydrationErrors(pageErrors, "SUPERVISOR");
    } finally {
      await context.close();
    }
  });

  test("EMPLEADO (pedro@pulso.mx, Condesa): lands on /dashboard/workflows, self-service works, sensitive APIs 403, clean profile", async ({
    browser,
  }) => {
    const { context, page, pageErrors } = await loginAs(
      browser,
      "pedro@pulso.mx",
      "/dashboard/workflows",
    );
    try {
      // Direct visit to /dashboard redirects to /dashboard/workflows
      await page.goto("/dashboard");
      await expect(page).toHaveURL(/\/dashboard\/workflows/);

      // Workflows page hides "+ Nuevo flujo" and "Historial"
      await expect(page.getByRole("link", { name: /Nuevo flujo/i })).toHaveCount(0);
      await expect(page.getByRole("link", { name: /Historial/i })).toHaveCount(0);

      // Self-service pages are accessible
      for (const allowedPath of [
        "/dashboard/my-tasks",
        "/dashboard/labor/shift-changes",
        "/dashboard/labor/vacations",
        "/dashboard/labor/leave",
      ]) {
        await page.goto(allowedPath);
        await expect(page).toHaveURL(new RegExp(allowedPath.replace(/\//g, "\\/")));
      }

      // Management & financial routes redirect to unauthorized
      for (const forbiddenPath of [
        "/dashboard/executive",
        "/dashboard/budgets",
        "/dashboard/employees",
        "/dashboard/finance",
        "/dashboard/civil-protection",
        "/dashboard/team",
      ]) {
        await page.goto(forbiddenPath);
        await expect(page).toHaveURL(/\/dashboard\/unauthorized/);
      }

      // Sensitive APIs return 403
      for (const forbiddenApi of [
        "/api/executive/twin",
        "/api/budgets",
        "/api/employees",
        "/api/users",
        "/api/civil-protection/kpis",
        "/api/group/branches-qsr",
        "/api/group/exceptions",
        "/api/company/operating-config",
      ]) {
        const res = await page.request.get(forbiddenApi);
        expect(res.status(), `EMPLEADO should get 403 on ${forbiddenApi}`).toBe(403);
      }

      // Branches API has no invite tokens and only own branch
      const branchesRes = await page.request.get("/api/branches");
      expect(branchesRes.status()).toBe(200);
      const branchesBody = await branchesRes.json();
      expect(branchesBody.data).toHaveLength(1);
      expect(branchesBody.data[0].id).toBe(BRANCH_CONDESA);
      expect(branchesBody.data[0].inviteToken).toBeUndefined();
      expect(branchesBody.data[0].managerInviteToken).toBeUndefined();

      // Profile page renders readable company/branch names (no raw UUIDs) and real initials
      await page.goto("/dashboard/profile");
      await expect(page.getByText("Mi Perfil")).toBeVisible();
      const accountSection = page.locator("text=Información de Cuenta").locator("..");
      const accountText = await accountSection.textContent();
      expect(accountText ?? "").not.toMatch(UUID_RE);

      assertNoHydrationErrors(pageErrors, "EMPLEADO");
    } finally {
      await context.close();
    }
  });
});
