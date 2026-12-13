import { expect, test } from "./local-session";

const LANGS = ["en", "fr", "ar", "dz"] as const;

test("the 2026 apostille notice is visible, localized and links to the official pages on every guide that sends documents abroad", async ({ page }) => {
  for (const slug of ["birth-12s", "civil-status", "criminal-record", "nationality"]) {
    for (const lang of LANGS) {
      await page.goto(`/services/${slug}?lang=${lang}`);
      const notice = page.locator('aside[data-notice="apostille-2026"]');
      await expect(notice, `${slug} ${lang}`).toBeVisible();
      await expect(notice.locator('a[href^="https://apostille.gov.dz"]')).toHaveCount(1);
      await expect(notice.locator('a[href*="hcch.net"]')).toHaveCount(2);
      await expect(notice.locator('a[href*="mfa.gov.dz"]')).toHaveCount(1);
      if (lang === "en") await expect(notice).toContainText("Germany, Austria and Greece");
      if (lang === "fr") await expect(notice).toContainText("l'Allemagne, l'Autriche et la Grèce");
      if (lang === "ar" || lang === "dz") await expect(notice).toContainText("ألمانيا والنمسا واليونان");
    }
  }
});

test("the passport guide shows the fee notice and New York's dated amounts", async ({ page }) => {
  for (const lang of LANGS) {
    await page.goto(`/services/passport?lang=${lang}`);
    await expect(page.locator('aside[data-notice="passport-2026"]'), lang).toBeVisible();
    await expect(page.locator('aside[data-notice="passport-2026"] a[href*="biometric-documents.interieur.gov.dz"]')).toHaveCount(1);
  }
  await page.goto("/services/passport?lang=en");
  await expect(page.locator("#h-fees ~ *, main").first()).toContainText("$47");
  await expect(page.locator("main")).not.toContainText("$112.50");
});

test("guides without a 2026 change have no notice", async ({ page }) => {
  await page.goto("/services/cnas?lang=en");
  await expect(page.locator("aside[data-notice]")).toHaveCount(0);
});

test("the London consulate page has no dead old-site link and no booking tip without a booking link", async ({ page }) => {
  await page.goto("/embassies/cglondon?lang=en");
  await expect(page.locator('a[href*="algerian-consulate.org.uk"]')).toHaveCount(0);
  await expect(page.locator('a[href^="https://cglondon.mfa.gov.dz"]').first()).toBeVisible();
  await expect(page.locator("main")).not.toContainText("Check the booking page early in the morning");
  await expect(page.locator("main")).toContainText("+44 20 7594 0157");
});
