import { defineConfig, devices } from "@playwright/test";

const PORT = 4173;

// The browser tests run against dist/esm: build first.
export default defineConfig({
  testMatch: "test/e2e/**/*.e2e.ts",
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? "github" : "list",
  use: { baseURL: `http://127.0.0.1:${String(PORT)}` },
  webServer: {
    command: "node test/e2e/server.ts",
    url: `http://127.0.0.1:${String(PORT)}/`,
    env: { PORT: String(PORT) },
    reuseExistingServer: !process.env.CI,
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
  ],
});
