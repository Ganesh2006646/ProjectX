import { createHmac } from "node:crypto";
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
  delete process.env.GITHUB_README_TOKEN;
  return {
    teamFindFirst: vi.fn(),
    teamFindMany: vi.fn(),
    teamFindUnique: vi.fn(),
    teamUpdate: vi.fn(),
    teamMemberFindMany: vi.fn(),
    teamMemberFindFirst: vi.fn(),
    courseFindUnique: vi.fn(),
    userFindUnique: vi.fn(),
    contributionEventFindUnique: vi.fn(),
    contributionEventFindMany: vi.fn(),
    contributionEventCreate: vi.fn(),
    readmeEmbeddingDeleteMany: vi.fn(),
    similarityReportUpsert: vi.fn(),
    vivaCreate: vi.fn(),
    queryRaw: vi.fn(),
    analyzerPost: vi.fn(),
    queueAdd: vi.fn(async () => undefined),
  };
});

vi.mock("./db", () => ({
  prisma: {
    team: {
      findFirst: mocks.teamFindFirst,
      findMany: mocks.teamFindMany,
      findUnique: mocks.teamFindUnique,
      update: mocks.teamUpdate,
    },
    teamMember: {
      findMany: mocks.teamMemberFindMany,
      findFirst: mocks.teamMemberFindFirst,
    },
    course: {
      findUnique: mocks.courseFindUnique,
    },
    user: {
      findUnique: mocks.userFindUnique,
    },
    contributionEvent: {
      findUnique: mocks.contributionEventFindUnique,
      findMany: mocks.contributionEventFindMany,
      create: mocks.contributionEventCreate,
    },
    readmeEmbedding: {
      deleteMany: mocks.readmeEmbeddingDeleteMany,
    },
    similarityReport: {
      upsert: mocks.similarityReportUpsert,
      deleteMany: vi.fn(),
    },
    vivaQuestionSet: {
      create: mocks.vivaCreate,
    },
    $queryRaw: mocks.queryRaw,
    $transaction: (operations: Promise<unknown>[]) => Promise.all(operations),
  },
}));

vi.mock("./analyzer-client", () => ({
  analyzerPost: mocks.analyzerPost,
}));

vi.mock("bullmq", () => ({
  Queue: class {
    close = vi.fn(async () => undefined);
    add = mocks.queueAdd;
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

vi.mock("./auth", () => ({
  requireAuth: (
    req: express.Request,
    res: express.Response,
    next: express.NextFunction,
  ) => {
    res.locals.user = {
      id: req.header("x-user-id") ?? "faculty-1",
      role: req.header("x-role") ?? "FACULTY",
    };
    next();
  },
  requireRole:
    () =>
    (
      _req: express.Request,
      _res: express.Response,
      next: express.NextFunction,
    ) =>
      next(),
}));

vi.mock("./scope-auth", () => ({
  requireGlobalCourseScope: (
    _req: express.Request,
    _res: express.Response,
    next: express.NextFunction,
  ) => next(),
  requirePrivateTeamScope: (
    req: express.Request,
    res: express.Response,
    next: express.NextFunction,
  ) => {
    res.locals.teamId = req.params.teamId;
    next();
  },
}));

import { processGitHubEvent } from "./contribution-queue";
import { teamEvaluationRouter } from "./evaluations";
import { resolveRepositoryAccess } from "./github-access";
import { githubWebhookRouter } from "./github-webhook";
import { runCourseSimilarity } from "./similarity";
import { encryptGitHubToken } from "./token-crypto";

const originalFetch = globalThis.fetch;

function authTokenFromHeaders(init?: RequestInit): string | null {
  if (!init?.headers) return null;
  const headers = new Headers(init.headers);
  const auth = headers.get("Authorization");
  return auth?.startsWith("Bearer ") ? auth.slice(7) : null;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.teamMemberFindMany.mockResolvedValue([]);
  mocks.courseFindUnique.mockResolvedValue(null);
  mocks.userFindUnique.mockResolvedValue(null);
  mocks.teamMemberFindFirst.mockResolvedValue(null);
  mocks.teamFindUnique.mockResolvedValue(null);
  mocks.contributionEventFindUnique.mockResolvedValue(null);
  mocks.contributionEventFindMany.mockResolvedValue([]);
  mocks.contributionEventCreate.mockResolvedValue({ id: "event-1" });
  mocks.teamUpdate.mockResolvedValue({});
  mocks.readmeEmbeddingDeleteMany.mockResolvedValue({ count: 0 });
  mocks.analyzerPost.mockResolvedValue({
    score: 4.5,
    breakdown: {
      functions: 1,
      controlFlow: 0,
      typesClasses: 0,
      importsHandlers: 0,
    },
    anomalyFlags: [],
  });
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("resolveRepositoryAccess security and fallback", () => {
  it("skips revoked, undecryptable, insufficient-scope, and unauthorized tokens across multiple team members", async () => {
    const revokedToken = "gho_revoked_token";
    const missingScopeToken = "gho_missing_scope_token";
    const authorizedToken = "gho_valid_private_token";

    mocks.teamMemberFindMany.mockResolvedValue([
      {
        userId: "member-corrupt",
        user: {
          id: "member-corrupt",
          githubAccessTokenEncrypted: "not-valid-cipher",
        },
      },
      {
        userId: "member-revoked",
        user: {
          id: "member-revoked",
          githubAccessTokenEncrypted: encryptGitHubToken(revokedToken),
        },
      },
      {
        userId: "member-noscope",
        user: {
          id: "member-noscope",
          githubAccessTokenEncrypted: encryptGitHubToken(missingScopeToken),
        },
      },
      {
        userId: "member-valid",
        user: {
          id: "member-valid",
          githubAccessTokenEncrypted: encryptGitHubToken(authorizedToken),
        },
      },
    ]);

    globalThis.fetch = vi.fn(async (_input, init) => {
      const token = authTokenFromHeaders(init);
      if (token === revokedToken) {
        return new Response("Bad credentials", { status: 401 });
      }
      if (token === missingScopeToken) {
        return new Response(
          JSON.stringify({
            private: true,
            default_branch: "main",
            permissions: { pull: true },
          }),
          {
            status: 200,
            headers: { "x-oauth-scopes": "read:user, user:email" },
          },
        );
      }
      if (token === authorizedToken) {
        return new Response(
          JSON.stringify({
            private: true,
            default_branch: "develop",
            permissions: { pull: true, push: false },
          }),
          { status: 200, headers: { "x-oauth-scopes": "read:user, repo" } },
        );
      }
      return new Response("Not found", { status: 404 });
    }) as typeof fetch;

    const access = await resolveRepositoryAccess({
      owner: "AcmeOrg",
      repo: "SecretProject",
      teamId: "team-1",
      courseId: "course-1",
    });

    expect(access).toEqual({
      token: authorizedToken,
      defaultBranch: "develop",
      isPrivate: true,
      source: "user_oauth",
    });
  });

  it("never uses an outsider preferredUserId token even if that user has valid GitHub access", async () => {
    const outsiderToken = "gho_outsider_private_token";
    mocks.teamMemberFindMany.mockResolvedValue([]);
    mocks.courseFindUnique.mockResolvedValue({
      owner: { id: "faculty-1", githubAccessTokenEncrypted: null },
      memberships: [],
    });
    mocks.userFindUnique.mockResolvedValue({
      id: "outsider-1",
      role: "STUDENT",
      githubAccessTokenEncrypted: encryptGitHubToken(outsiderToken),
    });

    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as typeof fetch;

    const access = await resolveRepositoryAccess({
      owner: "AcmeOrg",
      repo: "SecretProject",
      teamId: "team-1",
      courseId: "course-1",
      preferredUserIds: ["outsider-1"],
    });

    expect(access).toEqual({ token: null, source: "public" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects tokens when GitHub reports insufficient permissions (pull=false)", async () => {
    const noPermToken = "gho_no_perm_token";
    mocks.teamMemberFindMany.mockResolvedValue([
      {
        userId: "member-1",
        user: {
          id: "member-1",
          githubAccessTokenEncrypted: encryptGitHubToken(noPermToken),
        },
      },
    ]);

    globalThis.fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            private: true,
            default_branch: "main",
            permissions: { pull: false, push: false },
          }),
          { status: 200, headers: { "x-oauth-scopes": "repo" } },
        ),
    ) as typeof fetch;

    const access = await resolveRepositoryAccess({
      owner: "AcmeOrg",
      repo: "SecretProject",
      teamId: "team-1",
      courseId: "course-1",
    });

    expect(access).toEqual({ token: null, source: "public" });
  });
});

describe("Webhook processing for private repos, README casing, and initial pushes", () => {
  it("processes an initial push (zero beforeSha) and lowercase readme.md on a private repo using a member token", async () => {
    const memberToken = "gho_member_private_token";
    mocks.teamFindFirst.mockResolvedValue({
      id: "team-1",
      courseId: "course-1",
    });
    mocks.teamMemberFindFirst.mockResolvedValue({ userId: "student-1" });
    mocks.teamMemberFindMany.mockResolvedValue([
      {
        userId: "student-1",
        user: {
          id: "student-1",
          githubAccessTokenEncrypted: encryptGitHubToken(memberToken),
        },
      },
    ]);

    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      const token = authTokenFromHeaders(init);
      if (url === "https://api.github.com/repos/AcmeOrg/PrivateApp") {
        if (token !== memberToken)
          return new Response("Not found", { status: 404 });
        return new Response(
          JSON.stringify({
            private: true,
            default_branch: "main",
            permissions: { push: true, pull: true },
          }),
          { status: 200, headers: { "x-oauth-scopes": "repo" } },
        );
      }
      if (
        url ===
        `https://api.github.com/repos/AcmeOrg/PrivateApp/commits/${"c".repeat(40)}`
      ) {
        if (token !== memberToken)
          return new Response("Not found", { status: 404 });
        return new Response(
          JSON.stringify({
            parents: [],
            files: [
              { filename: "src/index.ts", status: "added", additions: 10 },
            ],
            stats: { additions: 10 },
          }),
          { status: 200 },
        );
      }
      if (
        url ===
        `https://raw.githubusercontent.com/AcmeOrg/PrivateApp/${"c".repeat(40)}/src/index.ts`
      ) {
        if (token !== memberToken)
          return new Response("Not found", { status: 404 });
        return new Response("export function init() { return 1; }", {
          status: 200,
        });
      }
      if (
        url ===
        "https://raw.githubusercontent.com/AcmeOrg/PrivateApp/main/readme.md"
      ) {
        if (token !== memberToken)
          return new Response("Not found", { status: 404 });
        return new Response("# Private Lowercase README", { status: 200 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }) as typeof fetch;

    await processGitHubEvent({
      data: {
        deliveryId: "delivery-initial-1",
        eventType: "push",
        repositoryUrl: "https://github.com/AcmeOrg/PrivateApp",
        repositoryFullName: "AcmeOrg/PrivateApp",
        defaultBranch: "main",
        ref: "refs/heads/main",
        senderGithubId: "1001",
        metadata: { repositoryUrl: "https://github.com/AcmeOrg/PrivateApp" },
        readmeChanged: true,
        readmeRemoved: false,
        readmePath: "readme.md",
        beforeSha: "0".repeat(40),
        afterSha: "c".repeat(40),
        commitCount: 1,
      },
    } as never);

    expect(mocks.analyzerPost).toHaveBeenCalledWith(
      "/analyze/diff",
      expect.objectContaining({
        changes: [
          expect.objectContaining({
            path: "src/index.ts",
            before: "",
            after: "export function init() { return 1; }",
          }),
        ],
      }),
    );
    expect(mocks.contributionEventCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        teamId: "team-1",
        userId: "student-1",
        astScore: 4.5,
      }),
    });
    expect(mocks.teamUpdate).toHaveBeenCalledWith({
      where: { id: "team-1" },
      data: { readmeContent: "# Private Lowercase README" },
    });
  });

  it("processes public repository pushes without any stored OAuth tokens", async () => {
    mocks.teamFindFirst.mockResolvedValue({
      id: "team-pub",
      courseId: "course-1",
    });

    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      expect(authTokenFromHeaders(init)).toBeNull();
      if (url.includes("/compare/")) {
        return new Response(
          JSON.stringify({
            files: [
              { filename: "src/main.ts", status: "modified", additions: 5 },
            ],
            commits: [{ sha: "b".repeat(40) }],
          }),
          { status: 200 },
        );
      }
      if (url.includes("raw.githubusercontent.com")) {
        return new Response("export function run() { return 2; }", {
          status: 200,
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }) as typeof fetch;

    await processGitHubEvent({
      data: {
        deliveryId: "delivery-public-1",
        eventType: "push",
        repositoryUrl: "https://github.com/PublicOrg/App",
        repositoryFullName: "PublicOrg/App",
        defaultBranch: "main",
        ref: "refs/heads/main",
        senderGithubId: null,
        metadata: { repositoryUrl: "https://github.com/PublicOrg/App" },
        readmeChanged: false,
        readmeRemoved: false,
        beforeSha: "a".repeat(40),
        afterSha: "b".repeat(40),
        commitCount: 1,
      },
    } as never);

    expect(mocks.contributionEventCreate).toHaveBeenCalledTimes(1);
  });

  it("fails safely without exposing tokens when a private repo lacks any authorized token", async () => {
    mocks.teamFindFirst.mockResolvedValue({
      id: "team-priv",
      courseId: "course-1",
    });
    const badToken = "gho_must_never_leak_in_error";
    mocks.teamMemberFindMany.mockResolvedValue([
      {
        userId: "student-1",
        user: {
          id: "student-1",
          githubAccessTokenEncrypted: encryptGitHubToken(badToken),
        },
      },
    ]);

    globalThis.fetch = vi.fn(
      async () => new Response("Not found", { status: 404 }),
    ) as typeof fetch;

    let caughtError: unknown;
    try {
      await processGitHubEvent({
        data: {
          deliveryId: "delivery-fail-1",
          eventType: "push",
          repositoryUrl: "https://github.com/PrivateOrg/MissingAccess",
          repositoryFullName: "PrivateOrg/MissingAccess",
          defaultBranch: "main",
          ref: "refs/heads/main",
          senderGithubId: null,
          metadata: {
            repositoryUrl: "https://github.com/PrivateOrg/MissingAccess",
          },
          readmeChanged: false,
          readmeRemoved: false,
          beforeSha: "a".repeat(40),
          afterSha: "b".repeat(40),
          commitCount: 1,
        },
      } as never);
    } catch (error) {
      caughtError = error;
    }

    expect(caughtError).toBeInstanceOf(Error);
    expect((caughtError as Error).message).not.toContain(badToken);
    expect(mocks.contributionEventCreate).not.toHaveBeenCalled();
  });
});

describe("Similarity and Viva with private repositories", () => {
  it("fetches private repository trees and source files for similarity using authorized team tokens", async () => {
    const tokenA = "gho_team_a_private_token";
    const tokenB = "gho_team_b_private_token";

    mocks.teamFindMany.mockResolvedValue([
      {
        id: "team-a",
        name: "Team A",
        githubRepoUrl: "https://github.com/Org/RepoA",
        readmeContent: "# A",
      },
      {
        id: "team-b",
        name: "Team B",
        githubRepoUrl: "https://github.com/Org/RepoB",
        readmeContent: "# B",
      },
    ]);
    mocks.queryRaw.mockResolvedValue([
      { teamAId: "team-a", teamBId: "team-b", readmeScore: 0.9 },
    ]);
    mocks.teamMemberFindMany.mockImplementation(
      async ({ where }: { where: { teamId: string } }) => {
        if (where.teamId === "team-a") {
          return [
            {
              userId: "student-a",
              user: {
                id: "student-a",
                githubAccessTokenEncrypted: encryptGitHubToken(tokenA),
              },
            },
          ];
        }
        return [
          {
            userId: "student-b",
            user: {
              id: "student-b",
              githubAccessTokenEncrypted: encryptGitHubToken(tokenB),
            },
          },
        ];
      },
    );
    mocks.analyzerPost.mockImplementation(async (path: string) => {
      if (path === "/similarity/winnowing") {
        return { score: 42, matched_fingerprints: 3, details: {} };
      }
      return { status: "ok" };
    });
    mocks.similarityReportUpsert.mockImplementation(
      async ({ create }: { create: Record<string, unknown> }) => ({
        id: "report-1",
        ...create,
        teamA: { id: "team-a", name: "Team A" },
        teamB: { id: "team-b", name: "Team B" },
      }),
    );

    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      const token = authTokenFromHeaders(init);
      if (url === "https://api.github.com/repos/Org/RepoA") {
        if (token !== tokenA) return new Response("Not found", { status: 404 });
        return new Response(
          JSON.stringify({
            private: true,
            default_branch: "main",
            permissions: { pull: true },
          }),
          { status: 200 },
        );
      }
      if (url === "https://api.github.com/repos/Org/RepoB") {
        if (token !== tokenB) return new Response("Not found", { status: 404 });
        return new Response(
          JSON.stringify({
            private: true,
            default_branch: "main",
            permissions: { pull: true },
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/branches/main")) {
        return new Response(
          JSON.stringify({ commit: { sha: "d".repeat(40) } }),
          { status: 200 },
        );
      }
      if (url.includes("/git/trees/")) {
        return new Response(
          JSON.stringify({ tree: [{ type: "blob", path: "src/app.ts" }] }),
          { status: 200 },
        );
      }
      if (url.includes("raw.githubusercontent.com")) {
        return new Response("export const x = 1;", { status: 200 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }) as typeof fetch;

    const reports = await runCourseSimilarity("course-1", "faculty-1");
    expect(reports).toHaveLength(1);
    expect(mocks.analyzerPost).toHaveBeenCalledWith("/similarity/winnowing", {
      filesA: [{ path: "src/app.ts", content: "export const x = 1;" }],
      filesB: [{ path: "src/app.ts", content: "export const x = 1;" }],
    }, expect.any(AbortSignal));
  });

  it("loads authored diffs from a private repo initial push for viva generation using the student/faculty token", async () => {
    const app = express();
    app.use(express.json());
    app.use("/teams", teamEvaluationRouter);

    const studentToken = "gho_viva_private_token";
    mocks.teamFindUnique.mockResolvedValue({
      courseId: "course-1",
      githubRepoUrl: "https://github.com/Org/PrivateViva",
      members: [{ userId: "student-1" }],
    });
    mocks.userFindUnique.mockResolvedValue({
      id: "student-1",
      name: "Student One",
    });
    mocks.contributionEventFindMany.mockResolvedValue([
      {
        astScore: 5,
        astBreakdown: { functions: 1 },
        metadata: { before: "0".repeat(40), after: "e".repeat(40) },
      },
    ]);
    mocks.teamMemberFindMany.mockResolvedValue([
      {
        userId: "student-1",
        user: {
          id: "student-1",
          githubAccessTokenEncrypted: encryptGitHubToken(studentToken),
        },
      },
    ]);
    const questions = Array.from({ length: 4 }, (_, index) => ({
      question: `Question ${index + 1}`,
      expectedAnswer: "Answer",
      difficulty: "medium",
      fileRef: "src/feature.ts",
      reasoning: "Authored in initial push",
    }));
    mocks.analyzerPost.mockResolvedValue({
      questions,
      modelUsed: "mock-fallback",
    });
    mocks.vivaCreate.mockResolvedValue({
      id: "viva-1",
      questions,
      modelUsed: "mock-fallback",
    });

    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      const token = authTokenFromHeaders(init);
      if (token !== studentToken)
        return new Response("Not found", { status: 404 });
      if (url === "https://api.github.com/repos/Org/PrivateViva") {
        return new Response(
          JSON.stringify({
            private: true,
            default_branch: "main",
            permissions: { pull: true },
          }),
          { status: 200 },
        );
      }
      if (
        url ===
        `https://api.github.com/repos/Org/PrivateViva/commits/${"e".repeat(40)}`
      ) {
        return new Response(
          JSON.stringify({
            files: [
              {
                filename: "src/feature.ts",
                patch: "@@ -0,0 +1 @@\n+export const feature = true;",
              },
            ],
          }),
          { status: 200 },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }) as typeof fetch;

    const response = await request(app)
      .post("/teams/team-1/viva/student-1")
      .set("x-user-id", "faculty-1")
      .set("x-role", "FACULTY")
      .send({});

    expect(response.status).toBe(201);
    expect(mocks.analyzerPost).toHaveBeenCalledWith(
      "/ai/viva-questions",
      expect.objectContaining({
        studentName: "Student One",
        authoredFiles: [
          {
            path: "src/feature.ts",
            diff: "@@ -0,0 +1 @@\n+export const feature = true;",
          },
        ],
      }),
    );
  });
});

describe("BUG-10 regression coverage: mixed-case README webhook & multi-commit initial push", () => {
  it("queues mixed-case ReadMe.Md and zero beforeSha from POST /webhooks/github", async () => {
    const app = express();
    app.use("/webhooks/github", githubWebhookRouter);

    const payload = JSON.stringify({
      repository: {
        html_url: "https://github.com/AcmeOrg/App",
        default_branch: "main",
      },
      sender: { id: 1001 },
      ref: "refs/heads/main",
      before: "0".repeat(40),
      after: "f".repeat(40),
      commits: [
        {
          id: "f".repeat(40),
          message: "Initial import",
          added: ["ReadMe.Md", "src/app.ts"],
        },
      ],
    });
    const sig = `sha256=${createHmac("sha256", "test-webhook-secret").update(payload).digest("hex")}`;

    const response = await request(app)
      .post("/webhooks/github")
      .set("Content-Type", "application/json")
      .set("x-github-event", "push")
      .set("x-github-delivery", "delivery-bug10-1")
      .set("x-hub-signature-256", sig)
      .send(payload);

    expect(response.status).toBe(200);
    expect(mocks.queueAdd).toHaveBeenCalledWith(
      "push",
      expect.objectContaining({
        readmeChanged: true,
        readmeRemoved: false,
        readmePath: "ReadMe.Md",
        beforeSha: "0".repeat(40),
        afterSha: "f".repeat(40),
      }),
      expect.any(Object),
    );
  });

  it("analyzes multi-commit initial push via git tree and falls back to /repos/.../readme on 404", async () => {
    mocks.teamFindFirst.mockResolvedValue({
      id: "team-1",
      courseId: "course-1",
    });

    globalThis.fetch = vi.fn(async (input) => {
      const url = String(input);
      if (
        url ===
        `https://api.github.com/repos/PublicOrg/MultiInit/commits/${"f".repeat(40)}`
      ) {
        return new Response(
          JSON.stringify({
            parents: [{ sha: "1".repeat(40) }],
            stats: { additions: 15 },
          }),
          { status: 200 },
        );
      }
      if (
        url ===
        `https://api.github.com/repos/PublicOrg/MultiInit/git/trees/${"f".repeat(40)}?recursive=1`
      ) {
        return new Response(
          JSON.stringify({
            tree: [
              { type: "blob", path: "src/a.ts" },
              { type: "blob", path: "src/b.ts" },
            ],
          }),
          { status: 200 },
        );
      }
      if (
        url.includes("raw.githubusercontent.com") &&
        url.endsWith("ReadMe.Md")
      ) {
        return new Response("Not found", { status: 404 });
      }
      if (
        url ===
        "https://api.github.com/repos/PublicOrg/MultiInit/readme?ref=main"
      ) {
        return new Response("# Mixed Case Fallback README", { status: 200 });
      }
      if (url.includes("raw.githubusercontent.com")) {
        return new Response("export const value = 1;\n", { status: 200 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }) as typeof fetch;

    await processGitHubEvent({
      data: {
        deliveryId: "delivery-multi-init",
        eventType: "push",
        repositoryUrl: "https://github.com/PublicOrg/MultiInit",
        repositoryFullName: "PublicOrg/MultiInit",
        defaultBranch: "main",
        ref: "refs/heads/main",
        senderGithubId: null,
        metadata: { repositoryUrl: "https://github.com/PublicOrg/MultiInit" },
        readmeChanged: true,
        readmeRemoved: false,
        readmePath: "ReadMe.Md",
        beforeSha: "0".repeat(40),
        afterSha: "f".repeat(40),
        commitCount: 2,
      },
    } as never);

    expect(mocks.analyzerPost).toHaveBeenCalledWith(
      "/analyze/diff",
      expect.objectContaining({
        changes: expect.arrayContaining([
          expect.objectContaining({ path: "src/a.ts", before: "" }),
          expect.objectContaining({ path: "src/b.ts", before: "" }),
        ]),
      }),
    );
    expect(mocks.teamUpdate).toHaveBeenCalledWith({
      where: { id: "team-1" },
      data: { readmeContent: "# Mixed Case Fallback README" },
    });
  });
});
