import { expect, type Page } from "@playwright/test";

export async function loginFaltantes(page: Page, baseURL: string, actor: { email: string; password: string }) {
  await page.goto(`${baseURL}/sign-in`);
  await page.locator('input[name="email"]').fill(actor.email);
  await page.locator('input[name="password"]').fill(actor.password);
  await page.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(url => url.pathname.startsWith("/dashboard"));
}
