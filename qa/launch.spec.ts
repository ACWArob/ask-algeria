import { expect, test, type BrowserContext, type Page } from "@playwright/test";

const question = "How do I get a 12S birth certificate online?";

async function ask(page: Page, text: string) {
  const field = page.locator("#question");
  await field.fill(text);
  const response = page.waitForResponse((res) => res.url().endsWith("/api/search"));
  await page.locator("form").filter({ has: field }).locator("button[type=submit]").click();
  const result = await response;
  expect(result.ok()).toBe(true);
  return result.json();
}

async function openResidenceMode(page: Page, label: string, field: string) {
  const select = page.locator(field);
  const button = page.getByRole("button", { name: label, exact: true });
  await expect(async () => {
    if (!(await select.isVisible())) await button.click({ timeout: 1_000 });
    await expect(select).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 5_000 });
}

async function chooseOran(page: Page) {
  await openResidenceMode(page, "In Algeria", "#where-wilaya");
  await page.locator("#where-wilaya").selectOption("Oran");
  await expect(page.getByText("Oran, Algeria", { exact: true })).toBeVisible();
}

// Reuse the worker's authenticated session while keeping each page's browser state isolated.
let cookies: Awaited<ReturnType<BrowserContext["cookies"]>> = [];
test.beforeAll(async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL });
  try {
    const response = await context.request.post("/api/login", { data: { password: "local-journey-fixture" } });
    expect(response.ok()).toBe(true);
    cookies = await context.cookies();
  } finally {
    await context.close();
  }
});
test.beforeEach(async ({ context, page }) => {
  await context.addCookies(cookies);
  await page.goto("/?lang=en");
  await expect(page.locator("#question")).toBeVisible();
});

test("first visit can save both residence modes and switch back", async ({ page }) => {
  await openResidenceMode(page, "Outside Algeria", "#where-country");
  await page.locator("#where-country").selectOption("France");
  await page.locator("#where-city").selectOption("Lyon");
  await expect(page.getByText("Lyon, France", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Change", exact: true }).click();
  await page.getByRole("button", { name: "Outside Algeria" }).click();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await chooseOran(page);
  await page.getByRole("button", { name: "Change", exact: true }).click();
  await expect(page.getByRole("button", { name: "Outside Algeria" })).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.getByText("Oran, Algeria", { exact: true })).toBeVisible();
});

test("Oran 12S journey stays domestic through written sources and follow-up", async ({ page }) => {
  await chooseOran(page);
  const results = await ask(page, question);
  expect(results.quick?.sections).toEqual(expect.arrayContaining([
    expect.objectContaining({
      points: expect.arrayContaining([expect.objectContaining({
        text: expect.stringMatching(/commune where your birth was registered/i),
      })]),
    }),
  ]));
  await expect(page.getByText(/commune where your birth was registered/i).first()).toBeVisible();

  const written = page.waitForResponse((res) => res.url().endsWith("/api/ask"));
  await page.getByRole("button", { name: "Get a written answer" }).click();
  const response = await written;
  expect(response.ok()).toBe(true);
  const [firstLine] = (await response.text()).split("\n");
  const meta = JSON.parse(firstLine);
  expect(meta.type).toBe("meta");
  expect(meta.sources.length).toBeGreaterThan(0);
  expect(meta.sources.map((source: { url: string }) => new URL(source.url).hostname))
    .not.toContain("demande12s.interieur.gov.dz");
  await expect(page.getByText(/Mock answer \(MOCK_LLM=1\)/)).toBeVisible();

  const followUp = await ask(page, "And for my child?");
  expect(followUp.refusal).toBeUndefined();
  await expect(page.getByText("And for my child?").first()).toBeVisible();

  await page.getByRole("button", { name: "Is this wrong?" }).click();
  await page.getByRole("button", { name: "Wrong office or country" }).click();
  await page.getByPlaceholder("Optional: tell us what the right answer is").fill("Synthetic launch QA report");
  const sent = page.waitForResponse((res) => res.url().endsWith("/api/feedback"));
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect((await sent).ok()).toBe(true);
  await expect(page.getByText("Thanks for the feedback.")).toBeVisible();

  for (const lang of ["fr", "ar", "en"]) {
    const toggle = page.locator(`button[lang="${lang}"][aria-pressed]`).first();
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("html")).toHaveAttribute("lang", lang);
    await expect(page.locator("html")).toHaveAttribute("dir", lang === "ar" ? "rtl" : "ltr");
    await expect(page.getByText(question).first()).toBeVisible();
  }
});

test("prepare a domestic 12S file and invoke print", async ({ page }) => {
  await page.addInitScript(() => {
    window.print = () => { document.body.dataset.printed = "true"; };
  });
  await page.goto("/prepare?lang=en&p=birth-12s");
  await page.locator('input[name="prep-place"][value="algeria"]').check();
  await page.locator("#prep-procedure").selectOption("birth-12s");
  await page.locator('input[name="prep-situation"]').first().check();
  await page.locator("#prep-lastName").fill("QA Example");
  await page.locator("#prep-firstName").fill("Test");
  await expect(page.locator("#prepare-packet")).toContainText("QA Example");
  await page.getByRole("button", { name: "Print all / save as PDF" }).click();
  await expect(page.locator("body")).toHaveAttribute("data-printed", "true");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    await page.evaluate(() => window.innerWidth + 1),
  );
});

test("French survives background English requests and navigation", async ({ page }) => {
  await page.locator('button[lang="fr"]').first().click();
  await expect(page.locator("html")).toHaveAttribute("lang", "fr");

  await page.evaluate(async () => {
    await fetch("/about?lang=en", { headers: { "next-router-prefetch": "1", rsc: "1" } });
  });
  await page.locator('nav a[href="/embassies"]').click();
  await expect(page).toHaveURL(/\/embassies$/);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "fr");
});
