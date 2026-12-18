export const webOrigin = "http://localhost:13000";
export const apiOrigin = "http://localhost:14000";
export const secret = "browser-test-only-session-signing-secret";

const database = process.env.PROJECTX_INTEGRATION_DATABASE_URL;
const redis = process.env.PROJECTX_INTEGRATION_REDIS_URL;
if (!database || !redis) throw new Error("Set PROJECTX_INTEGRATION_DATABASE_URL and PROJECTX_INTEGRATION_REDIS_URL to disposable services");
for (const address of [database, redis]) {
  if (!["localhost", "127.0.0.1", "[::1]"].includes(new URL(address).hostname)) {
    throw new Error("Browser tests require loopback PostgreSQL and Redis services");
  }
}

export const e2eEnvironment = {
  DATABASE_URL: database, DIRECT_URL: database, REDIS_URL: redis,
  JWT_SECRET: secret, GITHUB_TOKEN_ENCRYPTION_KEY: "fa".repeat(32),
  GITHUB_CLIENT_ID: "browser-test-client", GITHUB_CLIENT_SECRET: "browser-test-secret",
  GITHUB_WEBHOOK_SECRET: "browser-test-webhook-secret",
  GITHUB_CALLBACK_URL: `${webOrigin}/backend/auth/github/callback`,
  WEB_ORIGIN: webOrigin, API_PORT: "14000", API_PROXY_TARGET: apiOrigin,
};
