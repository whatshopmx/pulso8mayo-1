import { test, expect } from "../support/faltantes-fixtures";
import { loginFaltantes } from "../support/faltantes-auth";

test("smoke: login UI, tenant API, SQL session and logout use real services", async ({ page, environment }) => {
  const actor = environment.actors[0];
  expect((await page.request.get(`${environment.baseURL}/api/branches`)).status()).toBe(401);
  await loginFaltantes(page, environment.baseURL, actor);

  const response = await page.request.get(`${environment.baseURL}/api/branches`);
  expect(response.status()).toBe(200);
  const body = await response.json();
  expect(body.data.map((branch: { id: string }) => branch.id).sort()).toEqual(actor.branchIds.slice().sort());
  expect(await environment.countSessions(actor.id)).toBe(1);

  const logout = await page.request.post(`${environment.baseURL}/api/auth/sign-out`, {
    headers: { origin: environment.baseURL }, data: {},
  });
  expect(logout.status()).toBe(200);
  expect((await page.request.get(`${environment.baseURL}/api/branches`)).status()).toBe(401);
  expect(await environment.countSessions(actor.id)).toBe(0);
});

test("smoke: second tenant authenticates independently without seeing the first", async ({ page, environment }) => {
  const actor = environment.actors[1];
  await loginFaltantes(page, environment.baseURL, actor);
  const response = await page.request.get(`${environment.baseURL}/api/branches`);
  expect(response.status()).toBe(200);
  const body = await response.json();
  expect(body.data.map((branch: { id: string }) => branch.id)).toEqual(actor.branchIds);
  expect(await environment.countSessions(actor.id)).toBe(1);
  await page.request.post(`${environment.baseURL}/api/auth/sign-out`, {
    headers: { origin: environment.baseURL }, data: {},
  });
  expect(await environment.countSessions(actor.id)).toBe(0);
});
