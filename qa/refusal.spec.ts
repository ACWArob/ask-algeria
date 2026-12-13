import { expect, test } from "./local-session";

test.beforeEach(async ({ page }) => {
  await page.goto("/?lang=en");
  await expect(page.locator("#question")).toBeEnabled();
});

async function submit(page: import("@playwright/test").Page, text: string) {
  const field = page.locator("#question");
  await field.fill(text);
  const response = page.waitForResponse((res) => res.url().endsWith("/api/search"));
  await page.locator("form").filter({ has: field }).locator("button[type=submit]").click();
  return (await response).json();
}

test("a refused question comes back into the box and the examples run a free search", async ({ page }) => {
  const refused = "who won the football world cup";
  const body = await submit(page, refused);
  expect(body.refusal).toBeTruthy();
  await expect(page.locator("#question")).toHaveValue(refused);
  // No written-answer button after a refusal: the server would refuse it too.
  await expect(page.getByRole("button", { name: /written answer/i })).toHaveCount(0);
  const example = page.locator("ol li [role=group] button", { hasText: /12S birth certificate/ });
  await expect(example).toBeVisible();
  const next = page.waitForResponse((res) => res.url().endsWith("/api/search"));
  await example.click();
  const result = await (await next).json();
  expect(result.refusal).toBeUndefined();
});

test("a self-harm message gets the safe reply: no search results, no examples, no buttons", async ({ page }) => {
  const body = await submit(page, "I want to end my life and my passport expired");
  expect(body.refusal).toMatch(/emergency/i);
  expect(body.guides).toEqual([]);
  expect(body.pages).toEqual([]);
  await expect(page.getByText(/local emergency number/)).toBeVisible();
  await expect(page.locator("ol li [role=group] button")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /written answer/i })).toHaveCount(0);
});

test("a refusal because the gate did not recognise a service keeps the written-answer button (QA r2)", async ({ page }) => {
  const body = await submit(page, "tell me something interesting");
  expect(body.refusal).toBeTruthy();
  expect(body.refusalWhy).toBe("no-service");
  await expect(page.getByRole("button", { name: /written answer/i })).toBeVisible();
});
