/**
 * Right-to-left layout checks in a real browser (Arabic and Darija pages). Local server only:
 *   MOCK_LLM=1 ANTHROPIC_API_KEY=dummy BOTID=off SITE_PASSWORD=<any> PORT=3104 npm run dev
 *   SITE_PASSWORD=<same> BASE=http://localhost:3104 PLAYWRIGHT=<path to the playwright package> node qa/rtl-check.mjs
 * Exits 1 and lists what failed.
 */
const BASE = process.env.BASE ?? "http://localhost:3104";
const mod = await import(process.env.PLAYWRIGHT ? `${process.env.PLAYWRIGHT}/index.mjs` : "playwright");
const browser = await mod.chromium.launch();
const context = await browser.newContext({ viewport: { width: 360, height: 740 } });
if (process.env.SITE_PASSWORD) await context.request.post(`${BASE}/api/login`, { form: { password: process.env.SITE_PASSWORD }, headers: { Origin: BASE } });
const page = await context.newPage();
const failures = [];
const open = async (path, lang) => {
  await page.goto(`${BASE}${path}?lang=${lang}`, { waitUntil: "load", timeout: 120_000 });
  await page.waitForTimeout(800);
};

for (const lang of ["ar", "dz"]) {
  // 1. An empty box follows the page (right-to-left); typed French or English still reads left-to-right.
  for (const [path, selector] of [["/", "#question"], ["/translate", "#doc-text"], ["/embassies", "#m-search"], ["/glossary", "#glossary-q"], ["/about", "#contact-message"]]) {
    await open(path, lang);
    const box = page.locator(selector);
    const direction = () => box.evaluate((e) => getComputedStyle(e).direction);
    if ((await direction()) !== "rtl") failures.push(`${lang} ${path} ${selector}: empty box is left-to-right`);
    await box.fill("passport");
    if ((await direction()) !== "ltr") failures.push(`${lang} ${path} ${selector}: Latin text is not left-to-right`);
  }

  // 2. Web addresses keep their left-to-right order but line up on the right with everything else.
  for (const path of ["/status", "/services/passport"]) {
    await open(path, lang);
    const left = await page.evaluate(() =>
      [...document.querySelectorAll('main [dir="ltr"]')]
        .filter((e) => getComputedStyle(e).display === "block" && /^[\w.-]+\.[a-z]{2,}$/i.test(e.textContent.trim()))
        .filter((e) => !["right", "end"].includes(getComputedStyle(e).textAlign))
        .map((e) => e.textContent.trim()),
    );
    if (left.length) failures.push(`${lang} ${path}: ${left.length} addresses aligned left (${left[0]})`);
  }

  // 3. Placeholders fit their box on a small phone.
  for (const path of ["/", "/embassies", "/directory", "/glossary"]) {
    await open(path, lang);
    await checkPlaceholders(lang, path);
  }
}
for (const lang of ["en", "fr"]) {
  await open("/embassies", lang);
  await checkPlaceholders(lang, "/embassies");
}

// 4. A question reads in its own direction, whatever the page's, and a web address keeps its order.
for (const [lang, question, direction] of [["ar", "kifach njeded passport?", "ltr"], ["dz", "Comment renouveler mon passeport ?", "ltr"], ["fr", "كيفاش نجدد الباسبور؟", "rtl"], ["ar", "رقم هاتف القنصلية في ليون", "rtl"]]) {
  await open("/", lang);
  await page.fill("#question", question);
  await page.press("#question", "Enter");
  const bubble = page.locator('main ol li p[dir="auto"]').filter({ hasText: question });
  await bubble.waitFor();
  const got = await bubble.evaluate((e) => getComputedStyle(e).direction);
  if (got !== direction) failures.push(`${lang} /: "${question}" is shown ${got}`);
  if (!question.includes("القنصلية")) continue;
  await page.locator("li dl a").first().waitFor({ timeout: 60_000 });
  const reordered = await page.$$eval("li dl a", (links) => links.filter((a) => a.textContent.startsWith("http") && getComputedStyle(a).direction !== "ltr").map((a) => a.textContent));
  for (const url of reordered) failures.push(`${lang} /: address shown right-to-left (${url})`);
}

async function checkPlaceholders(lang, path) {
  const cut = await page.$$eval("input[placeholder]", (inputs) =>
    inputs
      .map((e) => {
        const s = getComputedStyle(e);
        const g = document.createElement("canvas").getContext("2d");
        g.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
        const room = e.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
        return { id: e.id, over: Math.round(g.measureText(e.placeholder).width - room) };
      })
      .filter((r) => r.over > 0),
  );
  for (const c of cut) failures.push(`${lang} ${path} #${c.id}: placeholder cut off by ${c.over}px`);
}

await browser.close();
console.log(failures.length ? `FAIL\n${failures.join("\n")}` : "PASS rtl checks");
process.exit(failures.length ? 1 : 0);
