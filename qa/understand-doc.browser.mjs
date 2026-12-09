// Browser checks for "Understand a document" (/translate). Needs a local mocked server:
//   MOCK_LLM=1 ANTHROPIC_API_KEY=dummy BOTID=off SITE_PASSWORD=localtest PORT=3107 npm run dev
//   PLAYWRIGHT=/path/to/node_modules/playwright-core BASE=http://localhost:3107 node qa/understand-doc.browser.mjs
// CHROME=/path/to/chrome-headless-shell if playwright-core has no browser of its own. Only mocked or intercepted calls.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? "playwright-core");
const BASE = process.env.BASE ?? "http://localhost:3107";
const dict = (l) => JSON.parse(readFileSync(new URL(`../lib/i18n/${l}.json`, import.meta.url))).translate;
const en = dict("en");

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const context = await browser.newContext({ viewport: { width: 390, height: 700 } });
await context.request.post(`${BASE}/api/login`, { form: { password: process.env.SITE_PASSWORD ?? "localtest" } });
// Keeps the last form the page sent, so a test can look at the file that went out.
await context.addInitScript(() => {
  const real = window.fetch;
  window.fetch = (url, init) => {
    if (String(url).includes("/api/translate")) window.__sent = init.body;
    return real(url, init);
  };
});

let failed = 0;
async function check(name, fn, lang = "en") {
  const page = await context.newPage();
  try {
    await page.goto(`${BASE}/translate?lang=${lang}`, { waitUntil: "networkidle" });
    await fn(page);
    console.log(`  ok    ${name}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${String(e.message).split("\n")[0]}`);
  } finally {
    await page.close();
  }
}

const pdf = (bytes) => {
  const b = Buffer.alloc(bytes, 32);
  b.write("%PDF-1.4\n1 0 obj << /Type /Page >> endobj\n");
  return { name: "letter.pdf", mimeType: "application/pdf", buffer: b };
};
const png = { name: "scan.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") };
const alert = (page) => page.locator('form [role="alert"]');
const send = (page, label = en.submit) => page.getByRole("button", { name: label }).click();
const result = (page) => page.locator('section[aria-labelledby="result-h"]');
const reply = (page, status, body, contentType = "text/plain; charset=utf-8") =>
  page.route("**/api/translate", (r) => r.fulfill({ status, body, contentType }));
const paste = (page, text = "Bonjour") => page.locator("#doc-text").fill(text);

/** A 2 MB+ PNG, left half noise, right half fully transparent, put into the file input. */
const bigTransparentPng = (page) =>
  page.evaluate(async () => {
    const c = document.createElement("canvas");
    c.width = 1800;
    c.height = 900;
    const g = c.getContext("2d");
    const d = g.createImageData(900, 900);
    for (let i = 0; i < d.data.length; i++) d.data[i] = i % 4 === 3 ? 255 : (Math.random() * 256) | 0;
    g.putImageData(d, 0, 0);
    const blob = await new Promise((r) => c.toBlob(r, "image/png"));
    const dt = new DataTransfer();
    dt.items.add(new File([blob], "screenshot.png", { type: "image/png" }));
    const input = document.querySelector("#doc-file");
    input.files = dt.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    return blob.size;
  });

await check("a 4.5 MB file is refused as soon as it is chosen", async (page) => {
  await page.setInputFiles("#doc-file", pdf(4.5 * 1024 * 1024));
  await alert(page).getByText(en.tooLarge).waitFor({ timeout: 3000 });
});

await check("the host's own 413 page still says the file is too large", async (page) => {
  await reply(page, 413, "Request Entity Too Large FUNCTION_PAYLOAD_TOO_LARGE");
  await paste(page);
  await send(page);
  await alert(page).getByText(en.tooLarge).waitFor({ timeout: 3000 });
});

await check("a refused second file does not leave the first one attached", async (page) => {
  await page.setInputFiles("#doc-file", pdf(2000));
  await page.setInputFiles("#doc-file", { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hi") });
  await alert(page).getByText(en.badType).waitFor();
  await send(page);
  await alert(page).getByText(en.needInput).waitFor({ timeout: 3000 });
});

await check("the chosen file's name is shown, also for a camera photo", async (page) => {
  await page.setInputFiles("#doc-file", pdf(2000));
  await page.setInputFiles('input[capture="environment"]', png);
  await page.locator("form").getByText("scan.png").waitFor({ timeout: 3000 });
  assert.equal(await page.locator("#doc-file").evaluate((i) => i.value), "", "old file name still in the input");
});

await check("sending while a photo is still being prepared sends the photo", async (page) => {
  await page.evaluate(() => {
    const real = window.createImageBitmap;
    window.createImageBitmap = (...a) => new Promise((r) => setTimeout(r, 1500)).then(() => real(...a));
  });
  await bigTransparentPng(page);
  await page.locator("form button.btn-primary").click({ timeout: 5000 });
  await page.waitForFunction(() => window.__sent?.get("file"), null, { timeout: 5000 });
});

await check("a transparent screenshot is not turned black when it is shrunk", async (page) => {
  assert.ok((await bigTransparentPng(page)) > 1_500_000);
  await page.locator("form").getByText(en.remove).waitFor();
  await send(page);
  await page.waitForFunction(() => window.__sent?.get("file"));
  const pixel = await page.evaluate(async () => {
    const bmp = await createImageBitmap(window.__sent.get("file"));
    const c = document.createElement("canvas");
    c.width = bmp.width;
    c.height = bmp.height;
    const g = c.getContext("2d");
    g.drawImage(bmp, 0, 0);
    return Array.from(g.getImageData(bmp.width - 10, 10, 1, 1).data);
  });
  assert.ok(pixel[0] > 240, `transparent area became rgb(${pixel.slice(0, 3)})`);
});

await check("a small photo in another format (BMP, as with HEIC) is converted, not refused", async (page) => {
  const bmp = Buffer.alloc(58);
  bmp.write("BM");
  bmp.writeUInt32LE(58, 2);
  bmp.writeUInt32LE(54, 10);
  bmp.writeUInt32LE(40, 14);
  bmp.writeInt32LE(1, 18);
  bmp.writeInt32LE(1, 22);
  bmp.writeUInt16LE(1, 26);
  bmp.writeUInt16LE(24, 28);
  await page.setInputFiles('input[capture="environment"]', { name: "photo.bmp", mimeType: "image/bmp", buffer: bmp });
  await page.locator("form").getByText("photo.jpg").waitFor({ timeout: 3000 });
});

await check("pasted text over the limit says it is too long", async (page) => {
  await paste(page, "mot ".repeat(5100));
  await send(page);
  await alert(page).getByText(en.tooLong).waitFor({ timeout: 3000 });
});

await check("the daily limit is not described as 'wait a minute'", async (page) => {
  await reply(page, 429, '{"error":"quota"}', "application/json");
  await paste(page);
  await send(page);
  await alert(page).getByText(en.quota).waitFor({ timeout: 3000 });
});

await check("a PDF that can't be checked is not called too long", async (page) => {
  await reply(page, 413, '{"error":"pdf_unchecked"}', "application/json");
  await paste(page);
  await send(page);
  await alert(page).getByText(en.pdfUnchecked).waitFor({ timeout: 3000 });
});

await check("a cut-off translation is flagged", async (page) => {
  await reply(page, 200, "First half of the letter\n\n\u0000TRUNCATED");
  await paste(page);
  await send(page);
  await result(page).getByText(en.truncated).waitFor({ timeout: 3000 });
  assert.ok(!(await result(page).innerText()).includes("TRUNCATED"));
});

await check("an empty reply is an error, not a blank result", async (page) => {
  await reply(page, 200, "");
  await paste(page);
  await send(page);
  await alert(page).getByText(en.error).waitFor({ timeout: 3000 });
});

await check("bracketed text in a translation stays on screen", async (page) => {
  await reply(page, 200, "Born in [illegible], number [removed], at the commune [Commune d'Oran].");
  await paste(page);
  await send(page);
  await result(page).getByText(en.disclaimer).waitFor();
  const text = await result(page).innerText();
  for (const part of ["[illegible]", "[removed]", "[Commune d'Oran]"]) assert.ok(text.includes(part), `${part} is missing: ${text}`);
});

await check("changing 'Translate into' does not flip the result already shown", async (page) => {
  await reply(page, 200, "Your file is ready.");
  await paste(page);
  await send(page);
  await result(page).getByText(en.disclaimer).waitFor();
  await page.selectOption("#target", "ar");
  assert.equal(await result(page).locator("[dir]").first().getAttribute("dir"), "ltr");
});

await check("on a phone the result is brought into view, and a wide table does not widen the page", async (page) => {
  const cell = "ReferenceNumberWithoutAnySpaces1234567890".repeat(2);
  await reply(page, 200, `Summary\n\n| A | B | C |\n|---|---|---|\n| ${cell} | ${cell} | ${cell} |\n`);
  await paste(page);
  // The button at the bottom edge of the screen, as when a thumb reaches it: the result is below the fold.
  await page.locator("form button.btn-primary").evaluate((b) => {
    b.scrollIntoView({ block: "end" });
    b.click();
  });
  await result(page).getByText(en.disclaimer).waitFor();
  await page.waitForFunction(() => document.querySelector("#result-h").getBoundingClientRect().top < innerHeight / 2, null, { timeout: 3000 });
  assert.ok((await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0, "page scrolls sideways");
});

await check("a reply that breaks off is marked as failed next to the partial text", async (page) => {
  await reply(page, 200, "Half a sentence\n\n\u0000ERROR");
  await paste(page);
  await send(page);
  await result(page).getByText(en.error).waitFor({ timeout: 3000 });
  await result(page).getByText("Half a sentence").waitFor();
});

// Real files through the mocked server: a 10-page PDF and a photo get a result, 11 pages are refused.
const printed = async (pages) => {
  const p = await context.newPage();
  await p.setContent(Array.from({ length: pages }, (_, i) => `<div style="break-after:page">Page ${i + 1}</div>`).join(""));
  const buffer = await p.pdf({ format: "A4" });
  await p.close();
  return { name: `${pages}-pages.pdf`, mimeType: "application/pdf", buffer };
};
for (const [name, file, expected] of [
  ["a 10-page PDF is accepted", () => printed(10), en.disclaimer],
  ["an 11-page PDF is refused as too long", () => printed(11), en.tooManyPages],
  ["a small image is accepted", () => png, en.disclaimer],
]) {
  await check(name, async (page) => {
    await page.setInputFiles("#doc-file", await file());
    await send(page);
    await page.getByText(expected).waitFor({ timeout: 8000 });
  });
}

// Mocked server end to end: every UI language, and the output in that language and direction.
for (const lang of ["en", "fr", "ar", "dz"]) {
  const t = dict(lang);
  await check(
    `mock result renders in ${lang}`,
    async (page) => {
      await paste(page);
      await send(page, t.submit);
      await result(page).getByText(t.disclaimer).waitFor();
      const out = result(page).locator(".answer");
      assert.ok((await out.innerText()).includes("MOCK_LLM"));
      assert.equal(await out.locator("xpath=..").getAttribute("dir"), lang === "ar" || lang === "dz" ? "rtl" : "ltr");
      await page.getByText(t.privacy).waitFor();
    },
    lang,
  );
}

await browser.close();
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
