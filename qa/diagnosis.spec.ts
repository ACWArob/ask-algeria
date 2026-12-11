/** Page bugs from the 2026-12-09 diagnosis. */
import { expect, test, type BrowserContext } from "@playwright/test";

// One sign-in per worker: the login route allows only a few a minute.
let cookies: Awaited<ReturnType<BrowserContext["cookies"]>> = [];
test.beforeAll(async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL });
  const res = await context.request.post("/api/login", { data: { password: "local-journey-fixture" } });
  expect(res.ok()).toBe(true);
  cookies = await context.cookies();
  await context.close();
});
test.beforeEach(({ context }) => context.addCookies(cookies));

test("every menu item is visible on desktop and the current one on a phone", async ({ page }) => {
  for (const lang of ["en", "fr", "ar", "dz"]) {
    await page.goto(`/glossary?lang=${lang}`);
    const nav = page.locator("header nav");
    const desktop = (page.viewportSize()?.width ?? 0) >= 1024;
    const links = desktop ? nav.locator("a") : nav.locator("[aria-current=page]");
    await expect(async () => {
      const box = (await nav.boundingBox())!;
      for (const link of await links.all()) {
        const b = (await link.boundingBox())!;
        expect(b.x, `${lang}: ${await link.textContent()}`).toBeGreaterThanOrEqual(box.x - 1);
        expect(b.x + b.width, `${lang}: ${await link.textContent()}`).toBeLessThanOrEqual(box.x + box.width + 1);
      }
    }).toPass();
  }
});

test("pressing Enter twice sends one question and shows no error", async ({ page }) => {
  await page.goto("/?lang=en");
  const field = page.locator("#question");
  await expect(async () => {
    await field.fill("How do I renew my passport in Algiers?");
    await expect(page.locator("button[type=submit]").first()).toBeEnabled({ timeout: 500 });
  }).toPass();
  await field.press("Enter");
  await field.press("Enter");
  await expect(page.locator("li.group")).toHaveCount(1);
  await expect(page.getByText(/type a question/i)).toHaveCount(0);
});

test("a follow-up during a written answer keeps the first results", async ({ page }) => {
  await page.route("**/api/ask", () => {}); // never answers
  await page.goto("/?lang=en");
  const field = page.locator("#question");
  await expect(async () => {
    await field.fill("How do I renew my passport in Algiers?");
    await expect(page.locator("button[type=submit]").first()).toBeEnabled({ timeout: 500 });
  }).toPass();
  await field.press("Enter");
  const written = page.getByRole("button", { name: /written answer/i });
  await written.click();
  await expect(written).toHaveCount(0);
  await field.fill("How do I get a nationality certificate?");
  await field.press("Enter");
  await expect(page.locator("li.group").first().getByRole("button", { name: /written answer/i })).toBeVisible();
});

test("the contact form does not drop a half-typed reply address", async ({ page }) => {
  let sent = 0;
  await page.route("**/api/feedback", (route) => {
    sent++;
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto("/about?lang=en#contact");
  const send = page.locator("form").filter({ has: page.locator("#contact-message") }).locator("button[type=submit]");
  await expect(async () => {
    await page.locator("#contact-message").fill("");
    await page.locator("#contact-message").fill("A link is broken");
    await expect(send).toBeEnabled({ timeout: 500 });
  }).toPass();
  await page.locator("#contact-email").fill("karim@gmail");
  await send.click();
  await expect(page.locator("#contact-email")).toHaveAttribute("aria-invalid", "true");
  expect(sent).toBe(0);
  await page.locator("#contact-email").fill("karim@gmail.com");
  await send.click();
  await expect.poll(() => sent).toBe(1);
});

test("a missing guide or consulate is titled Page not found", async ({ page }) => {
  for (const path of ["/services/nope", "/embassies/nope"]) {
    await page.goto(`${path}?lang=en`);
    await expect(page).toHaveTitle(/^Page not found/);
  }
});
