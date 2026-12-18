import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import express from "express";
import request from "supertest";
import ts from "typescript";
import { beforeEach, describe, expect, it, vi } from "vitest";
type CourseRoleAccess = {
  currentUserRole: "ADMIN" | "FACULTY" | "INSTRUCTOR" | "STUDENT";
  courseRole: "ADMIN" | "FACULTY" | "INSTRUCTOR" | "STUDENT";
  canManageTeams: boolean;
  canCreateTeams: boolean;
  canEvaluate: boolean;
  canViewSimilarity: boolean;
};

type CourseAccessState =
  | { status: "loading" }
  | { status: "error"; error: string }
  | { status: "ready"; access: CourseRoleAccess };

function loadFrontendCourseAccessHelpers() {
  const filePath = path.resolve(
    process.cwd(),
    "..",
    "web",
    "lib",
    "course-access.ts",
  );
  const source = fs.readFileSync(filePath, "utf8");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const moduleShim: { exports: Record<string, unknown> } = { exports: {} };
  vm.runInNewContext(transpiled.outputText, {
    exports: moduleShim.exports,
    module: moduleShim,
  });
  return moduleShim.exports as {
    canShowEvaluationLink: (state: CourseAccessState) => boolean;
    canShowSimilarityPanel: (state: CourseAccessState) => boolean;
    normalizeCourseRoleAccess: (raw: unknown) => CourseRoleAccess;
  };
}

const {
  canShowEvaluationLink,
  canShowSimilarityPanel,
  normalizeCourseRoleAccess,
} = loadFrontendCourseAccessHelpers();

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
    courseFindUnique: vi.fn(),
    courseFindMany: vi.fn(),
    contributionFindMany: vi.fn(),
    teamFindMany: vi.fn(),
    teamMemberFindMany: vi.fn(),
    similarityReportFindMany: vi.fn(),
    similarityRun: vi.fn(),
    rubricFindMany: vi.fn(),
  };
});

vi.mock("./db", () => ({
  prisma: {
    course: {
      findUnique: mocks.courseFindUnique,
      findMany: mocks.courseFindMany,
    },
    contributionEvent: { findMany: mocks.contributionFindMany },
    team: { findMany: mocks.teamFindMany },
    teamMember: { findMany: mocks.teamMemberFindMany },
    similarityReport: { findMany: mocks.similarityReportFindMany },
    rubricCriterion: { findMany: mocks.rubricFindMany, createMany: vi.fn() },
  },
}));

vi.mock("./auth", () => ({
  requireAuth: (
    req: express.Request,
    res: express.Response,
    next: express.NextFunction,
  ) => {
    res.locals.user = {
      id: req.header("x-user-id") ?? "user-1",
      role: req.header("x-role") ?? "STUDENT",
    };
    next();
  },
  requireRole:
    (...roles: string[]) =>
    (
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction,
    ) => {
      if (roles.includes(res.locals.user?.role)) next();
      else res.status(403).json({ error: "Insufficient permissions" });
    },
}));

vi.mock("./similarity-queue", () => ({ enqueueSimilarityRun: mocks.similarityRun, getSimilarityRun: vi.fn() }));
vi.mock("./similarity-rate-limit", () => ({
  similarityRunLimiter: (
    _req: express.Request,
    _res: express.Response,
    next: express.NextFunction,
  ) => next(),
}));
vi.mock("./analyzer-client", () => ({ analyzerPost: vi.fn() }));

import { coursesRouter } from "./courses";
import { courseEvaluationRouter } from "./evaluations";

const app = express();
app.use(express.json());
app.use("/courses", coursesRouter);
app.use("/courses", courseEvaluationRouter);

type CourseMockRecord = {
  id: string;
  name: string;
  ownerId: string;
  joinCode: string;
  createdAt: Date;
  memberships: Array<{
    userId: string;
    user: {
      id: string;
      name: string;
      role: "ADMIN" | "FACULTY" | "INSTRUCTOR" | "STUDENT";
      githubId: string;
      githubUsername: string | null;
      avatarUrl: string | null;
    };
  }>;
};

const coursesDb: Record<string, CourseMockRecord> = {
  "course-owned": {
    id: "course-owned",
    name: "Owned Capstone",
    ownerId: "user-multi",
    joinCode: "OWN123",
    createdAt: new Date("2026-12-01T00:00:00Z"),
    memberships: [
      {
        userId: "student-1",
        user: {
          id: "student-1",
          name: "Student One",
          role: "STUDENT",
          githubId: "101",
          githubUsername: "student-one",
          avatarUrl: null,
        },
      },
    ],
  },
  "course-enrolled-faculty": {
    id: "course-enrolled-faculty",
    name: "Shared Faculty Course",
    ownerId: "other-owner",
    joinCode: "SHR456",
    createdAt: new Date("2026-12-02T00:00:00Z"),
    memberships: [
      {
        userId: "user-multi",
        user: {
          id: "user-multi",
          name: "Prof. Multi",
          role: "INSTRUCTOR",
          githubId: "202",
          githubUsername: "prof-multi",
          avatarUrl: null,
        },
      },
      {
        userId: "student-2",
        user: {
          id: "student-2",
          name: "Student Two",
          role: "STUDENT",
          githubId: "102",
          githubUsername: "student-two",
          avatarUrl: null,
        },
      },
    ],
  },
  "course-unrelated": {
    id: "course-unrelated",
    name: "Foreign Course",
    ownerId: "foreign-owner",
    joinCode: "FOR789",
    createdAt: new Date("2026-12-03T00:00:00Z"),
    memberships: [],
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.courseFindUnique.mockImplementation(
    async ({ where }: { where: { id?: string } }) =>
      where.id ? (coursesDb[where.id] ?? null) : null,
  );
  mocks.teamMemberFindMany.mockResolvedValue([]);
  mocks.similarityReportFindMany.mockResolvedValue([]);
  mocks.similarityRun.mockResolvedValue([]);
  mocks.teamFindMany.mockResolvedValue([]);
  mocks.rubricFindMany.mockResolvedValue([
    {
      id: "crit-1",
      courseId: "course-owned",
      title: "Implementation",
      description: "Core code",
      maxPoints: 10,
      weight: 1,
      order: 0,
    },
  ]);
});

describe("BUG-14 role-based access and UI gating", () => {
  it("returns course-scoped evaluator and similarity permissions matching user role", async () => {
    const studentView = await request(app)
      .get("/courses/course-owned/members")
      .set("x-user-id", "student-1")
      .set("x-role", "STUDENT");
    expect(studentView.status).toBe(200);
    expect(studentView.body).toMatchObject({
      currentUserRole: "STUDENT",
      courseRole: "STUDENT",
      canEvaluate: false,
      canViewSimilarity: false,
      canManageTeams: false,
    });

    const facultyOwnerView = await request(app)
      .get("/courses/course-owned/members")
      .set("x-user-id", "user-multi")
      .set("x-role", "FACULTY");
    expect(facultyOwnerView.status).toBe(200);
    expect(facultyOwnerView.body).toMatchObject({
      currentUserRole: "FACULTY",
      courseRole: "FACULTY",
      canEvaluate: true,
      canViewSimilarity: true,
    });

    const enrolledInstructorView = await request(app)
      .get("/courses/course-enrolled-faculty/members")
      .set("x-user-id", "user-multi")
      .set("x-role", "INSTRUCTOR");
    expect(enrolledInstructorView.status).toBe(200);
    expect(enrolledInstructorView.body).toMatchObject({
      currentUserRole: "INSTRUCTOR",
      courseRole: "INSTRUCTOR",
      canEvaluate: true,
      canViewSimilarity: true,
    });

    const adminView = await request(app)
      .get("/courses/course-unrelated/members")
      .set("x-user-id", "admin-1")
      .set("x-role", "ADMIN");
    expect(adminView.status).toBe(200);
    expect(adminView.body).toMatchObject({
      currentUserRole: "ADMIN",
      courseRole: "ADMIN",
      canEvaluate: true,
      canViewSimilarity: true,
    });

    const unrelatedFacultyView = await request(app)
      .get("/courses/course-unrelated/members")
      .set("x-user-id", "user-multi")
      .set("x-role", "FACULTY");
    expect(unrelatedFacultyView.status).toBe(403);
  });

  it("blocks direct student access to similarity GET/RUN and faculty overview APIs with 403", async () => {
    const simGet = await request(app)
      .get("/courses/course-owned/global/similarity")
      .set("x-user-id", "student-1")
      .set("x-role", "STUDENT");
    expect(simGet.status).toBe(403);
    expect(mocks.similarityReportFindMany).not.toHaveBeenCalled();

    const simRun = await request(app)
      .post("/courses/course-owned/global/similarity/run")
      .set("x-user-id", "student-1")
      .set("x-role", "STUDENT");
    expect(simRun.status).toBe(403);
    expect(mocks.similarityRun).not.toHaveBeenCalled();

    const facultyOverview = await request(app)
      .get("/courses/course-owned/faculty/overview")
      .set("x-user-id", "student-1")
      .set("x-role", "STUDENT");
    expect(facultyOverview.status).toBe(403);
  });

  it("allows faculty, instructors, and admins to load and run similarity analysis", async () => {
    for (const [userId, role] of [
      ["user-multi", "FACULTY"],
      ["user-multi", "INSTRUCTOR"],
      ["admin-1", "ADMIN"],
    ] as const) {
      const courseId =
        role === "FACULTY"
          ? "course-owned"
          : role === "INSTRUCTOR"
            ? "course-enrolled-faculty"
            : "course-unrelated";
      const simGet = await request(app)
        .get(`/courses/${courseId}/global/similarity`)
        .set("x-user-id", userId)
        .set("x-role", role);
      expect(simGet.status).toBe(200);

      const simRun = await request(app)
        .post(`/courses/${courseId}/global/similarity/run`)
        .set("x-user-id", userId)
        .set("x-role", role);
      expect(simRun.status).toBe(202);
    }
  });

  it("gates UI role helpers across loading, missing/error, student, faculty/admin, and course switches", () => {
    const loadingState: CourseAccessState = { status: "loading" };
    expect(canShowEvaluationLink(loadingState)).toBe(false);
    expect(canShowSimilarityPanel(loadingState)).toBe(false);

    const errorState: CourseAccessState = {
      status: "error",
      error: "Unavailable",
    };
    expect(canShowEvaluationLink(errorState)).toBe(false);
    expect(canShowSimilarityPanel(errorState)).toBe(false);

    const missingRole = normalizeCourseRoleAccess({});
    expect(missingRole.canEvaluate).toBe(false);
    expect(missingRole.canViewSimilarity).toBe(false);

    // Even if a flag were tampered/true for a student role, UI normalizer refuses to grant evaluator access
    const studentRole = normalizeCourseRoleAccess({
      currentUserRole: "STUDENT",
      courseRole: "STUDENT",
      canEvaluate: true,
      canViewSimilarity: true,
    });
    expect(studentRole.canEvaluate).toBe(false);
    expect(studentRole.canViewSimilarity).toBe(false);
    expect(
      canShowEvaluationLink({ status: "ready", access: studentRole }),
    ).toBe(false);
    expect(
      canShowSimilarityPanel({ status: "ready", access: studentRole }),
    ).toBe(false);

    const facultyAccess = normalizeCourseRoleAccess({
      currentUserRole: "FACULTY",
      courseRole: "FACULTY",
      canEvaluate: true,
      canViewSimilarity: true,
    });
    expect(
      canShowEvaluationLink({ status: "ready", access: facultyAccess }),
    ).toBe(true);
    expect(
      canShowSimilarityPanel({ status: "ready", access: facultyAccess }),
    ).toBe(true);

    const adminAccess = normalizeCourseRoleAccess({
      currentUserRole: "ADMIN",
      courseRole: "ADMIN",
      canEvaluate: true,
      canViewSimilarity: true,
    });
    expect(
      canShowEvaluationLink({ status: "ready", access: adminAccess }),
    ).toBe(true);
    expect(
      canShowSimilarityPanel({ status: "ready", access: adminAccess }),
    ).toBe(true);

    // Simulating switching from a faculty course to a loading or student-scoped course resets visibility
    const switchedToLoading: CourseAccessState = loadingState;
    expect(canShowEvaluationLink(switchedToLoading)).toBe(false);
    expect(canShowSimilarityPanel(switchedToLoading)).toBe(false);
  });
});
