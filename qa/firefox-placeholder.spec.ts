import { expect, test } from "./local-session";

// QA r2-22: in Firefox the Arabic/Darija ask box showed no placeholder (dir="auto" + direction: rtl on :placeholder-shown).
test.use({ browserName: "firefox" });
// CI installs Chromium only: run this with FIREFOX_QA=1 on a machine that has Firefox (npx playwright install firefox).
test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop" || !process.env.FIREFOX_QA, "needs FIREFOX_QA=1 and Firefox");
});

for (const lang of ["ar", "dz"]) {
  test(`${lang}: the ask box shows its placeholder in Firefox`, async ({ page }) => {
    await page.goto(`/?lang=${lang}`);
    const box = page.locator("#question");
    await expect(box).toBeEnabled();
    await expect(box).toHaveAttribute("placeholder", /.+/);
    const withHint = await box.screenshot();
    await box.evaluate((el: HTMLInputElement | HTMLTextAreaElement) => { el.placeholder = ""; });
    const without = await box.screenshot();
    expect(withHint.equals(without), "the placeholder must paint").toBe(false);
  });
}
