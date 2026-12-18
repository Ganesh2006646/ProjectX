import cookieParser from "cookie-parser";
import express from "express";
import jwt from "jsonwebtoken";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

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
    userFindUnique: vi.fn(),
    teamFindUnique: vi.fn(),
    rubricFindMany: vi.fn(),
    rubricEvaluationFindMany: vi.fn(),
  };
});

vi.mock("./db", () => ({
  prisma: {
    user: { findUnique: mocks.userFindUnique },
    team: { findUnique: mocks.teamFindUnique },
    rubricCriterion: { findMany: mocks.rubricFindMany, createMany: vi.fn() },
    rubricEvaluation: { findMany: mocks.rubricEvaluationFindMany },
  },
}));

vi.mock("./analyzer-client", () => ({ analyzerPost: vi.fn() }));

import { teamEvaluationRouter } from "./evaluations";

const app = express();
app.use(cookieParser());
app.use(express.json());
app.use("/teams", teamEvaluationRouter);

function sessionCookie(userId: string) {
  const token = jwt.sign({}, process.env.JWT_SECRET as string, {
    subject: userId,
    expiresIn: "1h",
  });
  return `session=${token}`;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.rubricFindMany.mockResolvedValue([
    {
      id: "criterion-1",
      courseId: "course-1",
      title: "Implementation",
      description: "Working code",
      maxPoints: 10,
      weight: 1,
      order: 0,
    },
  ]);
  mocks.rubricEvaluationFindMany.mockResolvedValue([]);
});

describe("GET /teams/:teamId/evaluations authorization guards", () => {
  it("rejects unauthenticated requests with 401", async () => {
    const response = await request(app).get("/teams/team-1/evaluations");
    expect(response.status).toBe(401);
  });

  it("prevents faculty from another course from accessing another course team's evaluations", async () => {
    mocks.userFindUnique.mockResolvedValue({
      tokenVersion: 0,
      id: "other-faculty",
      role: "FACULTY",
    });
    mocks.teamFindUnique.mockResolvedValue({
      id: "team-1",
      course: { ownerId: "owner-faculty", memberships: [] },
      members: [],
    });

    const response = await request(app)
      .get("/teams/team-1/evaluations")
      .set("Cookie", sessionCookie("other-faculty"));

    expect(response.status).toBe(403);
    expect(mocks.rubricEvaluationFindMany).not.toHaveBeenCalled();
  });

  it("prevents faculty from another course from saving evaluations on a foreign team", async () => {
    mocks.userFindUnique.mockResolvedValue({
      tokenVersion: 0,
      id: "other-faculty",
      role: "FACULTY",
    });
    mocks.teamFindUnique.mockResolvedValue({
      id: "team-1",
      course: { ownerId: "owner-faculty", memberships: [] },
      members: [],
    });

    const response = await request(app)
      .put("/teams/team-1/evaluations")
      .set("Cookie", sessionCookie("other-faculty"))
      .send({
        studentId: null,
        scores: { "criterion-1": 9 },
        feedback: "Unauthorized",
      });

    expect(response.status).toBe(403);
  });

  it("allows the owning faculty member to retrieve saved evaluations", async () => {
    mocks.userFindUnique.mockResolvedValue({
      tokenVersion: 0,
      id: "owner-faculty",
      role: "FACULTY",
    });
    mocks.teamFindUnique
      .mockResolvedValueOnce({
        id: "team-1",
        course: { ownerId: "owner-faculty", memberships: [] },
        members: [],
      })
      .mockResolvedValueOnce({ id: "team-1", courseId: "course-1" });

    const response = await request(app)
      .get("/teams/team-1/evaluations?courseId=course-1")
      .set("Cookie", sessionCookie("owner-faculty"));

    expect(response.status).toBe(200);
    expect(response.body.teamId).toBe("team-1");
    expect(response.body.evaluations).toEqual([]);
  });
});
