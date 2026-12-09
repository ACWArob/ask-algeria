// The "Where do you live?" picker in a real browser (npm run test:launch).
import { readFileSync } from "node:fs";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

const LANGS = ["en", "fr", "ar", "dz"] as const;
const dict = Object.fromEntries(LANGS.map((l) => [l, JSON.parse(readFileSync(`lib/i18n/${l}.json`, "utf8")).ask])) as Record<string, Record<string, string>>;
const t = dict.en;

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("aa_where") ?? "null") as unknown);
const label = (page: Page) => page.locator("p:has(> span[aria-hidden]) > span[dir=auto]");
const lastTurn = (page: Page) => page.locator(`ol[aria-label="${t.label}"] > li`).last();

/** Opens a step of the picker; retried because a click before the page is interactive does nothing. */
async function open(page: Page, mode: string, field: string) {
  await expect(async () => {
    if (!(await page.locator(field).isVisible())) await button(page, mode).click({ timeout: 1_000 });
    await expect(page.locator(field)).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 10_000 });
}
async function dz(page: Page, wilaya: string, words = t) {
  await open(page, words.whereIn, "#where-wilaya");
  await page.locator("#where-wilaya").selectOption(wilaya);
}
async function abroad(page: Page, country: string, city?: string, words = t) {
  await open(page, words.whereOut, "#where-country");
  await page.locator("#where-country").selectOption(country);
  if (city) await page.locator("#where-city").selectOption(city);
}
async function ask(page: Page) {
  await page.locator("#question").fill("how do I renew my passport?");
  const response = page.waitForResponse((r) => r.url().endsWith("/api/search"));
  await page.locator("#question").press("Enter");
  expect((await response).ok()).toBe(true);
}

// One sign-in for the whole file: the login route limits attempts.
let session: Awaited<ReturnType<BrowserContext["cookies"]>> = [];
test.beforeEach(async ({ context, page }) => {
  if (!session.length) {
    await context.request.post("/api/login", { form: { password: "local-journey-fixture" } });
    session = await context.cookies();
  }
  await context.addCookies(session);
  await page.goto("/?lang=en");
  await expect(page.locator("#question")).toBeVisible();
});

test("a saved place survives reload and a language switch", async ({ page }) => {
  await dz(page, "Oran");
  await expect(label(page)).toHaveText("Oran, Algeria");
  await page.reload();
  await expect(label(page)).toHaveText("Oran, Algeria");
  await page.goto("/?lang=ar");
  await expect(label(page)).toHaveText("وهران، الجزائر");
});

// 987b211: "Change" reopened the same list, so Abroad ↔ In Algeria could not be switched.
test("Change switches Abroad ↔ In Algeria, and Back keeps the saved place", async ({ page }) => {
  await abroad(page, "France", "Lyon");
  await button(page, t.whereChange).click();
  await expect(button(page, t.whereIn)).toBeVisible();
  await expect(button(page, t.whereOut)).toBeVisible();
  await button(page, t.whereBack).click();
  await expect(label(page)).toHaveText("Lyon, France");
  await button(page, t.whereChange).click();
  await dz(page, "Tamanrasset");
  await expect(label(page)).toHaveText("Tamanrasset, Algeria");
  await button(page, t.whereChange).click();
  await abroad(page, "Canada", "Montreal");
  await expect(label(page)).toHaveText("Montreal, Canada");
});

test("a country with one office can be chosen again after switching away", async ({ page }) => {
  await abroad(page, "Japan");
  await button(page, t.whereChange).click();
  await dz(page, "Oran");
  await button(page, t.whereChange).click();
  await open(page, t.whereOut, "#where-country");
  await expect(page.locator("#where-country")).toHaveValue("");
  await page.locator("#where-country").selectOption("Japan");
  expect(await saved(page)).toEqual({ in: "abroad", country: "Japan" });
});

// Typing a name in a closed list (and the arrow keys on Windows and Linux) changes it key by key: nothing may be
// saved before Enter or Tab, or the first letter wins ("F" saved Finland for someone typing France).
test("keyboard: nothing is saved until Enter or Tab", async ({ page }) => {
  await open(page, t.whereOut, "#where-country");
  await expect(page.locator("#where-country")).toBeFocused();
  await page.keyboard.type("France");
  expect(await saved(page)).toBeNull();
  await page.keyboard.press("Tab");
  await expect(page.locator("#where-city")).toBeFocused();
  await page.keyboard.type("Lyon");
  expect(await saved(page)).toBeNull();
  await page.keyboard.press("Tab");
  expect(await saved(page)).toEqual({ in: "abroad", country: "France", city: "Lyon" });

  await button(page, t.whereChange).press("Enter");
  await open(page, t.whereIn, "#where-wilaya");
  await expect(page.locator("#where-wilaya")).toBeFocused();
  await page.keyboard.type("Oran");
  expect(await saved(page)).toMatchObject({ in: "abroad" });
  await page.keyboard.press("Enter");
  expect(await saved(page)).toEqual({ in: "dz", wilaya: "Oran" });
  await expect(button(page, t.whereChange)).toBeFocused();
});

test("keyboard: Back after typing a name saves nothing", async ({ page }) => {
  await open(page, t.whereIn, "#where-wilaya");
  await expect(page.locator("#where-wilaya")).toBeFocused();
  await page.keyboard.type("Oran");
  await button(page, t.whereBack).click();
  expect(await saved(page)).toBeNull();
  await expect(button(page, t.whereIn)).toBeVisible();
});

const PLACES: [string, (page: Page) => Promise<void>][] = [
  ["Oran", (p) => dz(p, "Oran")],
  ["Alger", (p) => dz(p, "Alger")],
  ["Tamanrasset", (p) => dz(p, "Tamanrasset")],
  ["Lyon", (p) => abroad(p, "France", "Lyon")],
  ["Montreal", (p) => abroad(p, "Canada", "Montreal")],
  ["Dubai", (p) => abroad(p, "United Arab Emirates", "Dubai")],
  ["Barcelona", (p) => abroad(p, "Spain", "Barcelona")],
];
for (const [place, pick] of PLACES) {
  test(`${place} reaches search, "Your office" and the written answer`, async ({ page }) => {
    // Only what is sent matters here: don't spend the visitor's written-answer quota.
    await page.route("**/api/ask", (r) => r.fulfill({ contentType: "text/plain", body: '{"type":"meta","answerLang":"en","detectedLang":"en","sources":[]}\nok' }));
    await pick(page);
    const where = await saved(page);
    const search = page.waitForRequest("**/api/search");
    await ask(page);
    expect((await search).postDataJSON().where).toEqual(where);
    await expect(lastTurn(page).getByText(`${t.yourOffice}:`).locator("..")).toContainText(place);
    const written = page.waitForRequest("**/api/ask");
    await button(page, t.aiCta).click();
    expect((await written).postDataJSON().where).toEqual(where);
  });
}

test("changing the place mid-conversation applies to the next question", async ({ page }) => {
  await dz(page, "Oran");
  await ask(page);
  await button(page, t.whereChange).click();
  await abroad(page, "France", "Lyon");
  await ask(page);
  await expect(lastTurn(page).getByText(`${t.yourOffice}:`).locator("..")).toContainText("Lyon");
});

const LABELS: Record<(typeof LANGS)[number], [string, string]> = {
  en: ["Oran, Algeria", "Lyon, France"],
  fr: ["Oran, Algérie", "Lyon, France"],
  ar: ["وهران، الجزائر", "ليون، فرنسا"],
  dz: ["وهران، الدزاير", "ليون، فرنسا"],
};
for (const lang of LANGS) {
  test(`${lang}: labels and switching both ways`, async ({ page }) => {
    const words = dict[lang];
    await page.goto(`/?lang=${lang}`);
    await dz(page, "Oran", words);
    await expect(label(page)).toHaveText(LABELS[lang][0]);
    await button(page, words.whereChange).click();
    await abroad(page, "France", "Lyon", words);
    await expect(label(page)).toHaveText(LABELS[lang][1]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false);
  });
}

test("a stale or broken saved value falls back to the question", async ({ page }) => {
  for (const bad of ['{"in":"dz","wilaya":"Narnia"}', '{"in":"abroad","country":"France"}', "not json", "5"]) {
    await page.evaluate((v) => localStorage.setItem("aa_where", v), bad);
    await page.reload();
    await expect(button(page, t.whereIn)).toBeVisible();
  }
});
