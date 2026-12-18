import { defineConfig, devices } from "@playwright/test";
import { apiOrigin, webOrigin, e2eEnvironment } from "./tests/e2e/environment";

export default defineConfig({
  testDir: "./tests/e2e",
  workers: 1,
  retries: 0,
  timeout: 45_000,
  use: { ...devices["Desktop Chrome"], baseURL: webOrigin, trace: "retain-on-failure" },
  webServer: [
    { command: "npm run start --workspace @projectx/api", env: e2eEnvironment,
      url: `${apiOrigin}/health/ready`, timeout: 90_000 },
    { command: "npm run start --workspace @projectx/web -- --port 13000", env: e2eEnvironment,
      url: `${webOrigin}/health`, timeout: 90_000 },
  ],
});
