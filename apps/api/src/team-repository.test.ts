import cookieParser from "cookie-parser";
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  Object.assign(process.env, {
    DATABASE_URL: "postgresql://test:test@127.0.0.1:5432/projectx_test",
    JWT_SECRET: "test-jwt-secret-that-is-at-least-32-characters-long",
    GITHUB_CLIENT_ID: "test-client",
    GITHUB_CLIENT_SECRET: "test-secret",
    GITHUB_WEBHOOK_SECRET: "test-webhook-secret",
    GITHUB_TOKEN_ENCRYPTION_KEY:
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  });
  return {
    teamFindUnique: vi.fn(),
    teamFindFirst: vi.fn(),
    teamUpdate: vi.fn(),
    teamMemberFindFirst: vi.fn(),
    userFindUnique: vi.fn(),
    userUpsert: vi.fn(),
    readmeEmbeddingDeleteMany: vi.fn(),
    contributionEventFindUnique: vi.fn(),
    contributionEventFindMany: vi.fn(),
    contributionEventCreate: vi.fn(),
    contributionEventDeleteMany: vi.fn(),
    analyzerPost: vi.fn(),
    transaction: vi.fn(),
  };
});

vi.mock("./db", () => ({
  prisma: {
    team: {
      findUnique: mocks.teamFindUnique,
      findFirst: mocks.teamFindFirst,
      update: mocks.teamUpdate,
    },
    teamMember: { findFirst: mocks.teamMemberFindFirst },
    user: {
      findUnique: mocks.userFindUnique,
      upsert: mocks.userUpsert,
    },
    readmeEmbedding: {
      deleteMany: mocks.readmeEmbeddingDeleteMany,
    },
    contributionEvent: {
      findUnique: mocks.contributionEventFindUnique,
      findMany: mocks.contributionEventFindMany,
      create: mocks.contributionEventCreate,
      deleteMany: mocks.contributionEventDeleteMany,
    },
    $transaction: mocks.transaction,
  },
}));

vi.mock("./analyzer-client", () => ({
  analyzerPost: mocks.analyzerPost,
}));

vi.mock("./storage", () => ({
  createAttachmentDownloadUrl: vi.fn(),
  createAttachmentUploadUrl: vi.fn(),
  closeObjectStorage: vi.fn(),
}));

vi.mock("bullmq", () => ({
  Queue: class {
    close = vi.fn(async () => undefined);
    add = vi.fn(async () => undefined);
  },
  Worker: class {
    on = vi.fn();
    close = vi.fn(async () => undefined);
  },
}));

vi.mock("./redis-client", () => ({
  redisConnection: {
    quit: vi.fn(async () => "OK"),
  },
}));

import { Prisma } from "@prisma/client";
import jwt from "jsonwebtoken";
import { authRouter } from "./auth";
import { processGitHubEvent } from "./contribution-queue";
import { teamsRouter } from "./team-routes";
import { decryptGitHubToken, encryptGitHubToken } from "./token-crypto";
import { parseAndNormalizeGitHubRepoUrl } from "./github-repo";

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use("/auth", authRouter);
  app.use("/teams", teamsRouter);
  return app;
}

function sessionCookieFor(userId: string) {
  const token = jwt.sign({}, process.env.JWT_SECRET as string, {
    subject: userId,
    expiresIn: "1h",
  });
  return `session=${token}`;
}

function mockTeamRecord(
  options: {
    id?: string;
    courseId?: string;
    ownerId?: string;
    githubRepoUrl?: string | null;
    members?: string[];
    enrolledFaculty?: string[];
  } = {},
) {
  const {
    id = "team-1",
    courseId = "course-1",
    ownerId = "faculty-owner",
    githubRepoUrl = null,
    members = ["student-1"],
    enrolledFaculty = [],
  } = options;
  return {
    id,
    name: "Team Alpha",
    description: "Capstone project",
    courseId,
    githubRepoUrl,
    readmeContent: null,
    course: {
      id: courseId,
      name: "CS 490",
      ownerId,
      memberships: enrolledFaculty.map((userId) => ({ userId })),
    },
    members: members.map((userId) => ({
      userId,
      user: {
        id: userId,
        name: `User ${userId}`,
        githubId: "1001",
        githubUsername: "studentone",
        avatarUrl: null,
      },
    })),
    _count: { tasks: 2, contributionEvents: 5 },
  };
}

const originalFetch = globalThis.fetch;

beforeEach(() => {
  vi.clearAllMocks();
  process.env.GITHUB_TOKEN_ENCRYPTION_KEY =
    "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

  mocks.transaction.mockImplementation(
    async (callback: (tx: unknown) => Promise<unknown>) =>
      callback({
        team: {
          findFirst: mocks.teamFindFirst,
          update: mocks.teamUpdate,
        },
        readmeEmbedding: {
          deleteMany: mocks.readmeEmbeddingDeleteMany,
        },
      }),
  );
  mocks.teamFindFirst.mockResolvedValue(null);
  mocks.teamUpdate.mockResolvedValue({});
  mocks.readmeEmbeddingDeleteMany.mockResolvedValue({ count: 1 });
  mocks.analyzerPost.mockResolvedValue({ status: "ok" });
  mocks.contributionEventFindUnique.mockResolvedValue(null);
  mocks.contributionEventFindMany.mockResolvedValue([]);
  mocks.contributionEventCreate.mockResolvedValue({ id: "event-1" });
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("GitHub token encryption", () => {
  it("encrypts and decrypts tokens using AES-256-GCM and rejects tampering", () => {
    const token = "gho_example_secret_token_value";
    const encrypted = encryptGitHubToken(token);

    expect(encrypted).not.toContain(token);
    expect(encrypted.startsWith("v1:")).toBe(true);
    expect(decryptGitHubToken(encrypted)).toBe(token);

    const tampered = `${encrypted.slice(0, -2)}AA`;
    expect(() => decryptGitHubToken(tampered)).toThrow();
  });
});

describe("GitHub repository URL validation", () => {
  it("normalizes canonical GitHub URLs and rejects invalid or non-GitHub URLs", () => {
    expect(
      parseAndNormalizeGitHubRepoUrl(
        " https://github.com/ProjectX-Org/Repo-One.git/ ",
      ),
    ).toEqual({
      owner: "ProjectX-Org",
      repo: "Repo-One",
      normalizedUrl: "https://github.com/ProjectX-Org/Repo-One",
    });

    for (const invalid of [
      "",
      "http://github.com/owner/repo",
      "https://gitlab.com/owner/repo",
      "https://user:pass@github.com/owner/repo",
      "https://github.com/owner/repo/issues",
      "https://github.com/owner/repo?tab=readme",
      "https://github.com/owner/..",
      "not-a-url",
    ]) {
      expect(() => parseAndNormalizeGitHubRepoUrl(invalid)).toThrow();
    }
  });
});

describe("OAuth scope and reauthorization", () => {
  it("requests repo scope in GitHub OAuth redirect and never exposes encrypted tokens in /auth/me", async () => {
    const app = buildApp();
    const oauthStart = await request(app).get(
      "/auth/github?returnTo=/courses/c1/teams/t1",
    );
    expect(oauthStart.status).toBe(302);
    const location = oauthStart.headers.location;
    expect(location).toContain("scope=read%3Auser+user%3Aemail+repo");

    const encrypted = encryptGitHubToken("gho_secret_123");
    mocks.userFindUnique.mockResolvedValue({
      tokenVersion: 0,
      id: "student-1",
      name: "Student One",
      email: "student@example.edu",
      role: "STUDENT",
      githubAccessTokenEncrypted: encrypted,
    });

    const me = await request(app)
      .get("/auth/me")
      .set("Cookie", sessionCookieFor("student-1"));

    expect(me.status).toBe(200);
    expect(me.body).toEqual({
      id: "student-1",
      name: "Student One",
      email: "student@example.edu",
      role: "STUDENT",
      hasGitHubRepoAccess: true,
    });
    expect(JSON.stringify(me.body)).not.toContain("gho_secret_123");
    expect(JSON.stringify(me.body)).not.toContain(encrypted);
  });
});

describe("Team GitHub repository linking API", () => {
  it("allows an authorized team member to link a private repository, syncs README, and embeds it", async () => {
    const app = buildApp();
    const encrypted = encryptGitHubToken("gho_student_write_token");
    const team = mockTeamRecord({ members: ["student-1"] });

    mocks.userFindUnique.mockResolvedValue({
      tokenVersion: 0,
      id: "student-1",
      role: "STUDENT",
      githubAccessTokenEncrypted: encrypted,
    });
    mocks.teamFindUnique.mockResolvedValue(team);

    globalThis.fetch = vi.fn(async (input) => {
      const url = String(input);
      if (url === "https://api.github.com/repos/AcmeOrg/Capstone") {
        return new Response(
          JSON.stringify({
            html_url: "https://github.com/AcmeOrg/Capstone",
            default_branch: "main",
            private: true,
            permissions: {
              admin: false,
              maintain: false,
              push: true,
              pull: true,
            },
          }),
          {
            status: 200,
            headers: { "x-oauth-scopes": "read:user, user:email, repo" },
          },
        );
      }
      if (url === "https://api.github.com/repos/AcmeOrg/Capstone/readme") {
        return new Response("# Capstone\nReal project README", { status: 200 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }) as typeof fetch;

    const response = await request(app)
      .patch("/teams/team-1/repository")
      .set("Cookie", sessionCookieFor("student-1"))
      .send({ repositoryUrl: "https://github.com/AcmeOrg/Capstone.git" });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      teamId: "team-1",
      repoUrl: "https://github.com/AcmeOrg/Capstone",
      isPrivate: true,
      readmeSynced: true,
      embeddingUpdated: true,
    });
    expect(mocks.teamUpdate).toHaveBeenCalledWith({
      where: { id: "team-1" },
      data: {
        githubRepoUrl: "https://github.com/AcmeOrg/Capstone",
        readmeContent: "# Capstone\nReal project README",
      },
    });
    expect(mocks.analyzerPost).toHaveBeenCalledWith("/embed/readme", {
      team_id: "team-1",
      course_id: "course-1",
      text: "# Capstone\nReal project README",
    });
  });

  it("denies an unauthorized student with 403", async () => {
    const app = buildApp();
    mocks.userFindUnique.mockResolvedValue({ tokenVersion: 0, id: "outsider", role: "STUDENT" });
    mocks.teamFindUnique.mockResolvedValue(mockTeamRecord({ members: [] }));

    const response = await request(app)
      .patch("/teams/team-1/repository")
      .set("Cookie", sessionCookieFor("outsider"))
      .send({ repositoryUrl: "https://github.com/AcmeOrg/Capstone" });

    expect(response.status).toBe(403);
    expect(mocks.teamUpdate).not.toHaveBeenCalled();
  });

  it("rejects students who only have read/pull permission on a repository", async () => {
    const app = buildApp();
    mocks.userFindUnique.mockResolvedValue({
      tokenVersion: 0,
      id: "student-1",
      role: "STUDENT",
      githubAccessTokenEncrypted: encryptGitHubToken("gho_student_read_only"),
    });
    mocks.teamFindUnique.mockResolvedValue(
      mockTeamRecord({ members: ["student-1"] }),
    );

    globalThis.fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            html_url: "https://github.com/facebook/react",
            default_branch: "main",
            private: false,
            permissions: {
              admin: false,
              maintain: false,
              push: false,
              pull: true,
            },
          }),
          {
            status: 200,
            headers: { "x-oauth-scopes": "read:user, user:email, repo" },
          },
        ),
    ) as typeof fetch;

    const response = await request(app)
      .patch("/teams/team-1/repository")
      .set("Cookie", sessionCookieFor("student-1"))
      .send({ repositoryUrl: "https://github.com/facebook/react" });

    expect(response.status).toBe(403);
    expect(response.body.code).toBe("INSUFFICIENT_GITHUB_PERMISSIONS");
    expect(mocks.teamUpdate).not.toHaveBeenCalled();
  });

  it("allows authorized course faculty to link a repository with pull permission", async () => {
    const app = buildApp();
    mocks.userFindUnique.mockResolvedValue({
      tokenVersion: 0,
      id: "faculty-owner",
      role: "FACULTY",
      githubAccessTokenEncrypted: encryptGitHubToken("gho_faculty_pull"),
    });
    mocks.teamFindUnique.mockResolvedValue(
      mockTeamRecord({ ownerId: "faculty-owner", members: [] }),
    );

    globalThis.fetch = vi.fn(async (input) => {
      const url = String(input);
      if (url === "https://api.github.com/repos/StudentOrg/App") {
        return new Response(
          JSON.stringify({
            html_url: "https://github.com/StudentOrg/App",
            default_branch: "main",
            private: true,
            permissions: {
              admin: false,
              maintain: false,
              push: false,
              pull: true,
            },
          }),
          {
            status: 200,
            headers: { "x-oauth-scopes": "read:user, user:email, repo" },
          },
        );
      }
      return new Response("Not found", { status: 404 });
    }) as typeof fetch;

    const response = await request(app)
      .patch("/teams/team-1/repository")
      .set("Cookie", sessionCookieFor("faculty-owner"))
      .send({ repositoryUrl: "https://github.com/StudentOrg/App" });

    expect(response.status).toBe(200);
    expect(response.body.repoUrl).toBe("https://github.com/StudentOrg/App");
  });

  it("prompts for GitHub reauthorization when stored token or repo scope is missing", async () => {
    const app = buildApp();
    mocks.userFindUnique.mockResolvedValue({
      tokenVersion: 0,
      id: "student-1",
      role: "STUDENT",
      githubAccessTokenEncrypted: null,
    });
    mocks.teamFindUnique.mockResolvedValue(
      mockTeamRecord({ members: ["student-1"] }),
    );

    const response = await request(app)
      .patch("/teams/team-1/repository")
      .set("Cookie", sessionCookieFor("student-1"))
      .send({ repositoryUrl: "https://github.com/AcmeOrg/Capstone" });

    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({
      code: "GITHUB_REAUTH_REQUIRED",
      reauthRequired: true,
    });
  });

  it("rejects duplicate repository assignment to another team (409 Conflict)", async () => {
    const app = buildApp();
    mocks.userFindUnique.mockResolvedValue({
      tokenVersion: 0,
      id: "student-1",
      role: "STUDENT",
      githubAccessTokenEncrypted: encryptGitHubToken("gho_student_token"),
    });
    mocks.teamFindUnique.mockResolvedValue(
      mockTeamRecord({ members: ["student-1"] }),
    );
    mocks.teamFindFirst.mockResolvedValue({ id: "team-other" });

    globalThis.fetch = vi.fn(async (input) => {
      if (String(input).endsWith("/readme")) {
        return new Response("Not found", { status: 404 });
      }
      return new Response(
        JSON.stringify({
          html_url: "https://github.com/AcmeOrg/SharedRepo",
          default_branch: "main",
          private: false,
          permissions: { push: true },
        }),
        { status: 200, headers: { "x-oauth-scopes": "repo" } },
      );
    }) as typeof fetch;

    const response = await request(app)
      .patch("/teams/team-1/repository")
      .set("Cookie", sessionCookieFor("student-1"))
      .send({ repositoryUrl: "https://github.com/acmeorg/sharedrepo" });

    expect(response.status).toBe(409);
    expect(response.body.code).toBe("REPOSITORY_ALREADY_LINKED");
    expect(mocks.teamUpdate).not.toHaveBeenCalled();

    // Also handle database unique constraint race (P2002)
    mocks.teamFindFirst.mockResolvedValue(null);
    mocks.teamUpdate.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError("Unique constraint", {
        code: "P2002",
        clientVersion: "6.5.0",
      }),
    );
    const raceResponse = await request(app)
      .patch("/teams/team-1/repository")
      .set("Cookie", sessionCookieFor("student-1"))
      .send({ repositoryUrl: "https://github.com/AcmeOrg/SharedRepo" });

    expect(raceResponse.status).toBe(409);
    expect(raceResponse.body.code).toBe("REPOSITORY_ALREADY_LINKED");
  });

  it("preserves ContributionEvent history and clears stale README/embeddings when disconnecting or switching repos", async () => {
    const app = buildApp();
    mocks.userFindUnique.mockResolvedValue({
      tokenVersion: 0,
      id: "student-1",
      role: "STUDENT",
      githubAccessTokenEncrypted: encryptGitHubToken("gho_student_token"),
    });
    mocks.teamFindUnique.mockResolvedValue(
      mockTeamRecord({
        members: ["student-1"],
        githubRepoUrl: "https://github.com/AcmeOrg/OldRepo",
      }),
    );

    const disconnect = await request(app)
      .patch("/teams/team-1/repository")
      .set("Cookie", sessionCookieFor("student-1"))
      .send({ repositoryUrl: null });

    expect(disconnect.status).toBe(200);
    expect(disconnect.body.repoUrl).toBeNull();
    expect(mocks.teamUpdate).toHaveBeenCalledWith({
      where: { id: "team-1" },
      data: { githubRepoUrl: null, readmeContent: null },
    });
    expect(mocks.readmeEmbeddingDeleteMany).toHaveBeenCalledWith({
      where: { teamId: "team-1" },
    });
    expect(mocks.contributionEventDeleteMany).not.toHaveBeenCalled();
  });

  it("rejects invalid URLs without calling GitHub", async () => {
    const app = buildApp();
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as typeof fetch;

    mocks.userFindUnique.mockResolvedValue({
      tokenVersion: 0,
      id: "student-1",
      role: "STUDENT",
    });
    mocks.teamFindUnique.mockResolvedValue(
      mockTeamRecord({ members: ["student-1"] }),
    );

    const response = await request(app)
      .patch("/teams/team-1/repository")
      .set("Cookie", sessionCookieFor("student-1"))
      .send({ repositoryUrl: "https://evil.example.com/owner/repo" });

    expect(response.status).toBe(400);
    expect(response.body.code).toBe("INVALID_URL");
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("Webhook processing with linked canonical repository URL", () => {
  it("matches team case-insensitively, records contribution AST score, and syncs README", async () => {
    mocks.teamFindFirst.mockResolvedValue({
      id: "team-1",
      courseId: "course-1",
    });
    mocks.teamMemberFindFirst.mockResolvedValue({ userId: "student-1" });
    mocks.analyzerPost.mockImplementation(async (path: string) => {
      if (path === "/analyze/diff") {
        return {
          score: 5.5,
          breakdown: {
            functions: 1,
            controlFlow: 1,
            typesClasses: 0,
            importsHandlers: 0,
          },
          anomalyFlags: [],
        };
      }
      return { status: "ok" };
    });

    globalThis.fetch = vi.fn(async (input) => {
      const url = String(input);
      if (url.includes("/compare/")) {
        return new Response(
          JSON.stringify({
            files: [
              { filename: "src/app.ts", status: "modified", additions: 12 },
            ],
            commits: [{ sha: "b".repeat(40) }],
          }),
          { status: 200 },
        );
      }
      if (
        url.includes("raw.githubusercontent.com") &&
        url.endsWith("README.md")
      ) {
        return new Response("# Updated README", { status: 200 });
      }
      return new Response("export function demo() { if (true) return 1; }", {
        status: 200,
      });
    }) as typeof fetch;

    await processGitHubEvent({
      data: {
        deliveryId: "delivery-123",
        eventType: "push",
        repositoryUrl: "https://github.com/acmeorg/capstone",
        repositoryFullName: "acmeorg/capstone",
        defaultBranch: "main",
        ref: "refs/heads/main",
        senderGithubId: "1001",
        metadata: { repositoryUrl: "https://github.com/acmeorg/capstone" },
        readmeChanged: true,
        readmeRemoved: false,
        beforeSha: "a".repeat(40),
        afterSha: "b".repeat(40),
        commitCount: 1,
      },
    } as never);

    expect(mocks.teamFindFirst).toHaveBeenCalledWith({
      where: {
        githubRepoUrl: {
          equals: "https://github.com/acmeorg/capstone",
          mode: "insensitive",
        },
      },
      select: { id: true, courseId: true },
    });
    expect(mocks.contributionEventCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        teamId: "team-1",
        userId: "student-1",
        eventType: "push",
        externalId: "delivery-123",
        astScore: 5.5,
      }),
    });
    expect(mocks.teamUpdate).toHaveBeenCalledWith({
      where: { id: "team-1" },
      data: { readmeContent: "# Updated README" },
    });
    expect(mocks.analyzerPost).toHaveBeenCalledWith("/embed/readme", {
      team_id: "team-1",
      course_id: "course-1",
      text: "# Updated README",
    });
  });
});
