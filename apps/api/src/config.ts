import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import "dotenv/config";

if (!process.env.VITEST) {
  for (const candidate of [
    path.resolve(process.cwd(), "../../.env"),
    path.resolve(__dirname, "../../../.env"),
  ]) {
    if (fs.existsSync(candidate)) {
      dotenv.config({ path: candidate });
    }
  }
}

const ENCRYPTION_KEY_BYTES = 32;
const DEFAULT_R2_MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024;
const MAX_R2_CONFIGURABLE_FILE_SIZE_BYTES = 100 * 1024 * 1024;
const DEFAULT_API_PORT = 4000;

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export function parseApiPort(rawValue: string | undefined): number {
  const trimmed = rawValue?.trim();
  if (!trimmed) {
    return DEFAULT_API_PORT;
  }
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error("API_PORT must be an integer between 1 and 65535");
  }
  return parsed;
}

export function parseConnectionUrl(
  name: string,
  rawValue: string,
  allowedProtocols: string[],
  description: string,
): string {
  let parsed: URL;
  try {
    parsed = new URL(rawValue);
  } catch {
    throw new Error(`${name} must be a valid ${description}`);
  }
  if (!allowedProtocols.includes(parsed.protocol) || !parsed.hostname) {
    throw new Error(`${name} must be a valid ${description}`);
  }
  return rawValue;
}

/**
 * Validates and decodes the 32-byte GitHub token encryption key (64 hex chars or 32-byte base64).
 */
export function parseGitHubTokenEncryptionKey(
  rawKey: string | undefined,
): Buffer {
  const raw = rawKey?.trim();
  if (!raw) {
    throw new Error(
      "Missing required environment variable: GITHUB_TOKEN_ENCRYPTION_KEY",
    );
  }

  let key: Buffer;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    key = Buffer.from(raw, "hex");
  } else if (/^[A-Za-z0-9+/]+={0,2}$/.test(raw) && raw.length % 4 !== 1) {
    key = Buffer.from(raw, "base64");
  } else {
    throw new Error(
      "GITHUB_TOKEN_ENCRYPTION_KEY must decode to exactly 32 bytes (64 hex chars or 32-byte base64)",
    );
  }

  if (key.length !== ENCRYPTION_KEY_BYTES) {
    throw new Error(
      "GITHUB_TOKEN_ENCRYPTION_KEY must decode to exactly 32 bytes (64 hex chars or 32-byte base64)",
    );
  }
  return key;
}

export function parseR2MaxFileSizeBytes(rawValue: string | undefined): number {
  const trimmed = rawValue?.trim();
  if (!trimmed) {
    return DEFAULT_R2_MAX_FILE_SIZE_BYTES;
  }
  const parsed = Number(trimmed);
  if (
    !Number.isInteger(parsed) ||
    parsed < 1 ||
    parsed > MAX_R2_CONFIGURABLE_FILE_SIZE_BYTES
  ) {
    throw new Error(
      `R2_MAX_FILE_SIZE_BYTES must be an integer between 1 and ${MAX_R2_CONFIGURABLE_FILE_SIZE_BYTES}`,
    );
  }
  return parsed;
}

export function parseR2Config(env: NodeJS.ProcessEnv): {
  r2AccountId: string | undefined;
  r2AccessKeyId: string | undefined;
  r2SecretAccessKey: string | undefined;
  r2BucketName: string | undefined;
  r2Configured: boolean;
} {
  const entries = {
    R2_ACCOUNT_ID: env.R2_ACCOUNT_ID?.trim() || undefined,
    R2_ACCESS_KEY_ID: env.R2_ACCESS_KEY_ID?.trim() || undefined,
    R2_SECRET_ACCESS_KEY: env.R2_SECRET_ACCESS_KEY?.trim() || undefined,
    R2_BUCKET_NAME: env.R2_BUCKET_NAME?.trim() || undefined,
  };
  const missing = Object.entries(entries)
    .filter(([, value]) => !value)
    .map(([key]) => key);

  if (missing.length === 4) {
    return {
      r2AccountId: undefined,
      r2AccessKeyId: undefined,
      r2SecretAccessKey: undefined,
      r2BucketName: undefined,
      r2Configured: false,
    };
  }
  if (missing.length > 0) {
    throw new Error(
      `Incomplete Cloudflare R2 configuration; missing: ${missing.join(", ")}`,
    );
  }

  const accountId = entries.R2_ACCOUNT_ID as string;
  const bucketName = entries.R2_BUCKET_NAME as string;
  if (!/^[a-zA-Z0-9_-]{8,64}$/.test(accountId)) {
    throw new Error(
      "R2_ACCOUNT_ID must be a valid Cloudflare account ID without protocol or slashes",
    );
  }
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucketName)) {
    throw new Error(
      "R2_BUCKET_NAME must be a valid lowercase Cloudflare R2 bucket name",
    );
  }

  return {
    r2AccountId: accountId,
    r2AccessKeyId: entries.R2_ACCESS_KEY_ID,
    r2SecretAccessKey: entries.R2_SECRET_ACCESS_KEY,
    r2BucketName: bucketName,
    r2Configured: true,
  };
}

const githubTokenEncryptionKey = required("GITHUB_TOKEN_ENCRYPTION_KEY");
parseGitHubTokenEncryptionKey(githubTokenEncryptionKey);
const r2 = parseR2Config(process.env);
const r2MaxFileSizeBytes = parseR2MaxFileSizeBytes(
  process.env.R2_MAX_FILE_SIZE_BYTES,
);
const databaseUrl = parseConnectionUrl(
  "DATABASE_URL",
  required("DATABASE_URL"),
  ["postgresql:", "postgres:"],
  "PostgreSQL connection URL",
);
const redisUrl = parseConnectionUrl(
  "REDIS_URL",
  process.env.REDIS_URL?.trim() || "redis://localhost:6379",
  ["redis:", "rediss:"],
  "Redis connection URL",
);
const analyzerUrl = parseConnectionUrl(
  "ANALYZER_URL",
  process.env.ANALYZER_URL?.trim() || "http://localhost:8000",
  ["http:", "https:"],
  "HTTP(S) URL",
);
const webOrigin = parseConnectionUrl(
  "WEB_ORIGIN",
  process.env.WEB_ORIGIN?.trim() || "http://localhost:3000",
  ["http:", "https:"],
  "HTTP(S) origin URL",
);
const githubCallbackUrl = parseConnectionUrl(
  "GITHUB_CALLBACK_URL",
  process.env.GITHUB_CALLBACK_URL?.trim() ||
    "http://localhost:4000/auth/github/callback",
  ["http:", "https:"],
  "HTTP(S) URL",
);
const web = new URL(webOrigin);
if (webOrigin !== web.origin) {
  throw new Error("WEB_ORIGIN must be an exact HTTP(S) origin without a trailing slash");
}
const api = new URL(githubCallbackUrl);
const cookieSameSite = process.env.COOKIE_SAME_SITE?.trim() ||
  (web.protocol === "https:" && api.protocol === "https:" && web.origin !== api.origin ? "none" : "lax");
if (cookieSameSite !== "lax" && cookieSameSite !== "none" && cookieSameSite !== "strict") {
  throw new Error("COOKIE_SAME_SITE must be lax, none, or strict");
}
const cookieSecure = api.protocol === "https:";
if ((cookieSameSite === "none" || process.env.RENDER === "true") && !cookieSecure) {
  throw new Error("An HTTPS GITHUB_CALLBACK_URL is required for secure deployment");
}
const analyzerApiKey = process.env.ANALYZER_API_KEY?.trim();
process.env.DIRECT_URL ||= databaseUrl;
if (process.env.RENDER === "true") {
  if (!analyzerApiKey || analyzerApiKey.length < 32) throw new Error("ANALYZER_API_KEY must be at least 32 characters on Render");
  if (web.protocol !== "https:" || new URL(analyzerUrl).protocol !== "https:") {
    throw new Error("WEB_ORIGIN and ANALYZER_URL must use HTTPS on Render");
  }
  for (const setting of ["DATABASE_URL", "DIRECT_URL"]) {
    const mode = new URL(process.env[setting]!).searchParams.get("sslmode");
    if (!mode || !["require", "verify-ca", "verify-full"].includes(mode)) {
      throw new Error(`${setting} must require PostgreSQL TLS on Render`);
    }
  }
}

export const config = {
  databaseUrl,
  jwtSecret: required("JWT_SECRET"),
  githubClientId: required("GITHUB_CLIENT_ID"),
  githubClientSecret: required("GITHUB_CLIENT_SECRET"),
  githubWebhookSecret: required("GITHUB_WEBHOOK_SECRET"),
  githubReadmeToken: process.env.GITHUB_README_TOKEN?.trim() || undefined,
  githubCallbackUrl,
  githubTokenEncryptionKey,
  webOrigin,
  redisUrl,
  analyzerUrl: analyzerUrl.replace(/\/+$/, ""),
  analyzerApiKey,
  cookieSameSite: cookieSameSite as "lax" | "none" | "strict",
  cookieSecure,
  r2AccountId: r2.r2AccountId,
  r2AccessKeyId: r2.r2AccessKeyId,
  r2SecretAccessKey: r2.r2SecretAccessKey,
  r2BucketName: r2.r2BucketName,
  r2Configured: r2.r2Configured,
  r2MaxFileSizeBytes,
  port: parseApiPort(process.env.PORT || process.env.API_PORT),
};

if (config.jwtSecret.length < 32) {
  throw new Error("JWT_SECRET must be at least 32 characters long");
}
