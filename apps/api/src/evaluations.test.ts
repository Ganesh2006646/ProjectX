import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "./db";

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
    analyzerPost: vi.fn(),
    courseFindUnique: vi.fn(),
    teamFindMany: vi.fn(),
    teamFindUnique: vi.fn(),
    rubricFindMany: vi.fn(),
    rubricAggregate: vi.fn(),
    rubricCreate: vi.fn(),
    rubricCreateMany: vi.fn(),
    rubricCreateManyAndReturn: vi.fn(),
    rubricUpdate: vi.fn(),
    rubricDeleteMany: vi.fn(),
    rubricFindFirst: vi.fn(),
    rubricEvaluationFindFirst: vi.fn(),
    rubricEvaluationFindMany: vi.fn(),
    rubricEvaluationCreate: vi.fn(),
    rubricEvaluationUpdate: vi.fn(),
    rubricEvaluationUpsert: vi.fn(),
    transactionRunner: vi.fn(),
    teamMemberFindUnique: vi.fn(),
    userFindUnique: vi.fn(),
    contributionFindMany: vi.fn(),
    auditCreate: vi.fn(),
    auditFindFirst: vi.fn(),
    vivaCreate: vi.fn(),
    vivaFindMany: vi.fn(),
  };
});

vi.mock("./db", () => ({
  prisma: {
    course: { findUnique: mocks.courseFindUnique },
    team: { findMany: mocks.teamFindMany, findUnique: mocks.teamFindUnique },
    rubricCriterion: {
      findMany: mocks.rubricFindMany,
      aggregate: mocks.rubricAggregate,
      create: mocks.rubricCreate,
      createMany: mocks.rubricCreateMany,
      createManyAndReturn: mocks.rubricCreateManyAndReturn,
      update: mocks.rubricUpdate,
      deleteMany: mocks.rubricDeleteMany,
      findFirst: mocks.rubricFindFirst,
    },
    rubricEvaluation: {
      findFirst: mocks.rubricEvaluationFindFirst,
      findMany: mocks.rubricEvaluationFindMany,
      create: mocks.rubricEvaluationCreate,
      update: mocks.rubricEvaluationUpdate,
      upsert: mocks.rubricEvaluationUpsert,
    },
    teamMember: { findUnique: mocks.teamMemberFindUnique },
    user: { findUnique: mocks.userFindUnique },
    contributionEvent: { findMany: mocks.contributionFindMany },
    vaporwareAudit: {
      create: mocks.auditCreate,
      findFirst: mocks.auditFindFirst,
    },
    vivaQuestionSet: { create: mocks.vivaCreate, findMany: mocks.vivaFindMany },
    $transaction: vi.fn(async (callback: (transaction: unknown) => unknown) =>
      mocks.transactionRunner(callback),
    ),
  },
}));

vi.mock("./auth", () => ({
  requireAuth: (
    req: express.Request,
    res: express.Response,
    next: express.NextFunction,
  ) => {
    res.locals.user = {
      id: "instructor-1",
      role: req.header("x-role") ?? "INSTRUCTOR",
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

vi.mock("./analyzer-client", () => ({ analyzerPost: mocks.analyzerPost }));

import {
  calculateWeightedTotal,
  courseEvaluationRouter,
  publicShowcaseRouter,
  teamEvaluationRouter,
} from "./evaluations";

const app = express();
app.use(express.json());
app.use("/courses", courseEvaluationRouter);
app.use("/teams", teamEvaluationRouter);
app.use("/public/showcase", publicShowcaseRouter);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.transactionRunner.mockImplementation(
    async (callback: (transaction: unknown) => unknown) =>
      callback({
        $queryRaw: vi.fn(),
        rubricCriterion: {
          findMany: mocks.rubricFindMany,
          create: mocks.rubricCreate,
          createMany: mocks.rubricCreateMany,
          update: mocks.rubricUpdate,
          deleteMany: mocks.rubricDeleteMany,
        },
        rubricEvaluation: {
          findFirst: mocks.rubricEvaluationFindFirst,
          findMany: mocks.rubricEvaluationFindMany,
          create: mocks.rubricEvaluationCreate,
          update: mocks.rubricEvaluationUpdate,
          upsert: mocks.rubricEvaluationUpsert,
        },
      }),
  );
  mocks.rubricEvaluationFindFirst.mockResolvedValue(null);
  mocks.rubricFindMany.mockResolvedValue([
    {
      id: "criterion-1",
      courseId: "course-1",
      title: "Implementation",
      description: "Working implementation",
      maxPoints: 10,
      weight: 0.6,
      order: 0,
    },
    {
      id: "criterion-2",
      courseId: "course-1",
      title: "Testing",
      description: "Useful tests",
      maxPoints: 10,
      weight: 0.4,
      order: 1,
    },
  ]);
});

describe("Sprint 4 evaluation APIs", () => {
  it("denies students access to faculty evaluation routes", async () => {
    const response = await request(app)
      .get("/courses/course-1/faculty/overview")
      .set("x-role", "STUDENT");
    expect(response.status).toBe(403);
  });

  it("calculates a normalized weighted rubric score", () => {
    expect(
      calculateWeightedTotal(
        [
          { id: "a", maxPoints: 10, weight: 0.75 },
          { id: "b", maxPoints: 20, weight: 0.25 },
        ],
        { a: 8, b: 10 },
      ),
    ).toBe(72.5);
  });

  it("returns an RFC-4180 CSV attachment for an instructor", async () => {
    mocks.teamFindMany.mockResolvedValue([
      {
        id: "team-1",
        name: "Team, One",
        rubricEvaluations: [
          {
            studentId: null,
            scores: { "criterion-1": 8, "criterion-2": 7 },
            totalScore: 76,
            feedback: 'Good, "work"',
          },
        ],
      },
    ]);
    const response = await request(app)
      .get("/courses/course-1/export/csv")
      .set("x-role", "INSTRUCTOR");
    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("text/csv");
    expect(response.headers["content-disposition"]).toContain("attachment;");
    expect(response.text).toContain('"Team, One"');
    expect(response.text).toContain('"Good, ""work"""');
  });

  it("denies students course gradebook exports", async () => {
    const response = await request(app)
      .get("/courses/course-1/export/csv")
      .set("x-role", "STUDENT");
    expect(response.status).toBe(403);
  });

  it("returns a PDF attachment for a team evaluation report", async () => {
    mocks.teamFindUnique.mockResolvedValue({
      id: "team-1",
      name: "Team One",
      course: { name: "Software Engineering" },
      contributionEvents: [],
      vaporwareAudits: [],
      rubricEvaluations: [],
      vivaQuestionSets: [],
    });
    const response = await request(app)
      .get("/teams/team-1/export/pdf")
      .set("x-role", "FACULTY");
    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toContain("application/pdf");
    expect(response.headers["content-disposition"]).toContain("attachment;");
    expect(response.body.subarray(0, 4).toString()).toBe("%PDF");
  });

  it("only returns the explicit public showcase allowlist", async () => {
    mocks.teamFindMany.mockResolvedValue([
      {
        id: "team-public",
        name: "Public team",
        course: { name: "Course" },
        showcaseSummary: "Public summary",
        showcaseTags: ["demo"],
        demoUrl: "https://example.test",
        readmeContent: "# Public README",
        _count: { members: 3, contributionEvents: 2 },
        contributionEvents: [{ astScore: 4 }],
        tasks: [{ title: "private task" }],
        anomalyFlags: ["PRIVATE_FLAG"],
        rubricEvaluations: [{ totalScore: 100 }],
        vivaQuestionSets: [{ questions: ["private question"] }],
      },
    ]);
    const response = await request(app).get("/public/showcase");
    expect(response.status).toBe(200);
    expect(response.body.teams[0]).toMatchObject({
      id: "team-public",
      summary: "Public summary",
      memberCount: 3,
      contributionCount: 2,
    });
    expect(mocks.teamFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ isPublishedToShowcase: true }),
      }),
    );
    expect(JSON.stringify(response.body)).not.toMatch(
      /private task|PRIVATE_FLAG|rubricEvaluations|vivaQuestionSets|Public README/,
    );
  });

  it("orchestrates and persists vaporware audit output", async () => {
    mocks.teamFindUnique.mockResolvedValue({
      id: "team-1",
      courseId: "course-1",
      readmeContent: "# Features\n- reports",
      contributionEvents: [],
    });
    const audit = {
      id: "audit-1",
      teamId: "team-1",
      courseId: "course-1",
      realityScore: 75,
      verifiedClaims: [{ claim: "reports", evidence: "src/report.ts" }],
      unverifiedClaims: [],
      summary: "Evidence supports the claim.",
      modelUsed: "mock-fallback",
      createdAt: new Date().toISOString(),
    };
    mocks.analyzerPost.mockResolvedValue(audit);
    mocks.auditCreate.mockResolvedValue(audit);
    const response = await request(app)
      .post("/teams/team-1/vaporware-audit")
      .set("x-role", "INSTRUCTOR")
      .send({});
    expect(response.status).toBe(201);
    expect(mocks.analyzerPost).toHaveBeenCalledWith(
      "/ai/vaporware-audit",
      expect.objectContaining({
        readmeText: "# Features\n- reports",
        fileTree: [],
      }),
    );
    expect(mocks.auditCreate).toHaveBeenCalled();
  });

  it("orchestrates and persists four per-student viva questions", async () => {
    mocks.teamFindUnique.mockResolvedValue({
      courseId: "course-1",
      githubRepoUrl: null,
      members: [{ userId: "student-1" }],
    });
    mocks.userFindUnique.mockResolvedValue({
      id: "student-1",
      name: "Student",
    });
    mocks.contributionFindMany.mockResolvedValue([]);
    const questions = Array.from({ length: 4 }, (_, index) => ({
      question: `Question ${index + 1}`,
      expectedAnswer: "An expected answer",
      difficulty: "medium",
      fileRef: null,
      reasoning: "Grounded in submitted work",
    }));
    mocks.analyzerPost.mockResolvedValue({
      questions,
      modelUsed: "mock-fallback",
    });
    mocks.vivaCreate.mockResolvedValue({
      teamId: "team-1",
      studentId: "student-1",
      questions,
      modelUsed: "mock-fallback",
    });
    const response = await request(app)
      .post("/teams/team-1/viva/student-1")
      .set("x-role", "FACULTY")
      .send({});
    expect(response.status).toBe(201);
    expect(mocks.analyzerPost).toHaveBeenCalledWith(
      "/ai/viva-questions",
      expect.objectContaining({
        studentName: "Student",
        astSummary: "{}",
      }),
    );
    expect(mocks.vivaCreate).toHaveBeenCalled();
  });
});

describe("Rubric criterion ID persistence and CSV export", () => {
  type StoredCriterion = {
    id: string;
    courseId: string;
    title: string;
    description: string;
    maxPoints: number;
    weight: number;
    order: number;
  };
  type StoredEvaluation = {
    id: string;
    courseId: string;
    teamId: string;
    studentId: string | null;
    evaluatorId: string;
    scores: Record<string, number>;
    totalScore: number;
    feedback: string | null;
    updatedAt: Date;
    student: { name: string } | null;
  };

  function setupStatefulRubricStore(
    initialCriteria: StoredCriterion[],
    initialEvaluations: StoredEvaluation[],
  ) {
    let criteria = initialCriteria.map((item) => ({ ...item }));
    const evaluations = initialEvaluations.map((item) => ({
      ...item,
      scores: { ...item.scores },
    }));
    let nextId = 100;

    mocks.rubricFindMany.mockImplementation(
      async ({ where }: { where: { courseId: string } }) =>
        criteria
          .filter((item) => item.courseId === where.courseId)
          .sort((a, b) => a.order - b.order)
          .map((item) => ({ ...item })),
    );
    mocks.rubricUpdate.mockImplementation(
      async ({
        where,
        data,
      }: {
        where: { id: string };
        data: Partial<StoredCriterion>;
      }) => {
        const target = criteria.find((item) => item.id === where.id);
        if (!target) throw new Error(`Missing criterion ${where.id}`);
        if (data.order !== undefined) {
          const collision = criteria.find(
            (item) =>
              item.courseId === target.courseId &&
              item.id !== target.id &&
              item.order === data.order,
          );
          if (collision)
            throw new Error(
              `Unique constraint failed on (courseId, order=${data.order})`,
            );
        }
        Object.assign(target, data);
        return { ...target };
      },
    );
    mocks.rubricCreate.mockImplementation(
      async ({ data }: { data: Omit<StoredCriterion, "id"> }) => {
        const collision = criteria.find(
          (item) =>
            item.courseId === data.courseId && item.order === data.order,
        );
        if (collision)
          throw new Error(
            `Unique constraint failed on (courseId, order=${data.order})`,
          );
        const created: StoredCriterion = {
          id: `criterion-${nextId++}`,
          ...data,
        };
        criteria.push(created);
        return { ...created };
      },
    );
    mocks.rubricDeleteMany.mockImplementation(
      async ({
        where,
      }: {
        where: { courseId: string; id?: { in: string[] } };
      }) => {
        const toRemove = new Set(where.id?.in ?? []);
        const before = criteria.length;
        criteria = criteria.filter(
          (item) =>
            item.courseId !== where.courseId ||
            (where.id ? !toRemove.has(item.id) : false),
        );
        return { count: before - criteria.length };
      },
    );
    mocks.rubricEvaluationFindMany.mockImplementation(
      async ({ where }: { where: { courseId: string } }) =>
        evaluations
          .filter((item) => item.courseId === where.courseId)
          .map((item) => ({ ...item, scores: { ...item.scores } })),
    );
    mocks.rubricEvaluationFindFirst.mockImplementation(async ({ where }) =>
      evaluations.find((evaluation) => evaluation.courseId === where.courseId) ?? null,
    );
    mocks.teamFindMany.mockImplementation(async () => [
      {
        id: "team-1",
        name: "Team Alpha",
        rubricEvaluations: evaluations.map((item) => ({
          studentId: item.studentId,
          scores: { ...item.scores },
          totalScore: item.totalScore,
          feedback: item.feedback,
          student: item.student,
        })),
      },
    ]);

    return {
      getCriteria: () => criteria,
      getEvaluations: () => evaluations,
    };
  }

  it("locks graded criterion definitions and preserves original CSV scores and columns", async () => {
    const store = setupStatefulRubricStore(
      [
        {
          id: "crit-impl",
          courseId: "course-1",
          title: "Implementation",
          description: "Initial description",
          maxPoints: 10,
          weight: 0.6,
          order: 0,
        },
        {
          id: "crit-test",
          courseId: "course-1",
          title: "Testing",
          description: "Initial tests",
          maxPoints: 10,
          weight: 0.4,
          order: 1,
        },
      ],
      [
        {
          id: "eval-1",
          courseId: "course-1",
          teamId: "team-1",
          studentId: null,
          evaluatorId: "instructor-1",
          scores: { "crit-impl": 9, "crit-test": 8 },
          totalScore: 86,
          feedback: "Solid engineering",
          updatedAt: new Date("2026-12-10T00:00:00Z"),
          student: null,
        },
      ],
    );

    const updateResponse = await request(app)
      .put("/courses/course-1/rubric")
      .set("x-role", "FACULTY")
      .send({
        criteria: [
          {
            id: "crit-test",
            title: "Testing & QA",
            description: "Updated automated test coverage expectations",
            maxPoints: 10,
            weight: 0.5,
          },
          {
            id: "crit-impl",
            title: "Implementation",
            description: "Updated architecture and completeness",
            maxPoints: 10,
            weight: 0.5,
          },
        ],
      });

    expect(updateResponse.status).toBe(409);
    expect(mocks.rubricUpdate).not.toHaveBeenCalled();
    expect(mocks.rubricDeleteMany).not.toHaveBeenCalled();
    expect(store.getEvaluations()[0]).toMatchObject({
      scores: { "crit-impl": 9, "crit-test": 8 },
      feedback: "Solid engineering",
    });

    const csvResponse = await request(app)
      .get("/courses/course-1/export/csv")
      .set("x-role", "FACULTY");

    expect(csvResponse.status).toBe(200);
    expect(csvResponse.text).toContain(
      '"Team","Student","Implementation","Testing","Total score","Feedback"',
    );
    expect(csvResponse.text).toContain(
      '"Team Alpha","","9","8","86","Solid engineering"',
    );
  });

  it("allows adding criteria to a draft rubric while preserving existing criterion IDs", async () => {
    setupStatefulRubricStore(
      [
        {
          id: "crit-impl",
          courseId: "course-1",
          title: "Implementation",
          description: "Working code",
          maxPoints: 10,
          weight: 1,
          order: 0,
        },
      ],
      [],
    );

    const updateResponse = await request(app)
      .put("/courses/course-1/rubric")
      .set("x-role", "INSTRUCTOR")
      .send({
        criteria: [
          {
            id: "crit-impl",
            title: "Implementation",
            description: "Working code",
            maxPoints: 10,
            weight: 0.7,
          },
          {
            title: "Documentation",
            description: "Clear setup and API docs",
            maxPoints: 10,
            weight: 0.3,
          },
        ],
      });

    expect(updateResponse.status).toBe(200);
    expect(updateResponse.body.criteria).toHaveLength(2);
    expect(updateResponse.body.criteria[0].id).toBe("crit-impl");
    expect(updateResponse.body.criteria[1].id).toMatch(/^criterion-/);

    const csvResponse = await request(app)
      .get("/courses/course-1/export/csv")
      .set("x-role", "INSTRUCTOR");

    expect(csvResponse.status).toBe(200);
    expect(csvResponse.text).toContain(
      '"Team","Student","Implementation","Documentation","Total score","Feedback"',
    );
  });

  it("blocks removing scored or unused criteria after grading starts", async () => {
    const store = setupStatefulRubricStore(
      [
        {
          id: "crit-impl",
          courseId: "course-1",
          title: "Implementation",
          description: "Working code",
          maxPoints: 10,
          weight: 0.7,
          order: 0,
        },
        {
          id: "crit-unused",
          courseId: "course-1",
          title: "Bonus",
          description: "Optional bonus",
          maxPoints: 5,
          weight: 0.3,
          order: 1,
        },
      ],
      [
        {
          id: "eval-1",
          courseId: "course-1",
          teamId: "team-1",
          studentId: null,
          evaluatorId: "instructor-1",
          scores: { "crit-impl": 9 },
          totalScore: 90,
          feedback: "Keep this feedback",
          updatedAt: new Date("2026-12-10T00:00:00Z"),
          student: null,
        },
      ],
    );

    const blockedResponse = await request(app)
      .put("/courses/course-1/rubric")
      .set("x-role", "FACULTY")
      .send({
        criteria: [
          {
            id: "crit-unused",
            title: "Bonus",
            description: "Optional bonus",
            maxPoints: 5,
            weight: 1,
          },
        ],
      });

    expect(blockedResponse.status).toBe(409);
    expect(blockedResponse.body.blockedCriterionIds).toEqual(["crit-impl"]);
    expect(store.getCriteria().map((item) => item.id)).toEqual([
      "crit-impl",
      "crit-unused",
    ]);
    expect(store.getEvaluations()[0].scores).toEqual({ "crit-impl": 9 });

    const removeUnusedResponse = await request(app)
      .put("/courses/course-1/rubric")
      .set("x-role", "FACULTY")
      .send({
        criteria: [
          {
            id: "crit-impl",
            title: "Implementation",
            description: "Working code",
            maxPoints: 10,
            weight: 1,
          },
        ],
      });

    expect(removeUnusedResponse.status).toBe(409);
    expect(store.getCriteria().map((item) => item.id)).toEqual(["crit-impl", "crit-unused"]);
    expect(store.getEvaluations()[0]).toMatchObject({
      scores: { "crit-impl": 9 },
      feedback: "Keep this feedback",
    });
  });

  it("rejects invalid rubric updates safely without mutating criteria or evaluations", async () => {
    const store = setupStatefulRubricStore(
      [
        {
          id: "crit-impl",
          courseId: "course-1",
          title: "Implementation",
          description: "Working code",
          maxPoints: 10,
          weight: 1,
          order: 0,
        },
      ],
      [
        {
          id: "eval-1",
          courseId: "course-1",
          teamId: "team-1",
          studentId: null,
          evaluatorId: "instructor-1",
          scores: { "crit-impl": 7 },
          totalScore: 70,
          feedback: "Existing feedback",
          updatedAt: new Date("2026-12-10T00:00:00Z"),
          student: null,
        },
      ],
    );

    const invalidPayloads = [
      { criteria: [] },
      {
        criteria: [
          {
            id: "crit-impl",
            title: "",
            description: "desc",
            maxPoints: 10,
            weight: 1,
          },
        ],
      },
      {
        criteria: [
          {
            id: "crit-impl",
            title: "Valid",
            description: "desc",
            maxPoints: 0,
            weight: 1,
          },
        ],
      },
      {
        criteria: [
          {
            id: "crit-impl",
            title: "A",
            description: "desc",
            maxPoints: 10,
            weight: 0.5,
          },
          {
            id: "crit-impl",
            title: "B",
            description: "desc",
            maxPoints: 10,
            weight: 0.5,
          },
        ],
      },
      {
        criteria: [
          {
            id: "foreign-criterion-id",
            title: "A",
            description: "desc",
            maxPoints: 10,
            weight: 1,
          },
        ],
      },
    ];

    for (const payload of invalidPayloads) {
      const response = await request(app)
        .put("/courses/course-1/rubric")
        .set("x-role", "FACULTY")
        .send(payload);
      expect(response.status).toBe(400);
    }

    expect(store.getCriteria()).toHaveLength(1);
    expect(store.getCriteria()[0].id).toBe("crit-impl");
    expect(store.getEvaluations()[0]).toMatchObject({
      scores: { "crit-impl": 7 },
      feedback: "Existing feedback",
    });
  });
});

describe("GET /teams/:teamId/evaluations", () => {
  it("retrieves saved team-level and student-specific evaluations with criteria and evaluator info", async () => {
    mocks.teamFindUnique.mockResolvedValue({
      id: "team-1",
      courseId: "course-1",
    });
    mocks.rubricEvaluationFindMany.mockResolvedValue([
      {
        id: "eval-team",
        courseId: "course-1",
        teamId: "team-1",
        studentId: null,
        evaluatorId: "instructor-1",
        scores: { "criterion-1": 8.5, "criterion-2": 9 },
        totalScore: 87,
        feedback: "Strong team execution",
        updatedAt: new Date("2026-12-11T10:00:00Z"),
        student: null,
        evaluator: { id: "instructor-1", name: "Prof. Ada" },
      },
      {
        id: "eval-student-1",
        courseId: "course-1",
        teamId: "team-1",
        studentId: "student-1",
        evaluatorId: "instructor-1",
        scores: { "criterion-1": 9.5, "criterion-2": 8 },
        totalScore: 89,
        feedback: "Led backend implementation",
        updatedAt: new Date("2026-12-11T10:05:00Z"),
        student: { id: "student-1", name: "Student One" },
        evaluator: { id: "instructor-1", name: "Prof. Ada" },
      },
    ]);

    const response = await request(app)
      .get("/teams/team-1/evaluations?courseId=course-1")
      .set("x-role", "FACULTY");

    expect(response.status).toBe(200);
    expect(response.body.teamId).toBe("team-1");
    expect(response.body.courseId).toBe("course-1");
    expect(
      response.body.criteria.map((item: { id: string }) => item.id),
    ).toEqual(["criterion-1", "criterion-2"]);
    expect(response.body.evaluations).toHaveLength(2);
    expect(response.body.evaluations[0]).toMatchObject({
      id: "eval-team",
      studentId: null,
      scores: { "criterion-1": 8.5, "criterion-2": 9 },
      totalScore: 87,
      feedback: "Strong team execution",
      evaluator: { id: "instructor-1", name: "Prof. Ada" },
    });
    expect(response.body.evaluations[1]).toMatchObject({
      id: "eval-student-1",
      studentId: "student-1",
      scores: { "criterion-1": 9.5, "criterion-2": 8 },
      totalScore: 89,
      feedback: "Led backend implementation",
      student: { id: "student-1", name: "Student One" },
      evaluator: { id: "instructor-1", name: "Prof. Ada" },
    });
    expect(JSON.stringify(response.body)).not.toMatch(
      /email|githubAccessToken|password/i,
    );
  });

  it("returns empty evaluations when no grades have been saved yet", async () => {
    mocks.teamFindUnique.mockResolvedValue({
      id: "team-1",
      courseId: "course-1",
    });
    mocks.rubricEvaluationFindMany.mockResolvedValue([]);

    const response = await request(app)
      .get("/teams/team-1/evaluations")
      .set("x-role", "INSTRUCTOR");

    expect(response.status).toBe(200);
    expect(response.body.evaluations).toEqual([]);
    expect(response.body.criteria).toHaveLength(2);
  });

  it("denies students from reading team evaluations", async () => {
    const response = await request(app)
      .get("/teams/team-1/evaluations")
      .set("x-role", "STUDENT");

    expect(response.status).toBe(403);
    expect(mocks.rubricEvaluationFindMany).not.toHaveBeenCalled();
  });

  it("rejects courseId mismatches when the team belongs to a different course", async () => {
    mocks.teamFindUnique.mockResolvedValue({
      id: "team-1",
      courseId: "course-1",
    });

    const response = await request(app)
      .get("/teams/team-1/evaluations?courseId=course-other")
      .set("x-role", "FACULTY");

    expect(response.status).toBe(404);
    expect(response.body.error).toMatch(/course/i);
    expect(mocks.rubricEvaluationFindMany).not.toHaveBeenCalled();
  });
});

describe("PUT /teams/:teamId/evaluations concurrency and uniqueness (BUG-12)", () => {
  type StoredEvaluation = {
    id: string;
    courseId: string;
    teamId: string;
    studentId: string | null;
    evaluatorId: string;
    scores: Record<string, number>;
    totalScore: number;
    feedback: string | null;
    updatedAt: Date;
  };

  function setupEvaluationStore() {
    const records: StoredEvaluation[] = [];
    const teamCourseMap = new Map<string, string>([
      ["team-1", "course-1"],
      ["team-2", "course-1"],
    ]);
    let seq = 0;
    const keyOf = (
      courseId: string,
      teamId: string,
      studentId: string | null,
    ) => `${courseId}::${teamId}::${studentId ?? "__TEAM__"}`;

    mocks.teamFindUnique.mockImplementation(
      async ({ where }: { where: { id: string } }) => {
        const courseId = teamCourseMap.get(where.id);
        return courseId ? { id: where.id, courseId } : null;
      },
    );
    mocks.teamMemberFindUnique.mockImplementation(
      async ({
        where,
      }: {
        where: { userId_teamId: { userId: string; teamId: string } };
      }) => {
        const { userId, teamId } = where.userId_teamId;
        if (
          teamId === "team-1" &&
          (userId === "student-1" || userId === "student-2")
        ) {
          return { userId, teamId };
        }
        if (teamId === "team-2" && userId === "student-3") {
          return { userId, teamId };
        }
        return null;
      },
    );

    const makeUniqueError = () => {
      const error = new Error(
        "Unique constraint failed on the fields: (courseId, teamId, studentId)",
      ) as Error & {
        code: string;
      };
      error.code = "P2002";
      return error;
    };

    mocks.transactionRunner.mockImplementation(
      async (callback: (tx: unknown) => Promise<unknown>) => {
        const tx = {
          $queryRaw: vi.fn(),
          rubricCriterion: { findMany: mocks.rubricFindMany },
          rubricEvaluation: {
            findFirst: async ({
              where,
            }: {
              where: {
                courseId: string;
                teamId: string;
                studentId: string | null;
              };
            }) => {
              await Promise.resolve();
              return (
                records.find(
                  (item) =>
                    item.courseId === where.courseId &&
                    item.teamId === where.teamId &&
                    item.studentId === where.studentId,
                ) ?? null
              );
            },
            create: async ({
              data,
            }: {
              data: Omit<StoredEvaluation, "id" | "updatedAt">;
            }) => {
              await Promise.resolve();
              const duplicate = records.find(
                (item) =>
                  keyOf(item.courseId, item.teamId, item.studentId) ===
                  keyOf(data.courseId, data.teamId, data.studentId),
              );
              if (duplicate) {
                throw makeUniqueError();
              }
              const created: StoredEvaluation = {
                id: `eval-${++seq}`,
                ...data,
                updatedAt: new Date(Date.now() + seq),
              };
              records.push(created);
              return created;
            },
            update: async ({
              where,
              data,
            }: {
              where: { id: string };
              data: Partial<
                Omit<
                  StoredEvaluation,
                  "id" | "courseId" | "teamId" | "studentId"
                >
              >;
            }) => {
              const index = records.findIndex((item) => item.id === where.id);
              if (index === -1) {
                throw new Error("Record not found");
              }
              records[index] = {
                ...records[index],
                ...data,
                updatedAt: new Date(Date.now() + ++seq),
              };
              return records[index];
            },
            upsert: async ({
              where,
              update,
              create,
            }: {
              where: {
                courseId_teamId_studentId: {
                  courseId: string;
                  teamId: string;
                  studentId: string;
                };
              };
              update: Partial<
                Omit<
                  StoredEvaluation,
                  "id" | "courseId" | "teamId" | "studentId"
                >
              >;
              create: Omit<StoredEvaluation, "id" | "updatedAt">;
            }) => {
              await Promise.resolve();
              const key = where.courseId_teamId_studentId;
              const existingIndex = records.findIndex(
                (item) =>
                  keyOf(item.courseId, item.teamId, item.studentId) ===
                  keyOf(key.courseId, key.teamId, key.studentId),
              );
              if (existingIndex !== -1) {
                records[existingIndex] = {
                  ...records[existingIndex],
                  ...update,
                  updatedAt: new Date(Date.now() + ++seq),
                };
                return records[existingIndex];
              }
              const created: StoredEvaluation = {
                id: `eval-${++seq}`,
                ...create,
                updatedAt: new Date(Date.now() + seq),
              };
              records.push(created);
              return created;
            },
          },
        };

        return callback(tx);
      },
    );

    mocks.rubricEvaluationFindMany.mockImplementation(
      async ({
        where,
      }: {
        where: { teamId: string; courseId: string; studentId?: string | null };
      }) =>
        records
          .filter(
            (item) =>
              item.teamId === where.teamId &&
              item.courseId === where.courseId &&
              (where.studentId === undefined
                ? true
                : item.studentId === where.studentId),
          )
          .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
          .map((item) => ({
            ...item,
            student: item.studentId
              ? { id: item.studentId, name: item.studentId }
              : null,
            evaluator: { id: item.evaluatorId, name: "Prof. Ada" },
          })),
    );

    return { records };
  }

  it("prevents duplicate team-level records when two PUT requests run concurrently", async () => {
    const store = setupEvaluationStore();

    const [first, second] = await Promise.all([
      request(app)
        .put("/teams/team-1/evaluations")
        .set("x-role", "FACULTY")
        .send({
          studentId: null,
          scores: { "criterion-1": 8, "criterion-2": 7 },
          feedback: "First concurrent save",
        }),
      request(app)
        .put("/teams/team-1/evaluations")
        .set("x-role", "FACULTY")
        .send({
          studentId: null,
          scores: { "criterion-1": 9, "criterion-2": 9 },
          feedback: "Second concurrent save",
        }),
    ]);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(store.records).toHaveLength(1);
    expect(store.records[0].studentId).toBeNull();
    expect(store.records[0].id).toBe(first.body.id);
    expect(second.body.id).toBe(first.body.id);
    expect(
      vi.mocked(prisma.$transaction).mock.calls.length,
    ).toBeGreaterThanOrEqual(2);
  });

  it("prevents duplicate student-level records when two PUT requests run concurrently (including P2002 retry)", async () => {
    const store = setupEvaluationStore();
    let transactionCalls = 0;
    const baseImpl = mocks.transactionRunner.getMockImplementation()!;
    mocks.transactionRunner.mockImplementation(
      async (callback: (tx: unknown) => Promise<unknown>) => {
        transactionCalls += 1;
        if (transactionCalls === 2) {
          return baseImpl(async (tx: unknown) => {
            const typedTx = tx as {
              rubricEvaluation: {
                upsert: (...args: unknown[]) => Promise<unknown>;
              };
            };
            typedTx.rubricEvaluation.upsert = async () => {
              const error = new Error("Unique constraint failed") as Error & {
                code: string;
              };
              error.code = "P2002";
              throw error;
            };
            return callback(typedTx);
          });
        }
        return baseImpl(callback);
      },
    );

    const [first, second] = await Promise.all([
      request(app)
        .put("/teams/team-1/evaluations")
        .set("x-role", "FACULTY")
        .send({
          studentId: "student-1",
          scores: { "criterion-1": 7, "criterion-2": 8 },
          feedback: "Initial student score",
        }),
      request(app)
        .put("/teams/team-1/evaluations")
        .set("x-role", "FACULTY")
        .send({
          studentId: "student-1",
          scores: { "criterion-1": 9, "criterion-2": 10 },
          feedback: "Final student score",
        }),
    ]);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(store.records).toHaveLength(1);
    expect(store.records[0]).toMatchObject({
      studentId: "student-1",
      scores: { "criterion-1": 9, "criterion-2": 10 },
      feedback: "Final student score",
    });
  });

  it("updates existing evaluation cleanly on repeated saves without creating duplicates", async () => {
    const store = setupEvaluationStore();

    const createRes = await request(app)
      .put("/teams/team-1/evaluations")
      .set("x-role", "FACULTY")
      .send({
        studentId: "student-1",
        scores: { "criterion-1": 6, "criterion-2": 5 },
        feedback: "Draft feedback",
      });
    const updateRes = await request(app)
      .put("/teams/team-1/evaluations")
      .set("x-role", "FACULTY")
      .send({
        studentId: "student-1",
        scores: { "criterion-1": 9, "criterion-2": 9 },
        feedback: "Updated feedback",
      });

    expect(createRes.status).toBe(200);
    expect(updateRes.status).toBe(200);
    expect(updateRes.body.id).toBe(createRes.body.id);
    expect(store.records).toHaveLength(1);

    const loaded = await request(app)
      .get("/teams/team-1/evaluations")
      .set("x-role", "FACULTY");
    expect(loaded.status).toBe(200);
    expect(loaded.body.evaluations).toHaveLength(1);
    expect(loaded.body.evaluations[0]).toMatchObject({
      id: createRes.body.id,
      studentId: "student-1",
      scores: { "criterion-1": 9, "criterion-2": 9 },
      feedback: "Updated feedback",
    });
  });

  it("keeps different students and different teams independent", async () => {
    const store = setupEvaluationStore();

    await request(app)
      .put("/teams/team-1/evaluations")
      .set("x-role", "FACULTY")
      .send({
        studentId: null,
        scores: { "criterion-1": 8, "criterion-2": 8 },
        feedback: "Team 1 overall",
      });
    await request(app)
      .put("/teams/team-1/evaluations")
      .set("x-role", "FACULTY")
      .send({
        studentId: "student-1",
        scores: { "criterion-1": 9, "criterion-2": 7 },
        feedback: "Student 1",
      });
    await request(app)
      .put("/teams/team-1/evaluations")
      .set("x-role", "FACULTY")
      .send({
        studentId: "student-2",
        scores: { "criterion-1": 6, "criterion-2": 10 },
        feedback: "Student 2",
      });
    await request(app)
      .put("/teams/team-2/evaluations")
      .set("x-role", "FACULTY")
      .send({
        studentId: "student-3",
        scores: { "criterion-1": 10, "criterion-2": 9 },
        feedback: "Team 2 Student 3",
      });

    expect(store.records).toHaveLength(4);
    expect(
      store.records.filter((item) => item.teamId === "team-1"),
    ).toHaveLength(3);
    expect(
      store.records.filter((item) => item.teamId === "team-2"),
    ).toHaveLength(1);
  });

  it("rejects unauthorized student attempts to save evaluations", async () => {
    setupEvaluationStore();
    const response = await request(app)
      .put("/teams/team-1/evaluations")
      .set("x-role", "STUDENT")
      .send({
        studentId: null,
        scores: { "criterion-1": 10 },
        feedback: "Hacked score",
      });

    expect(response.status).toBe(403);
    expect(mocks.transactionRunner).not.toHaveBeenCalled();
  });
});
