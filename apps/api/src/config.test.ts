import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("dotenv/config", () => ({}));

const managedKeys = [
  "DATABASE_URL",
  "JWT_SECRET",
  "GITHUB_CLIENT_ID",
  "GITHUB_CLIENT_SECRET",
  "GITHUB_WEBHOOK_SECRET",
  "GITHUB_TOKEN_ENCRYPTION_KEY",
  "GITHUB_CALLBACK_URL",
  "WEB_ORIGIN",
  "REDIS_URL",
  "ANALYZER_URL",
  "API_PORT",
  "R2_ACCOUNT_ID",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "R2_BUCKET_NAME",
  "R2_MAX_FILE_SIZE_BYTES",
] as const;

const baseEnv: Record<string, string> = {
  DATABASE_URL:
    "postgresql://user:super-secret-db-pass@127.0.0.1:5432/projectx_test",
  JWT_SECRET: "test-jwt-secret-that-is-at-least-32-characters-long",
  GITHUB_CLIENT_ID: "test-client",
  GITHUB_CLIENT_SECRET: "test-secret",
  GITHUB_WEBHOOK_SECRET: "test-webhook-secret",
  GITHUB_TOKEN_ENCRYPTION_KEY:
    "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
};

const originalEnv = { ...process.env };

function setConfigEnv(
  overrides: Record<string, string | undefined> = {},
): void {
  for (const key of managedKeys) {
    delete process.env[key];
  }
  Object.assign(process.env, baseEnv);
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

beforeEach(() => {
  vi.resetModules();
  setConfigEnv();
});

afterEach(() => {
  for (const key of managedKeys) {
    if (key in originalEnv) process.env[key] = originalEnv[key];
    else delete process.env[key];
  }
});

describe("BUG-16 API startup configuration validation", () => {
  it("loads default optional URLs and port cleanly when optional services are omitted", async () => {
    const { config } = await import("./config.js");
    expect(config.port).toBe(4000);
    expect(config.webOrigin).toBe("http://localhost:3000");
    expect(config.redisUrl).toBe("redis://localhost:6379");
    expect(config.analyzerUrl).toBe("http://localhost:8000");
    expect(config.githubCallbackUrl).toBe(
      "http://localhost:4000/auth/github/callback",
    );
    expect(config.r2Configured).toBe(false);
  });

  it("rejects invalid API_PORT values", async () => {
    for (const badPort of ["abc", "0", "-1", "70000", "3.14"]) {
      vi.resetModules();
      setConfigEnv({ API_PORT: badPort });
      await expect(import("./config.js")).rejects.toThrow(/API_PORT/);
    }
  });

  it("rejects malformed service URLs without exposing credential values in error messages", async () => {
    vi.resetModules();
    setConfigEnv({
      DATABASE_URL: "mysql://user:top-secret-password@localhost/db",
    });
    await expect(import("./config.js")).rejects.toThrow(/DATABASE_URL/);

    let dbErrorMessage = "";
    try {
      vi.resetModules();
      await import("./config.js");
    } catch (error) {
      dbErrorMessage = error instanceof Error ? error.message : String(error);
    }
    expect(dbErrorMessage).not.toContain("top-secret-password");

    vi.resetModules();
    setConfigEnv({ REDIS_URL: "http://not-redis:6379" });
    await expect(import("./config.js")).rejects.toThrow(/REDIS_URL/);

    vi.resetModules();
    setConfigEnv({ ANALYZER_URL: "ftp://invalid:8000" });
    await expect(import("./config.js")).rejects.toThrow(/ANALYZER_URL/);

    vi.resetModules();
    setConfigEnv({ WEB_ORIGIN: "not-a-url" });
    await expect(import("./config.js")).rejects.toThrow(/WEB_ORIGIN/);

    vi.resetModules();
    setConfigEnv({ GITHUB_CALLBACK_URL: "/relative/callback" });
    await expect(import("./config.js")).rejects.toThrow(/GITHUB_CALLBACK_URL/);
  });

  it("rejects short JWT_SECRET values", async () => {
    vi.resetModules();
    setConfigEnv({ JWT_SECRET: "too-short" });
    await expect(import("./config.js")).rejects.toThrow(
      /JWT_SECRET must be at least 32 characters/,
    );
  });
});
