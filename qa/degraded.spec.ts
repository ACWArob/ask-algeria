/** Limits, busy and error states in the browser: always a message, never a blank turn or an error page. */
import { expect, test, type BrowserContext, type Page, type Route } from "@playwright/test";

const question = "How do I renew my passport in Algiers?";

// One sign-in per worker: the login route allows only a few a minute.
let cookies: Awaited<ReturnType<BrowserContext["cookies"]>> = [];
test.beforeAll(async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL });
  const res = await context.request.post("/api/login", { data: { password: "local-journey-fixture" } });
  expect(res.ok()).toBe(true);
  cookies = await context.cookies();
  await context.close();
});

test.beforeEach(async ({ context, page }) => {
  await context.addCookies(cookies);
  await page.goto("/?lang=en");
  await expect(page.locator("#question")).toBeVisible();
});

async function send(page: Page, text = question) {
  const field = page.locator("#question");
  // The button stays disabled until the page has hydrated.
  const submit = page.locator("form").filter({ has: field }).locator("button[type=submit]");
  await expect(async () => {
    await field.fill("");
    await field.fill(text);
    await expect(submit).toBeEnabled({ timeout: 500 });
  }).toPass();
  await submit.click();
}

const written = (page: Page) => page.getByRole("button", { name: /written answer/i });

/** Free results first, then a written answer that gets `reply` from the server. */
async function writtenAnswer(page: Page, reply: (route: Route) => Promise<void>) {
  await page.route("**/api/ask", reply);
  await send(page);
  await written(page).click();
}

for (const [name, status, message] of [
  ["flood guard", 429, "You're asking very quickly"],
  ["server error", 500, "Something went wrong"],
] as const) {
  test(`written answer: ${name} shows a message and keeps the free results`, async ({ page }) => {
    await writtenAnswer(page, (r) => r.fulfill({ status, contentType: "application/json", body: '{"error":"x"}' }));
    await expect(page.getByRole("alert").filter({ hasText: message })).toBeVisible();
    await expect(written(page)).toBeVisible();
  });
}

for (const [name, body] of [
  ["an empty reply", ""],
  ["a reply cut off after the first line", '{"type":"meta","answerLang":"en","detectedLang":"en","sources":[]}\n'],
  ["a network sign-in page instead of the answer", "<!DOCTYPE html>\n<html><body>Recharge your data plan</body></html>"],
] as const) {
  test(`written answer: ${name} is an error, not a blank answer`, async ({ page }) => {
    await writtenAnswer(page, (r) => r.fulfill({ status: 200, contentType: "text/plain", body }));
    await expect(page.getByRole("alert").filter({ hasText: "Something went wrong" })).toBeVisible();
    await expect(written(page)).toBeVisible();
    await expect(page.getByText("Recharge your data plan")).toHaveCount(0);
  });
}

for (const [name, reply] of [
  ["429", (r: Route) => r.fulfill({ status: 429, body: '{"error":"rate_limited"}' })],
  ["500", (r: Route) => r.fulfill({ status: 500, body: "oops" })],
  ["offline", (r: Route) => r.abort("internetdisconnected")],
] as const) {
  test(`free search: ${name} shows a message`, async ({ page }) => {
    await page.route("**/api/search", reply);
    await send(page);
    await expect(page.locator("article").getByRole("alert")).toBeVisible();
    await expect(page.locator("#question")).toBeEnabled();
  });
}

test("a saved chat that can't be drawn gives a translated message and a way back, not a dead page", async ({ page, context }) => {
  await context.addCookies([{ name: "aa_lang", value: "fr", url: page.url() }]);
  // Set from a page without the chat box, which would clear the key as it loads.
  await page.goto("/about");
  await page.evaluate(() =>
    sessionStorage.setItem("aa_chat", JSON.stringify({ v: 1, turns: [{ id: 1, kind: "search", question: "x", answer: "", status: "done", error: null, feedback: null, meta: null, results: {} }] })),
  );
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Un problème est survenu" })).toBeVisible();
  await page.getByRole("button", { name: "Recommencer" }).click();
  await expect(page.locator("#question")).toBeVisible();
});
