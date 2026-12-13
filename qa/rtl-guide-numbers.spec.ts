import { expect, test } from "./local-session";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { GuideNumbers } from "../components/GuideNumbers";
import { GUIDES } from "../lib/guides";

/** True when every non-space character of the element sits to the right of the one before it. */
function readsLeftToRight(node: Element) {
  const text = node.firstChild!;
  const s = text.textContent ?? "";
  let last = -Infinity;
  for (let i = 0; i < s.length; i++) {
    if (/\s/.test(s[i])) continue;
    const r = document.createRange();
    r.setStart(text, i);
    r.setEnd(text, i + 1);
    const x = r.getBoundingClientRect().left;
    if (x < last - 0.5) return false;
    last = x;
  }
  return true;
}

test("Arabic and Darija guides isolate their numbers in RTL, including the full passport fee range", async ({ page }) => {
  test.setTimeout(90_000);
  for (const lang of ["ar", "dz"]) {
    for (const slug of Object.keys(GUIDES)) {
      await page.goto(`/services/${slug}?lang=${lang}`);
      await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
      const bareNumbers = await page.locator("main section > ul li p, main section dd p").evaluateAll((nodes) =>
        nodes.flatMap((node) => Array.from(node.childNodes)
          .filter((child) => child.nodeType === Node.TEXT_NODE && /\p{Nd}/u.test(child.textContent ?? ""))
          .map((child) => child.textContent)));
      expect(bareNumbers, `${slug} (${lang})`).toEqual([]);
      const misordered = await page.locator("main bdi[dir=\"ltr\"]").evaluateAll((nodes, fn) => nodes.filter((n) => !(new Function(`return (${fn})`)())(n)).map((n) => n.textContent), readsLeftToRight.toString());
      expect(misordered, `${slug} (${lang}) numbers read in order`).toEqual([]);
      if (slug === "passport") {
        const range = page.locator('main dd bdi[dir="ltr"]').filter({ hasText: /^6,000\s*\/\s*25,000$/ });
        await expect(range).toBeVisible();
        expect(await range.evaluate((node) => {
          const text = node.firstChild!;
          const measure = (i: number) => {
            const char = document.createRange();
            char.setStart(text, i);
            char.setEnd(text, i + 1);
            return char.getBoundingClientRect().left;
          };
          return measure(0) < measure((node.textContent ?? "").length - 1);
        })).toBe(true);
      }
    }
  }
});

test("synthetic Arabic-Indic and phone runs keep reading order in an RTL paragraph", async ({ page }) => {
  const samples = [
    "٦ ٠٠٠ / ٢٥ ٠٠٠",
    "٣ ٠٠٠ – ١٢ ٠٠٠",
    "٤ ٥٠٠ / ٢٢ ٥٠٠",
    "+213 21 45 67 89",
    "0555 12 34 56",
    "6 000 / 25 000",
    "9 000",
  ];
  const html = samples
    .map((s) => `<p dir="rtl" lang="ar">الرسوم: ${renderToStaticMarkup(createElement(GuideNumbers, { text: s, locale: "ar" }))} دج</p>`)
    .join("");
  await page.setContent(`<html dir="rtl"><body style="width:600px">${html}</body></html>`);
  const bdis = page.locator("bdi");
  expect(await bdis.count()).toBe(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const item = bdis.nth(i);
    expect(await item.textContent(), samples[i]).toBe(samples[i]);
    expect(await item.evaluate(readsLeftToRight), samples[i]).toBe(true);
  }
  // Control: the same Arabic-Indic range under a plain isolate (no override) reads in the wrong order.
  await page.setContent('<html dir="rtl"><body><bdi dir="ltr" id="c">٦ ٠٠٠ / ٢٥ ٠٠٠</bdi></body></html>');
  expect(await page.locator("#c").evaluate(readsLeftToRight)).toBe(false);
});

test("English and French guides get no number wrappers", async ({ page }) => {
  for (const lang of ["en", "fr"]) {
    await page.goto(`/services/passport?lang=${lang}`);
    expect(await page.locator("main bdi").count(), lang).toBe(0);
  }
});

test("a Latin word that touches digits is not split mid-word", () => {
  const html = renderToStaticMarkup(createElement(GuideNumbers, { text: "معيار ISO9001 وملف S12", locale: "ar" }));
  expect(html).toContain("ISO<bdi");
  expect(html).toContain("<bdi dir=\"ltr\"");
  expect(html).toContain(">S12</bdi>");
});
