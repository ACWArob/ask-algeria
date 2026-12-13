import { test as base } from "@playwright/test";
import { signToken } from "../lib/auth";
import { COOKIE } from "../lib/config";

export { expect } from "@playwright/test";
const JOURNEY_PASSWORD = "local-journey-fixture";

export const test = base.extend({
  storageState: async ({ baseURL }, applyState) => {
    const { hostname } = new URL(baseURL ?? "");
    if (hostname !== "localhost") throw new Error("The launch session fixture requires localhost");
    const value = await signToken({ SITE_PASSWORD: JOURNEY_PASSWORD }, COOKIE.maxAgeSeconds);
    await applyState({
      cookies: [{ name: COOKIE.session, value, domain: hostname, path: "/", expires: -1, httpOnly: true, secure: false, sameSite: "Lax" }],
      origins: [],
    });
  },
});
