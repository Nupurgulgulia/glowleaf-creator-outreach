import { defineConfig, devices } from "@playwright/test";

/**
 * One UI smoke test (tests/ui). By default it builds the app and runs `next start` on port 3100 with an in-memory database and
 * log-only mail, so nothing is sent. To run it against a deployment instead:
 *   PLAYWRIGHT_BASE_URL=https://glowleaf-creator-outreach-rho.vercel.app npm run test:ui
 * (that uploads a real one-invitation run, so it sends real email in live mode).
 */
const external = process.env.PLAYWRIGHT_BASE_URL?.replace(/\/$/, "");
const PORT = 3100;

export default defineConfig({
  testDir: "tests/ui",
  timeout: 120_000,
  expect: { timeout: 20_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: external ?? `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: external
    ? undefined
    : {
        // A production build, not `next dev`: dev mode hot-reloads the page whenever a source file changes, which made
        // the test flaky right after edits.
        command: `npx next build && npx next start -p ${PORT}`,
        url: `http://localhost:${PORT}/api/health`,
        timeout: 400_000,
        // Never reuse: a server left running from an earlier build would test old code.
        reuseExistingServer: false,
        env: { MAIL_MODE: "log_only", DRY_RUN: "true", MAIL_PROVIDER: "log", LLM_PROVIDER: "none", DATABASE_URL: "" },
      },
});
