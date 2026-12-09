/**
 * Phone layout and accessibility checks in a headless browser: sideways overflow, tap targets (40 px), the ask
 * box on short screens, iOS focus zoom, keyboard focus and axe-core.
 *
 *   MOCK_LLM=1 ANTHROPIC_API_KEY=dummy BOTID=off PUBLIC_SITE=1 PORT=3105 npm run dev
 *   BASE=http://localhost:3105 node qa/mobile-a11y.e2e.mjs
 *
 * Local server only: it asks questions and presses "Get a written answer" (restart the server if it hits the hourly limit).
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { chromium } from "@playwright/test";

const BASE = process.env.BASE ?? "http://localhost:3105";
if (!/^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(`${BASE}/`)) throw new Error("local server only");
const require = createRequire(import.meta.url);
const AXE = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");

const SMALL = { width: 360, height: 640 };
const LANDSCAPE = { width: 640, height: 360 };
const QUESTION = { en: "How do I renew my passport?", fr: "Comment renouveler mon passeport ?", ar: "كيف أجدد جواز سفري؟" };
const failures = [];
const check = (ok, what) => {
  if (!ok) failures.push(what);
};

const browser = await chromium.launch();

async function open(viewport, lang, path = "/") {
  const context = await browser.newContext({ viewport, isMobile: true, hasTouch: true, reducedMotion: "reduce" });
  await context.addCookies([{ name: "aa_lang", value: lang, url: BASE }]);
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  await page.goto(BASE + path, { waitUntil: "networkidle" });
  return page;
}

/** No sideways overflow, no small tap targets, no field that makes iOS zoom, no axe violations. */
async function audit(page, tag) {
  const found = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const name = (e) => `${e.tagName.toLowerCase()} "${(e.getAttribute("aria-label") || e.textContent || e.getAttribute("placeholder") || "").trim().slice(0, 40)}"`;
    const hidden = (e) => e.closest(".sr-only,[aria-hidden=true],[hidden]");
    const scrolls = (e) => {
      for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) if (getComputedStyle(p).overflowX !== "visible") return true;
      return false;
    };
    const wide = [...document.querySelectorAll("body *")]
      .filter((e) => {
        const r = e.getBoundingClientRect();
        return !hidden(e) && !scrolls(e) && r.width && r.height && (r.right > width + 1 || r.left < -1);
      })
      .map(name);
    const small = [];
    for (const e of document.querySelectorAll("a[href], button, input, select, textarea, summary")) {
      if (hidden(e) || e.matches(".cite, [type=hidden], [type=file]")) continue;
      const target = e.matches("[type=checkbox], [type=radio]") ? (e.closest("label") ?? e) : e;
      const r = target.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      // A link inside running text is exempt (WCAG 2.5.8 "inline").
      if (e.tagName === "A" && getComputedStyle(e).display === "inline" && e.parentElement.textContent.trim().length > e.textContent.trim().length + 15) continue;
      if (r.height < 39.5 || r.width < 39.5) small.push(`${name(e)} ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    const zoom = [...document.querySelectorAll("input:not([type=checkbox], [type=radio], [type=file]), select, textarea")]
      .filter((e) => e.getBoundingClientRect().width && parseFloat(getComputedStyle(e).fontSize) < 16)
      .map(name);
    return { wide, small, zoom };
  });
  check(!found.wide.length, `${tag}: wider than the screen: ${found.wide.slice(0, 3).join(", ")}`);
  check(!found.small.length, `${tag}: tap targets under 40px (${found.small.length}): ${found.small.slice(0, 6).join(", ")}`);
  check(!found.zoom.length, `${tag}: fields under 16px: ${found.zoom.join(", ")}`);
  await page.addScriptTag({ content: AXE });
  const violations = await page.evaluate(async () => (await window.axe.run(document)).violations.map((v) => `${v.id} ${v.nodes[0].target.join(" ")}`));
  check(!violations.length, `${tag}: axe: ${violations.join("; ")}`);
}

const focused = (page) => page.evaluate(() => (document.activeElement === document.body ? "" : document.activeElement.tagName));

async function press(page, locator) {
  await locator.focus();
  await page.keyboard.press("Enter");
}

// The whole ask flow, on a small phone (en, ar) and a phone held sideways (fr).
for (const [viewport, lang] of [[SMALL, "en"], [SMALL, "ar"], [LANDSCAPE, "fr"]]) {
  const tag = `${viewport.width}x${viewport.height}/${lang}`;
  const page = await open(viewport, lang);
  await audit(page, `${tag} home`);
  await page.locator("[aria-labelledby=where-title] button").nth(1).click();
  await page.selectOption("#where-country", "France");
  await audit(page, `${tag} place picker`);
  await page.selectOption("#where-city", { index: 1 });
  // The picker moves focus to "Change" on the next frame; typing before that would send Enter to the button.
  await page.waitForFunction(() => document.activeElement?.tagName === "BUTTON");
  await page.fill("#question", QUESTION[lang]);
  await page.keyboard.press("Enter");
  const write = page.locator("article button.bg-brand");
  await write.waitFor();
  await audit(page, `${tag} results`);

  // The ask box stays at the bottom only where there is room for it.
  const box = await page.evaluate(() => {
    const e = document.querySelector("#question").closest("form").parentElement;
    return { stuck: getComputedStyle(e).position === "sticky", share: e.getBoundingClientRect().height / innerHeight };
  });
  check(!box.stuck || box.share <= 0.45, `${tag}: the ask box covers ${Math.round(box.share * 100)}% of the screen`);

  // Tabbing through the results never leaves the focused item hidden behind the ask box.
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.locator("article a, article button").first().focus();
  const covered = [];
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press("Tab");
    const hiddenName = await page.evaluate(() => {
      const e = document.activeElement;
      if (!e?.closest("article")) return "";
      const r = e.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return top && (e === top || e.contains(top)) ? "" : e.textContent.trim().slice(0, 30);
    });
    if (hiddenName) covered.push(hiddenName);
  }
  check(!covered.length, `${tag}: focused but hidden behind the ask box: ${covered.slice(0, 3).join(", ")}`);

  // Keyboard users keep their place when a button replaces itself.
  await press(page, write);
  const thumbsDown = page.locator("article button:has(svg.rotate-180)");
  await thumbsDown.waitFor();
  check(await focused(page), `${tag}: focus lost after "Get a written answer"`);
  await audit(page, `${tag} written answer`);

  const makeList = page.locator("article button.link.font-semibold").last();
  if (await makeList.count()) {
    await press(page, makeList);
    const hide = page.locator("article section button.link");
    await hide.waitFor();
    check(await focused(page), `${tag}: focus lost after "Make a checklist"`);
    await audit(page, `${tag} checklist`);
    await press(page, hide);
    await hide.waitFor({ state: "detached" });
    check(await focused(page), `${tag}: focus lost after hiding the checklist`);
  }

  await press(page, thumbsDown);
  await page.locator("article textarea").waitFor();
  check(await focused(page), `${tag}: focus lost after "report"`);
  await audit(page, `${tag} report form`);
  await page.context().close();
}

// Other pages on a small phone, with their main controls showing.
for (const lang of ["en", "ar"]) {
  for (const path of ["/about", "/translate", "/prepare", "/embassies", "/status", "/glossary", "/directory", "/legal", "/services/passport", "/services/birth-12s"]) {
    const page = await open(SMALL, lang, path);
    if (path === "/prepare") await page.locator("input[name=prep-place]").nth(1).check();
    await audit(page, `360x640/${lang} ${path}`);
    if (path === "/embassies") {
      const mission = await page.locator('main a[href^="/embassies/"]').first().getAttribute("href");
      await page.goto(BASE + mission, { waitUntil: "networkidle" });
      await audit(page, `360x640/${lang} ${mission}`);
    }
    await page.context().close();
  }
}

await browser.close();
if (failures.length) {
  console.error(`${failures.length} failures:\n- ${failures.join("\n- ")}`);
  process.exit(1);
}
console.log("mobile + a11y: all checks passed");
