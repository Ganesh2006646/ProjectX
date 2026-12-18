import cookieParser from "cookie-parser";
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("dotenv/config", () => ({}));

const baseEnv = {
  DATABASE_URL: "postgresql://test:test@127.0.0.1:5432/projectx_test",
  JWT_SECRET: "test-jwt-secret-that-is-at-least-32-characters-long",
  GITHUB_CLIENT_ID: "test-client",
  GITHUB_CLIENT_SECRET: "test-secret",
  GITHUB_WEBHOOK_SECRET: "test-webhook-secret",
  GITHUB_TOKEN_ENCRYPTION_KEY:
    "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  WEB_ORIGIN: "http://localhost:3000",
};

const originalEnv = { ...process.env };
const originalFetch = globalThis.fetch;

function applyBaseEnv(
  overrides: Record<string, string | undefined> = {},
): void {
  for (const key of Object.keys(baseEnv)) {
    delete process.env[key];
  }
  Object.assign(process.env, baseEnv);
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
}

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  applyBaseEnv();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  for (const key of Object.keys(baseEnv)) {
    if (key in originalEnv) {
      process.env[key] = originalEnv[key];
    } else {
      delete process.env[key];
    }
  }
});

describe("GITHUB_TOKEN_ENCRYPTION_KEY startup validation", () => {
  it("rejects missing or whitespace-only encryption keys at startup", async () => {
    for (const badKey of [undefined, "", "   "]) {
      vi.resetModules();
      applyBaseEnv({ GITHUB_TOKEN_ENCRYPTION_KEY: badKey });
      await expect(import("./config.js")).rejects.toThrow(
        /GITHUB_TOKEN_ENCRYPTION_KEY/,
      );
    }
  });

  it("rejects malformed or wrong-length encryption keys at startup", async () => {
    const invalidKeys = [
      "short-key",
      "0123456789abcdef", // 16 hex chars (8 bytes)
      "z".repeat(64), // non-hex 64 chars
      `${"A".repeat(43)}!`, // invalid base64 char
      Buffer.alloc(16, 1).toString("base64"), // 16 bytes instead of 32
      Buffer.alloc(64, 1).toString("base64"), // 64 bytes instead of 32
    ];

    for (const badKey of invalidKeys) {
      vi.resetModules();
      applyBaseEnv({ GITHUB_TOKEN_ENCRYPTION_KEY: badKey });
      await expect(import("./config.js")).rejects.toThrow(/exactly 32 bytes/);
    }
  });

  it("accepts a valid 32-byte base64 key and round-trips AES-256-GCM encryption", async () => {
    vi.resetModules();
    applyBaseEnv({
      GITHUB_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 0xab).toString("base64"),
    });

    const { encryptGitHubToken, decryptGitHubToken } =
      await import("./token-crypto.js");
    const secret = "gho_base64_roundtrip_token";
    const encrypted = encryptGitHubToken(secret);
    expect(encrypted.startsWith("v1:")).toBe(true);
    expect(encrypted).not.toContain(secret);
    expect(decryptGitHubToken(encrypted)).toBe(secret);
  });

  it("rejects empty plaintext and invalid ciphertexts in token-crypto", async () => {
    const { encryptGitHubToken, decryptGitHubToken } =
      await import("./token-crypto.js");
    expect(() => encryptGitHubToken("")).toThrow(/cannot be empty/);
    expect(() => decryptGitHubToken("invalid")).toThrow(/format is invalid/);
    expect(() => decryptGitHubToken("v1:bad:bad:bad")).toThrow(
      /payload is invalid/,
    );
  });
});

describe("GitHub OAuth callback token encryption", () => {
  it("encrypts the exchanged GitHub access token using the configured key", async () => {
    const upsertMock = vi
      .fn()
      .mockResolvedValue({ id: "user-1", role: "STUDENT" });
    vi.doMock("./db", () => ({
      prisma: {
        user: {
          upsert: upsertMock,
          findUnique: vi.fn(),
        },
      },
    }));

    const { authRouter } = await import("./auth.js");
    const { decryptGitHubToken } = await import("./token-crypto.js");

    const app = express();
    app.use(cookieParser());
    app.use("/auth", authRouter);

    const oauthState = "a".repeat(64);
    const exchangedToken = "gho_oauth_callback_token_value";
    globalThis.fetch = vi.fn(async (input) => {
      const url = String(input);
      if (url === "https://github.com/login/oauth/access_token") {
        return new Response(JSON.stringify({ access_token: exchangedToken }), {
          status: 200,
        });
      }
      if (url === "https://api.github.com/user") {
        return new Response(
          JSON.stringify({
            id: 4242,
            login: "octocat",
            name: "Octo Cat",
            avatar_url: "https://avatars.githubusercontent.com/u/4242?v=4",
          }),
          { status: 200 },
        );
      }
      if (url === "https://api.github.com/user/emails") {
        return new Response(
          JSON.stringify([
            { email: "octocat@example.edu", primary: true, verified: true },
          ]),
          { status: 200 },
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    }) as typeof fetch;

    const response = await request(app)
      .get(`/auth/github/callback?code=oauth-code&state=${oauthState}`)
      .set("Cookie", `github_oauth_state=${oauthState}`);

    expect(response.status).toBe(302);
    expect(response.headers.location).toBe("http://localhost:3000");
    expect(upsertMock).toHaveBeenCalledTimes(1);

    const upsertCall = upsertMock.mock.calls[0][0] as {
      create: { githubAccessTokenEncrypted: string };
      update: { githubAccessTokenEncrypted: string };
    };
    expect(upsertCall.create.githubAccessTokenEncrypted).toMatch(/^v1:/);
    expect(upsertCall.create.githubAccessTokenEncrypted).not.toContain(
      exchangedToken,
    );
    expect(
      decryptGitHubToken(upsertCall.create.githubAccessTokenEncrypted),
    ).toBe(exchangedToken);
    expect(upsertCall.update.githubAccessTokenEncrypted).toBe(
      upsertCall.create.githubAccessTokenEncrypted,
    );

    const setCookies = response.headers["set-cookie"] as unknown as string[];
    expect(setCookies.some((cookie) => cookie.startsWith("session="))).toBe(
      true,
    );
  });
});
