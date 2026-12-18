import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthUser } from "./auth";
import {
  canAccessGlobalCourse,
  canAccessPrivateTeam,
  requireGlobalCourseScope,
} from "./scope-auth";

const mocks = vi.hoisted(() => ({
  courseFindUnique: vi.fn(),
}));

vi.mock("./db", () => ({
  prisma: {
    course: { findUnique: mocks.courseFindUnique },
  },
}));

const student = { id: "student-1", role: "STUDENT" } satisfies AuthUser;
const faculty = { id: "faculty-1", role: "FACULTY" } satisfies AuthUser;
const admin = { id: "admin-1", role: "ADMIN" } satisfies AuthUser;

beforeEach(() => {
  vi.clearAllMocks();
});

describe("scope authorization", () => {
  it("allows enrolled users, course faculty, and admins in global course scope", () => {
    const course = {
      ownerId: "faculty-1",
      memberships: [{ userId: "student-1" }],
    };
    expect(canAccessGlobalCourse(student, course)).toBe(true);
    expect(canAccessGlobalCourse(faculty, { ...course, memberships: [] })).toBe(
      true,
    );
    expect(canAccessGlobalCourse(admin, { ...course, memberships: [] })).toBe(
      true,
    );
    expect(
      canAccessGlobalCourse(
        { id: "other-student", role: "STUDENT" },
        { ...course, memberships: [] },
      ),
    ).toBe(false);
    expect(
      canAccessGlobalCourse(
        { id: "unrelated-faculty", role: "FACULTY" },
        { ...course, memberships: [] },
      ),
    ).toBe(false);
    expect(
      canAccessGlobalCourse(
        { id: "instructor-1", role: "INSTRUCTOR" },
        { ownerId: "instructor-1", memberships: [] },
      ),
    ).toBe(true);
  });

  it("denies enrolled students who are not on a private team", () => {
    const team = {
      course: { ownerId: "faculty-1", memberships: [{ userId: "student-1" }] },
      members: [],
    };
    expect(canAccessPrivateTeam(student, team)).toBe(false);
    expect(canAccessPrivateTeam(faculty, team)).toBe(true);
    expect(canAccessPrivateTeam(admin, team)).toBe(true);
    expect(
      canAccessPrivateTeam(
        { id: "instructor-1", role: "INSTRUCTOR" },
        { ...team, course: { ownerId: "instructor-1", memberships: [] } },
      ),
    ).toBe(true);
    expect(
      canAccessPrivateTeam(student, {
        ...team,
        members: [{ userId: student.id }],
      }),
    ).toBe(true);
  });

  it("rejects an unrelated evaluator before downstream rate limiting", async () => {
    mocks.courseFindUnique.mockResolvedValue({
      ownerId: "another-faculty",
      memberships: [],
    });
    let reachedRateLimiter = false;
    const app = express();
    app.post(
      "/courses/:courseId/global/similarity/run",
      (req, res, next) => {
        res.locals.user = {
          id: req.header("x-user-id") ?? "unrelated-faculty",
          role: req.header("x-role") ?? "FACULTY",
        };
        next();
      },
      requireGlobalCourseScope,
      (_req, _res, next) => {
        reachedRateLimiter = true;
        next();
      },
      (_req, res) => res.status(200).json({ reports: [] }),
    );

    const response = await request(app)
      .post("/courses/course-1/global/similarity/run")
      .set("x-role", "FACULTY")
      .set("x-user-id", "unrelated-faculty");

    expect(response.status).toBe(403);
    expect(reachedRateLimiter).toBe(false);
  });
});
