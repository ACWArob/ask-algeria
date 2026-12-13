import { defineConfig, devices } from "@playwright/test";

const baseURL = "http://localhost:3120";

export default defineConfig({
  testDir: "./qa",
  workers: 1,
  timeout: 45_000,
  use: { baseURL, actionTimeout: 7_000 },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "phone", use: { ...devices["Pixel 7"], defaultBrowserType: "chromium" } },
  ],
  webServer: {
    command: "npm run dev -- --port 3120",
    url: `${baseURL}/api/health`,
    timeout: 90_000,
    env: {
      AUTH_SECRET: "",
      SITE_PASSWORD: "local-journey-fixture",
      MOCK_LLM: "1",
      ANTHROPIC_API_KEY: "dummy",
      BOTID: "off",
      KV_REST_API_URL: "",
      UPSTASH_REDIS_REST_URL: "",
      FEEDBACK_WEBHOOK_URL: "",
      NEXT_TELEMETRY_DISABLED: "1",
    },
  },
});
