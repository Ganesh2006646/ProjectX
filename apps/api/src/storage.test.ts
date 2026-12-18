import cookieParser from "cookie-parser";
import express from "express";
import jwt from "jsonwebtoken";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("dotenv/config", () => ({}));

const mocks = vi.hoisted(() => ({
  getSignedUrl: vi.fn(),
  s3ClientConfigs: [] as Array<Record<string, unknown>>,
  putCommands: [] as Array<Record<string, unknown>>,
  getCommands: [] as Array<Record<string, unknown>>,
  userFindUnique: vi.fn(),
  teamFindUnique: vi.fn(),
}));

vi.mock("@aws-sdk/client-s3", () => ({
  S3Client: class {
    constructor(opts: Record<string, unknown>) {
      mocks.s3ClientConfigs.push(opts);
    }
    destroy = vi.fn();
  },
  PutObjectCommand: class {
    constructor(public readonly input: Record<string, unknown>) {
      mocks.putCommands.push(input);
    }
  },
  GetObjectCommand: class {
    constructor(public readonly input: Record<string, unknown>) {
      mocks.getCommands.push(input);
    }
  },
}));

vi.mock("@aws-sdk/s3-request-presigner", () => ({
  getSignedUrl: mocks.getSignedUrl,
}));

vi.mock("./db", () => ({
  prisma: {
    user: { findUnique: mocks.userFindUnique },
    team: { findUnique: mocks.teamFindUnique },
  },
}));

vi.mock("./analyzer-client", () => ({ analyzerPost: vi.fn() }));
vi.mock("./token-crypto", () => ({
  encryptGitHubToken: vi.fn(),
  decryptGitHubToken: vi.fn(),
}));

const baseEnv = {
  DATABASE_URL: "postgresql://test:test@127.0.0.1:5432/projectx_test",
  JWT_SECRET: "test-jwt-secret-that-is-at-least-32-characters-long",
  GITHUB_CLIENT_ID: "test-client",
  GITHUB_CLIENT_SECRET: "test-secret",
  GITHUB_WEBHOOK_SECRET: "test-webhook-secret",
  GITHUB_TOKEN_ENCRYPTION_KEY:
    "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
};

const r2EnvKeys = [
  "R2_ACCOUNT_ID",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "R2_BUCKET_NAME",
  "R2_MAX_FILE_SIZE_BYTES",
] as const;

const originalEnv = { ...process.env };

function setTestEnv(overrides: Record<string, string | undefined> = {}): void {
  for (const key of [...Object.keys(baseEnv), ...r2EnvKeys]) {
    delete process.env[key];
  }
  Object.assign(process.env, baseEnv);
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

function sessionCookie(userId: string) {
  const token = jwt.sign({}, baseEnv.JWT_SECRET, {
    subject: userId,
    expiresIn: "1h",
  });
  return `session=${token}`;
}

async function buildTeamApp() {
  const { teamsRouter } = await import("./team-routes.js");
  const app = express();
  app.use(cookieParser());
  app.use(express.json());
  app.use("/teams", teamsRouter);
  return app;
}

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  mocks.s3ClientConfigs.length = 0;
  mocks.putCommands.length = 0;
  mocks.getCommands.length = 0;
  mocks.getSignedUrl.mockResolvedValue("https://example-r2.invalid/presigned");
  mocks.userFindUnique.mockResolvedValue({ tokenVersion: 0, id: "student-1", role: "STUDENT" });
  mocks.teamFindUnique.mockResolvedValue({
    id: "team-1",
    course: { ownerId: "faculty-1", memberships: [] },
    members: [{ userId: "student-1" }],
  });
  setTestEnv();
});

afterEach(() => {
  for (const key of [...Object.keys(baseEnv), ...r2EnvKeys]) {
    if (key in originalEnv) process.env[key] = originalEnv[key];
    else delete process.env[key];
  }
});

describe("Cloudflare R2 configuration validation", () => {
  it("allows startup when all R2 variables are empty and rejects partial or invalid R2 configuration", async () => {
    const emptyMod = await import("./config.js");
    expect(emptyMod.config.r2Configured).toBe(false);
    expect(emptyMod.config.r2MaxFileSizeBytes).toBe(10 * 1024 * 1024);

    vi.resetModules();
    setTestEnv({ R2_ACCOUNT_ID: "acct123456" });
    await expect(import("./config.js")).rejects.toThrow(
      /Incomplete Cloudflare R2 configuration/,
    );

    vi.resetModules();
    setTestEnv({
      R2_ACCOUNT_ID: "https://evil.example.com",
      R2_ACCESS_KEY_ID: "test-access-key",
      R2_SECRET_ACCESS_KEY: "test-secret-key",
      R2_BUCKET_NAME: "projectx-files",
    });
    await expect(import("./config.js")).rejects.toThrow(/R2_ACCOUNT_ID/);

    vi.resetModules();
    setTestEnv({
      R2_ACCOUNT_ID: "acct12345678",
      R2_ACCESS_KEY_ID: "test-access-key",
      R2_SECRET_ACCESS_KEY: "test-secret-key",
      R2_BUCKET_NAME: "Invalid_Bucket",
    });
    await expect(import("./config.js")).rejects.toThrow(/R2_BUCKET_NAME/);

    vi.resetModules();
    setTestEnv({ R2_MAX_FILE_SIZE_BYTES: "0" });
    await expect(import("./config.js")).rejects.toThrow(
      /R2_MAX_FILE_SIZE_BYTES/,
    );
  });

  it("returns controlled 503 errors on upload and download when R2 is not configured", async () => {
    const app = await buildTeamApp();

    const uploadRes = await request(app)
      .post("/teams/team-1/files/presign-upload")
      .set("Cookie", sessionCookie("student-1"))
      .send({
        fileName: "design.pdf",
        contentType: "application/pdf",
        sizeBytes: 1024,
      });

    expect(uploadRes.status).toBe(503);
    expect(uploadRes.body.code).toBe("R2_NOT_CONFIGURED");

    const downloadRes = await request(app)
      .get(
        "/teams/team-1/files/presign-download?key=teams/team-1/file-design.pdf",
      )
      .set("Cookie", sessionCookie("student-1"));

    expect(downloadRes.status).toBe(503);
    expect(downloadRes.body.code).toBe("R2_NOT_CONFIGURED");
  });
});

describe("Cloudflare R2 presigned uploads, downloads, and security guards", () => {
  const validR2Env = {
    R2_ACCOUNT_ID: "acct1234567890",
    R2_ACCESS_KEY_ID: "test-r2-access-key",
    R2_SECRET_ACCESS_KEY: "test-r2-secret-key",
    R2_BUCKET_NAME: "projectx-attachments",
    R2_MAX_FILE_SIZE_BYTES: String(2 * 1024 * 1024),
  };

  it("generates presigned upload URLs with ContentLength and safe attachment download URLs", async () => {
    setTestEnv(validR2Env);
    const app = await buildTeamApp();

    const uploadRes = await request(app)
      .post("/teams/team-1/files/presign-upload")
      .set("Cookie", sessionCookie("student-1"))
      .send({
        fileName: "architecture notes.pdf",
        contentType: "Application/PDF",
        sizeBytes: 4096,
      });

    expect(uploadRes.status).toBe(201);
    expect(uploadRes.body.attachmentKey).toMatch(
      /^teams\/team-1\/[0-9a-f-]+-architecture_notes\.pdf$/,
    );
    expect(uploadRes.body.uploadUrl).toBe(
      "https://example-r2.invalid/presigned",
    );
    expect(uploadRes.body.contentType).toBe("application/pdf");
    expect(uploadRes.body.sizeBytes).toBe(4096);
    expect(mocks.s3ClientConfigs[0]).toMatchObject({
      endpoint: "https://acct1234567890.r2.cloudflarestorage.com",
      region: "auto",
      forcePathStyle: true,
    });
    expect(mocks.putCommands[0]).toMatchObject({
      Bucket: "projectx-attachments",
      Key: uploadRes.body.attachmentKey,
      ContentType: "application/pdf",
      ContentLength: 4096,
    });

    const downloadRes = await request(app)
      .get(
        `/teams/team-1/files/presign-download?key=${encodeURIComponent(uploadRes.body.attachmentKey)}`,
      )
      .set("Cookie", sessionCookie("student-1"));

    expect(downloadRes.status).toBe(200);
    expect(downloadRes.body.downloadUrl).toBe(
      "https://example-r2.invalid/presigned",
    );
    expect(mocks.getCommands[0]).toMatchObject({
      Bucket: "projectx-attachments",
      Key: uploadRes.body.attachmentKey,
      ResponseContentDisposition:
        'attachment; filename="architecture_notes.pdf"',
    });
  });

  it("rejects unsupported MIME types and oversized or invalid file sizes", async () => {
    setTestEnv(validR2Env);
    const app = await buildTeamApp();

    for (const badType of [
      "text/html",
      "image/svg+xml",
      "application/javascript",
      "application/octet-stream",
    ]) {
      const response = await request(app)
        .post("/teams/team-1/files/presign-upload")
        .set("Cookie", sessionCookie("student-1"))
        .send({
          fileName: "payload.html",
          contentType: badType,
          sizeBytes: 512,
        });
      expect(response.status).toBe(400);
      expect(response.body.code).toBe("INVALID_ATTACHMENT_TYPE");
    }

    const zeroSize = await request(app)
      .post("/teams/team-1/files/presign-upload")
      .set("Cookie", sessionCookie("student-1"))
      .send({
        fileName: "empty.pdf",
        contentType: "application/pdf",
        sizeBytes: 0,
      });
    expect(zeroSize.status).toBe(400);

    const tooLarge = await request(app)
      .post("/teams/team-1/files/presign-upload")
      .set("Cookie", sessionCookie("student-1"))
      .send({
        fileName: "huge.pdf",
        contentType: "application/pdf",
        sizeBytes: 3 * 1024 * 1024,
      });
    expect(tooLarge.status).toBe(413);
    expect(tooLarge.body.code).toBe("ATTACHMENT_TOO_LARGE");
  });

  it("enforces team scope authorization and prevents cross-team key access", async () => {
    setTestEnv(validR2Env);
    const app = await buildTeamApp();

    const anon = await request(app)
      .post("/teams/team-1/files/presign-upload")
      .send({
        fileName: "doc.pdf",
        contentType: "application/pdf",
        sizeBytes: 100,
      });
    expect(anon.status).toBe(401);

    mocks.userFindUnique.mockResolvedValue({ tokenVersion: 0, id: "outsider", role: "STUDENT" });
    mocks.teamFindUnique.mockResolvedValue({
      id: "team-1",
      course: { ownerId: "faculty-1", memberships: [{ userId: "outsider" }] },
      members: [],
    });

    const outsider = await request(app)
      .get("/teams/team-1/files/presign-download?key=teams/team-1/file.pdf")
      .set("Cookie", sessionCookie("outsider"));
    expect(outsider.status).toBe(403);

    mocks.userFindUnique.mockResolvedValue({
      tokenVersion: 0,
      id: "student-1",
      role: "STUDENT",
    });
    mocks.teamFindUnique.mockResolvedValue({
      id: "team-1",
      course: { ownerId: "faculty-1", memberships: [] },
      members: [{ userId: "student-1" }],
    });

    const crossTeamKey = await request(app)
      .get("/teams/team-1/files/presign-download?key=teams/team-2/secret.pdf")
      .set("Cookie", sessionCookie("student-1"));
    expect(crossTeamKey.status).toBe(400);
  });

  it("handles R2 signing failures gracefully without exposing credentials", async () => {
    setTestEnv(validR2Env);
    mocks.getSignedUrl.mockRejectedValue(
      new Error(`Signing error with ${validR2Env.R2_SECRET_ACCESS_KEY}`),
    );
    const app = await buildTeamApp();

    const response = await request(app)
      .post("/teams/team-1/files/presign-upload")
      .set("Cookie", sessionCookie("student-1"))
      .send({
        fileName: "doc.pdf",
        contentType: "application/pdf",
        sizeBytes: 1024,
      });

    expect(response.status).toBe(502);
    expect(response.body.code).toBe("R2_SIGNING_FAILED");
    expect(JSON.stringify(response.body)).not.toContain(
      validR2Env.R2_SECRET_ACCESS_KEY,
    );
    expect(JSON.stringify(response.body)).not.toContain(
      validR2Env.R2_ACCESS_KEY_ID,
    );
  });
});
