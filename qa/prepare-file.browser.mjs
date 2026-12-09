// Browser checks for "Prepare my file" (/prepare). Needs a local mocked server:
//   MOCK_LLM=1 ANTHROPIC_API_KEY=dummy BOTID=off SITE_PASSWORD=localtest PORT=3106 npm run dev
//   PLAYWRIGHT=/path/to/node_modules/playwright-core BASE=http://localhost:3106 node qa/prepare-file.browser.mjs
// CHROME=/path/to/chrome-headless-shell if playwright-core has no browser of its own. ONLY=ticks runs matching checks.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? "playwright-core");
const BASE = process.env.BASE ?? "http://localhost:3106";
const dict = (l) => JSON.parse(readFileSync(new URL(`../lib/i18n/${l}.json`, import.meta.url))).prepare;
const en = dict("en");

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});

// One sign-in, shared by every check (the login route limits attempts).
const login = await browser.newContext();
await login.request.post(`${BASE}/api/login`, { form: { password: process.env.SITE_PASSWORD ?? "localtest" } });
const storageState = await login.storageState();
await login.close();

let failed = 0;
async function check(name, fn, options = {}) {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return;
  const context = await browser.newContext({ viewport: { width: 390, height: 800 }, acceptDownloads: true, storageState, ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  try {
    await fn(page);
    console.log(`ok   ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}\n     ${String(e.message).split("\n").slice(0, 4).join("\n     ")}`);
  } finally {
    await context.close();
  }
}

async function open(page, query = "", lang = "en") {
  await page.goto(`${BASE}/prepare?lang=${lang}${query}`, { waitUntil: "networkidle" });
}
const choosePlace = (page, p) => page.check(`input[name=prep-place][value="${p}"]`);
const chooseSituation = (page, id) => page.check(`input[name=prep-situation][value="${id}"]`);
const ticked = (page) => page.$$eval("#prepare-packet input[type=checkbox]:checked", (els) => els.map((e) => e.parentElement.innerText.trim()));
const packetText = (page) => page.$eval("#prepare-packet", (e) => e.innerText);

await check("ticks stay on their own item when the list reorders, and don't carry to another situation", async (page) => {
  await open(page, "&p=passport");
  await choosePlace(page, "abroad");
  await chooseSituation(page, "passport-renewal");
  // Tick a point that names no consulate, then type an office so that consulate's points move to the top.
  const boxes = page.locator("#prepare-packet article").first().locator("section").first().locator("label");
  await boxes.nth(0).click();
  const before = await ticked(page);
  assert.equal(before.length, 1);
  await page.fill("#prep-office", "Consulate of Algeria in London");
  const after = await ticked(page);
  assert.deepEqual(after.map((t) => t.replace(`${en.mine} `, "").replace(en.mine, "").trim()), before);
  await chooseSituation(page, "passport-first");
  await chooseSituation(page, "passport-minor");
  assert.deepEqual(await ticked(page), [], "ticks carried over to another situation");
});

await check("a procedure that isn't prepared for people in Algeria is announced, not silently swapped", async (page) => {
  await open(page, "&p=consular-registration");
  await choosePlace(page, "algeria");
  const note = page.locator("#prep-unavailable");
  await note.waitFor({ timeout: 4000 });
  assert.match(await note.innerText(), /Consular registration/i);
  await choosePlace(page, "abroad");
  assert.equal(await note.count(), 0);
  assert.equal(await page.inputValue("#prep-procedure"), "consular-registration");
});

await check("a place changed on the home page reaches Prepare; a later choice made here is kept", async (page) => {
  await open(page);
  await page.evaluate(() => localStorage.setItem("aa_where", JSON.stringify({ in: "abroad", country: "France", city: "Lyon" })));
  await page.reload({ waitUntil: "networkidle" });
  assert.ok(await page.isChecked("input[value=abroad]"));
  await choosePlace(page, "algeria");
  await choosePlace(page, "abroad"); // chosen on this page, so it is stored
  await page.evaluate(() => localStorage.setItem("aa_where", JSON.stringify({ in: "dz", wilaya: "Oran" })));
  await page.reload({ waitUntil: "networkidle" });
  assert.ok(await page.isChecked("input[value=algeria]"), "still showing the old place after the home page change");
  await choosePlace(page, "abroad");
  await page.reload({ waitUntil: "networkidle" });
  assert.ok(await page.isChecked("input[value=abroad]"), "the choice made on this page was lost");
});

await check("a saved consulate city tags that consulate's rules as yours", async (page) => {
  await open(page);
  await page.evaluate(() => localStorage.setItem("aa_where", JSON.stringify({ in: "abroad", country: "United Kingdom", city: "London" })));
  await open(page, "&p=passport");
  await chooseSituation(page, "passport-renewal");
  const first = await page.locator("#prepare-packet article").first().innerText();
  assert.ok(first.includes(en.mine), "no point tagged as the saved office's");
});

await check("an impossible birth date is flagged and stays out of the letter", async (page) => {
  await open(page, "&p=passport");
  await choosePlace(page, "abroad");
  await page.fill("#prep-birthDate", "2031-05-04");
  await page.locator("#prep-birthDate-error").waitFor({ timeout: 4000 });
  assert.equal(await page.getAttribute("#prep-birthDate", "aria-invalid"), "true");
  assert.doesNotMatch(await packetText(page), /2031/);
  await page.fill("#prep-birthDate", "1991-05-04");
  assert.equal(await page.locator("#prep-birthDate-error").count(), 0);
  assert.match(await packetText(page), /4 May 1991/);
});

await check("switching language keeps what was typed (without saving it on the device)", async (page) => {
  await page.goto(`${BASE}/prepare`, { waitUntil: "networkidle" });
  await choosePlace(page, "abroad");
  await page.selectOption("#prep-procedure", "criminal-record");
  await chooseSituation(page, "record-abroad");
  await page.fill("#prep-lastName", "Benali");
  await page.click('button[lang="fr"]');
  await page.getByRole("heading", { name: dict("fr").heading, level: 1 }).waitFor();
  assert.equal(await page.inputValue("#prep-lastName"), "Benali");
  assert.equal(await page.inputValue("#prep-procedure"), "criminal-record");
  assert.ok(await page.isChecked("input[value=record-abroad]"));
  assert.equal(await page.evaluate(() => localStorage.getItem("aa_prepare")), null);
  await page.click(`button:has-text("${dict("fr").erase}")`);
  await page.click('button[lang="en"]');
  await page.getByRole("heading", { name: en.heading, level: 1 }).waitFor();
  assert.equal(await page.inputValue("#prep-lastName"), "", "erased details came back");
});

await check(
  "inside an app's browser (Facebook, LinkedIn) the page says how to print",
  async (page) => {
    await open(page);
    await page.locator("#prep-inapp").waitFor({ timeout: 4000 });
  },
  { userAgent: "Mozilla/5.0 (Linux; Android 14; SM-A145F Build/UP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/470.0.0.0;]" },
);

await check("a normal phone browser gets no in-app notice", async (page) => {
  await open(page);
  assert.equal(await page.locator("#prep-inapp").count(), 0);
});

// The exemption card ("print this and show it at the counter"): one page, readable even from a phone in dark mode.
for (const lang of ["en", "fr", "ar", "dz"]) {
  await check(
    `${lang}: print card is one page with dark text, from a phone in dark mode`,
    async (page) => {
      await page.goto(`${BASE}/glossary?lang=${lang}`, { waitUntil: "networkidle" });
      await page.evaluate(() => {
        window.print = () => {}; // keep data-print-only set, as it is while the print dialog is open
      });
      await page.click("#exemption-card button");
      await page.emulateMedia({ media: "print", colorScheme: "dark" });
      const light = await page.$$eval("#exemption-card :is(h2, p, strong, blockquote, a, span)", (els) =>
        els
          .filter((e) => e.getClientRects().length && e.textContent.trim())
          .filter((e) => getComputedStyle(e).color.match(/\d+/g).slice(0, 3).reduce((a, b) => a + Number(b), 0) > 380)
          .map((e) => `${e.tagName} ${getComputedStyle(e).color}`),
      );
      assert.deepEqual(light.slice(0, 3), [], "light text on white paper");
      const pdf = await page.pdf({ format: "A4", preferCSSPageSize: true });
      assert.equal((pdf.toString("latin1").match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length, 1, "pages");
    },
    { colorScheme: "dark" },
  );
}

// Every procedure and situation, in each language: the packet is built, print shows only the packet with nothing
// wider than the page, and the ZIP holds one complete page per document.
for (const lang of ["en", "fr", "ar", "dz"]) {
  await check(
    `${lang}: every situation prints and downloads`,
    async (page) => {
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await open(page, "", lang);
      for (const place of ["algeria", "abroad"]) {
        await choosePlace(page, place);
        const slugs = await page.$$eval("#prep-procedure option", (o) => o.map((x) => x.value));
        assert.ok(slugs.length >= 4);
        for (const slug of slugs) {
          await page.selectOption("#prep-procedure", slug);
          const ids = await page.$$eval("input[name=prep-situation]", (o) => o.map((x) => x.value));
          for (const id of ids) {
            await chooseSituation(page, id);
            const at = `${lang} ${place} ${id}`;
            await page.fill("#prep-lastName", "Benali-" + "x".repeat(120));
            await page.fill("#prep-address", "12 rue de la Liberté, حي النصر، وهران");
            const docs = await page.$$eval("#prepare-packet > article", (a) => a.map((x) => x.getAttribute("aria-labelledby").replace("doc-", "")));
            assert.ok([3, 4].includes(docs.length), `${at}: ${docs}`);
            assert.doesNotMatch(await packetText(page), /undefined|NaN|\{[a-zA-Z]+\}|\[object/, at);
            await page.emulateMedia({ media: "print" });
            await page.setViewportSize({ width: 673, height: 1000 }); // A4 minus the 16mm margins, in CSS px
            const print = await page.evaluate(() => {
              const shown = (e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden";
              const packet = document.getElementById("prepare-packet");
              const outside = [...document.querySelectorAll("button, input:not([type=checkbox]), select, header, footer, h1")].filter(shown);
              const wide = [...packet.querySelectorAll("*")].filter((e) => shown(e) && !e.closest(".sr-only") && (e.getBoundingClientRect().right > 674 || e.getBoundingClientRect().left < -1));
              return { outside: outside.map((e) => e.tagName), wide: wide.map((e) => e.tagName + " " + e.textContent.slice(0, 40)).slice(0, 3), bg: getComputedStyle(document.body).backgroundColor };
            });
            assert.deepEqual(print.outside, [], `${at}: page chrome in print`);
            assert.deepEqual(print.wide, [], `${at}: wider than the page`);
            assert.equal(print.bg, "rgb(255, 255, 255)", `${at}: print background`);
            await page.emulateMedia({ media: "screen" });
            await page.setViewportSize({ width: 360, height: 640 });
            assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 361), `${at}: phone screen scrolls sideways`);
            const [download] = await Promise.all([page.waitForEvent("download"), page.click(`button:has-text("${dict(lang).download}")`)]);
            assert.match(download.suggestedFilename(), /^ask-algeria-[a-z0-9-]+\.zip$/);
            const zip = readFileSync(await download.path());
            assert.equal(zip.readUInt16LE(zip.length - 12), docs.length, `${at}: file count in ZIP`);
            const text = zip.toString("utf8");
            assert.equal(text.split("<!doctype html>").length - 1, docs.length, at);
            assert.ok(text.includes(`dir="${lang === "ar" || lang === "dz" ? "rtl" : "ltr"}"`), at);
            assert.ok(!text.includes("<script"), at);
          }
        }
      }
      assert.deepEqual(errors, []);
    },
    { colorScheme: "dark" },
  );
}

await browser.close();
process.exit(failed ? 1 : 0);
