import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  courseFindMany: vi.fn(),
  courseFindUnique: vi.fn(),
  courseMembershipUpsert: vi.fn(),
  queryRaw: vi.fn(),
  contributionFindMany: vi.fn(),
  teamFindUnique: vi.fn(),
  teamFindFirst: vi.fn(),
  teamMemberFindMany: vi.fn(),
  teamCreate: vi.fn(),
  similarityRun: vi.fn(),
  redisEval: vi.fn(),
  redisStatus: "ready" as string,
  transaction: vi.fn(),
}));

vi.mock("./db", () => ({
  prisma: {
    course: {
      findMany: mocks.courseFindMany,
      findUnique: mocks.courseFindUnique,
    },
    courseMembership: { upsert: mocks.courseMembershipUpsert },
    contributionEvent: { findMany: mocks.contributionFindMany },
    team: { findUnique: mocks.teamFindUnique },
    teamMember: { findMany: mocks.teamMemberFindMany },
    $transaction: mocks.transaction,
  },
}));
vi.mock("./redis-client", () => ({
  redisConnection: {
    get status() {
      return mocks.redisStatus;
    },
    eval: mocks.redisEval,
  },
}));

vi.mock("./auth", () => ({
  requireAuth: (
    req: express.Request,
    res: express.Response,
    next: express.NextFunction,
  ) => {
    res.locals.user = {
      id: "user-1",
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

vi.mock("./scope-auth", () => ({
  requireGlobalCourseScope: (
    _req: express.Request,
    _res: express.Response,
    next: express.NextFunction,
  ) => next(),
}));
vi.mock("./similarity-queue", () => ({ enqueueSimilarityRun: mocks.similarityRun, getSimilarityRun: vi.fn() }));

import { coursesRouter } from "./courses";

const app = express();
app.use(express.json());
app.use("/courses", coursesRouter);

function courseRecord(ownerId: string, id: string) {
  return {
    id,
    name: `Course ${id}`,
    joinCode: `JOIN-${id}`,
    ownerId,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    _count: { memberships: 3 },
    teams: [
      {
        id: `team-${id}`,
        name: "Team One",
        githubRepoUrl: "https://github.com/example/project",
        _count: { members: 2, tasks: 4, contributionEvents: 6 },
      },
    ],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.courseFindMany.mockResolvedValue([courseRecord("owner-1", "course-1")]);
  mocks.contributionFindMany.mockResolvedValue([]);
  mocks.courseFindUnique.mockResolvedValue({
    ownerId: "owner-1",
    joinCode: "JOIN-course-1",
    memberships: [
      {
        userId: "user-1",
        user: { id: "user-1", name: "Student One", role: "STUDENT" },
      },
      {
        userId: "student-2",
        user: { id: "student-2", name: "Student Two", role: "STUDENT" },
      },
      {
        userId: "faculty-2",
        user: { id: "faculty-2", name: "Faculty Two", role: "FACULTY" },
      },
    ],
  });
  mocks.teamFindUnique.mockResolvedValue(null);
  mocks.teamFindFirst.mockResolvedValue(null);
  mocks.teamMemberFindMany.mockResolvedValue([]);
  mocks.redisStatus = "ready";
  mocks.redisEval.mockResolvedValue([1, 15 * 60 * 1000]);
  mocks.courseMembershipUpsert.mockResolvedValue({});
  mocks.transaction.mockImplementation(
    async (callback: (transaction: unknown) => Promise<unknown>) =>
      callback({
        $queryRaw: mocks.queryRaw,
        courseMembership: { upsert: mocks.courseMembershipUpsert },
        team: { findFirst: mocks.teamFindFirst, create: mocks.teamCreate },
      }),
  );
  mocks.teamCreate.mockResolvedValue({
    id: "team-new",
    name: "Project Atlas",
    description: "Build the course project",
    courseId: "course-1",
    members: [
      { user: { id: "user-1", name: "Student One" } },
      { user: { id: "student-2", name: "Student Two" } },
    ],
  });
});

describe("course dashboard API", () => {
  it("limits students to enrolled courses and omits the private join code", async () => {
    const response = await request(app)
      .get("/courses")
      .set("x-role", "STUDENT");

    expect(response.status).toBe(200);
    expect(mocks.courseFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { memberships: { some: { userId: "user-1" } } },
        select: expect.objectContaining({
          teams: expect.objectContaining({
            where: { members: { some: { userId: "user-1" } } },
          }),
        }),
      }),
    );
    expect(mocks.contributionFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          team: {
            courseId: { in: ["course-1"] },
            members: { some: { userId: "user-1" } },
          },
        },
      }),
    );
    expect(response.body.courses[0]).toMatchObject({
      id: "course-1",
      memberCount: 3,
      joinCode: null,
      teams: [{ id: "team-course-1", taskCount: 4, contributionCount: 6 }],
    });
  });

  it("returns owned courses and join codes to instructors", async () => {
    mocks.courseFindMany.mockResolvedValue([
      courseRecord("user-1", "owned"),
      courseRecord("another-owner", "joined"),
    ]);

    const response = await request(app)
      .get("/courses")
      .set("x-role", "INSTRUCTOR");

    expect(response.status).toBe(200);
    expect(mocks.courseFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [
            { ownerId: "user-1" },
            { memberships: { some: { userId: "user-1" } } },
          ],
        },
      }),
    );
    expect(
      response.body.courses.map(
        (course: { joinCode: string | null }) => course.joinCode,
      ),
    ).toEqual(["JOIN-owned", null]);
  });

  it("returns only enrolled students for team creation", async () => {
    mocks.courseFindUnique.mockResolvedValue({
      ownerId: "owner-1",
      joinCode: "JOIN-course-1",
      memberships: [
        {
          user: {
            id: "user-1",
            name: "Student One",
            role: "STUDENT",
            githubId: "101",
            githubUsername: "student-one",
            avatarUrl: null,
          },
        },
        {
          user: {
            id: "student-2",
            name: "Student Two",
            role: "STUDENT",
            githubId: "invalid-id",
            githubUsername: null,
            avatarUrl: null,
          },
        },
        {
          user: {
            id: "faculty-2",
            name: "Faculty Two",
            role: "FACULTY",
            githubId: "103",
            githubUsername: "faculty",
            avatarUrl: null,
          },
        },
      ],
    });

    const response = await request(app)
      .get("/courses/course-1/members")
      .set("x-role", "STUDENT");

    expect(response.status).toBe(200);
    expect(response.body.students).toEqual([
      {
        id: "user-1",
        name: "Student One",
        role: "STUDENT",
        githubUsername: "student-one",
        avatarUrl: "https://avatars.githubusercontent.com/u/101?v=4",
      },
      {
        id: "student-2",
        name: "Student Two",
        role: "STUDENT",
        githubUsername: null,
        avatarUrl: null,
      },
    ]);
    expect(response.body.students[0]).not.toHaveProperty("email");
    expect(response.body.enrolledStudentCount).toBe(2);
    expect(response.body.canCreateTeams).toBe(true);
  });

  it("joins the course by normalized code and idempotently upserts the authenticated user's enrollment", async () => {
    mocks.queryRaw.mockResolvedValue([{
      id: "course-1",
      name: "Course One",
    }]);

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await request(app)
        .post("/courses/join")
        .send({ joinCode: " join-course-1 " });

      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        courseId: "course-1",
        name: "Course One",
      });
    }

    expect(mocks.courseMembershipUpsert).toHaveBeenCalledTimes(2);
    expect(mocks.courseMembershipUpsert).toHaveBeenCalledWith({
      where: { userId_courseId: { userId: "user-1", courseId: "course-1" } },
      create: { userId: "user-1", courseId: "course-1" },
      update: {},
    });
  });

  it("omits faculty and current team members from the team-specific eligible-student list", async () => {
    mocks.courseFindUnique.mockResolvedValue({
      ownerId: "owner-1",
      joinCode: "JOIN-course-1",
      memberships: [
        {
          user: {
            id: "user-1",
            name: "Student One",
            role: "STUDENT",
            githubId: "101",
            githubUsername: "one",
            avatarUrl: null,
          },
        },
        {
          user: {
            id: "student-2",
            name: "Student Two",
            role: "STUDENT",
            githubId: "102",
            githubUsername: "two",
            avatarUrl: null,
          },
        },
        {
          user: {
            id: "student-3",
            name: "Student Three",
            role: "STUDENT",
            githubId: "103",
            githubUsername: "three",
            avatarUrl: null,
          },
        },
        {
          user: {
            id: "faculty-2",
            name: "Faculty Two",
            role: "FACULTY",
            githubId: "104",
            githubUsername: "faculty",
            avatarUrl: null,
          },
        },
      ],
    });
    mocks.teamFindUnique.mockResolvedValue({
      courseId: "course-1",
      members: [{ userId: "user-1" }],
    });
    mocks.teamMemberFindMany.mockResolvedValue([
      { userId: "user-1" },
      { userId: "student-2" },
    ]);

    const response = await request(app).get(
      "/courses/course-1/members?teamId=team-1",
    );

    expect(response.status).toBe(200);
    expect(response.body.students).toMatchObject([
      { id: "student-3", name: "Student Three", githubUsername: "three" },
    ]);
    expect(response.body.enrolledStudentCount).toBe(3);
    expect(mocks.teamMemberFindMany).toHaveBeenCalledWith({
      where: { team: { courseId: "course-1" } },
      select: { userId: true },
    });
  });

  it("allows an enrolled student to create a team and persists memberships", async () => {
    const response = await request(app)
      .post("/courses/course-1/teams")
      .set("x-role", "STUDENT")
      .send({
        name: "Project Atlas",
        description: "Build the course project",
        memberIds: ["student-2"],
      });

    expect(response.status).toBe(201);
    expect(response.body.team).toMatchObject({
      id: "team-new",
      name: "Project Atlas",
      courseId: "course-1",
    });
    expect(mocks.teamCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          courseId: "course-1",
          name: "Project Atlas",
          description: "Build the course project",
          members: {
            create: [
              {
                course: { connect: { id: "course-1" } },
                user: { connect: { id: "user-1" } },
              },
              {
                course: { connect: { id: "course-1" } },
                user: { connect: { id: "student-2" } },
              },
            ],
          },
        }),
      }),
    );
  });

  it("rejects team members who are not students enrolled in the course", async () => {
    const response = await request(app)
      .post("/courses/course-1/teams")
      .set("x-role", "INSTRUCTOR")
      .send({
        name: "Invalid Team",
        memberIds: ["outsider-1"],
      });

    expect(response.status).toBe(400);
  });

  it("rejects creating a team that assigns a student to multiple teams", async () => {
    mocks.teamMemberFindMany.mockResolvedValue([{ userId: "student-2" }]);

    const response = await request(app)
      .post("/courses/course-1/teams")
      .set("x-role", "INSTRUCTOR")
      .send({
        name: "Duplicate Team",
        memberIds: ["student-2"],
      });

    expect(response.status).toBe(409);
    expect(response.body.code).toBe("STUDENT_ALREADY_IN_TEAM");
    expect(mocks.teamCreate).not.toHaveBeenCalled();
  });

  it("preserves existing teams instead of replacing them during team formation", async () => {
    mocks.courseFindUnique.mockResolvedValue({
      ownerId: "user-1",
      memberships: [{ userId: "student-1", user: { role: "STUDENT" } }],
    });
    mocks.teamFindFirst.mockResolvedValue({ id: "team-existing" });

    const response = await request(app)
      .post("/courses/course-1/teams/form")
      .set("x-role", "FACULTY")
      .send({ teamSize: 2 });

    expect(response.status).toBe(409);
    expect(response.body.error).toMatch(/existing teams were preserved/);
    expect(mocks.teamCreate).not.toHaveBeenCalled();
  });

  it("forms teams from student memberships only", async () => {
    mocks.courseFindUnique.mockResolvedValue({
      ownerId: "user-1",
      memberships: [
        { userId: "student-1", user: { role: "STUDENT" } },
        { userId: "faculty-1", user: { role: "FACULTY" } },
        { userId: "student-2", user: { role: "STUDENT" } },
      ],
    });

    const response = await request(app)
      .post("/courses/course-1/teams/form")
      .set("x-role", "FACULTY")
      .send({ teamSize: 2 });

    expect(response.status).toBe(200);
    const createdMembers = mocks.teamCreate.mock.calls.flatMap(([args]) =>
      args.data.members.create.map(
        (membership: { user: { connect: { id: string } } }) =>
          membership.user.connect.id,
      ),
    );
    expect(createdMembers.sort()).toEqual(["student-1", "student-2"]);
  });

  it("returns a conflict when concurrent team formation hits the unique constraint and preserves formed teams", async () => {
    const { Prisma } = await import("@prisma/client");
    const duplicateTeamError = new Prisma.PrismaClientKnownRequestError(
      "Unique constraint failed",
      { code: "P2002", clientVersion: "test" },
    );
    mocks.courseFindUnique.mockResolvedValue({
      ownerId: "user-1",
      memberships: [
        { userId: "student-1", user: { role: "STUDENT" } },
        { userId: "student-2", user: { role: "STUDENT" } },
      ],
    });

    const persistedTeams: Array<{
      courseId: string;
      name: string;
      members: string[];
    }> = [];
    const claimedTeamKeys = new Set<string>();
    const teamDelete = vi.fn();
    const teamDeleteMany = vi.fn();
    const teamUpdate = vi.fn();
    let findFirstArrivals = 0;
    let releaseFindFirstBarrier!: () => void;
    const bothPassedFindFirst = new Promise<void>((resolve) => {
      releaseFindFirstBarrier = resolve;
    });

    mocks.transaction.mockImplementation(
      async (callback: (transaction: unknown) => Promise<unknown>) => {
        const stagedTeams: Array<{
          key: string;
          courseId: string;
          name: string;
          members: string[];
        }> = [];
        try {
          const result = await callback({
            team: {
              findFirst: async ({ where }: { where: { courseId: string } }) => {
                const existing =
                  persistedTeams.find(
                    (team) => team.courseId === where.courseId,
                  ) ?? null;
                findFirstArrivals += 1;
                if (findFirstArrivals === 2) {
                  releaseFindFirstBarrier();
                }
                if (findFirstArrivals <= 2) {
                  await bothPassedFindFirst;
                }
                return existing ? { id: "team-existing" } : null;
              },
              create: async ({
                data,
              }: {
                data: {
                  courseId: string;
                  name: string;
                  members: {
                    create: Array<{ user: { connect: { id: string } } }>;
                  };
                };
              }) => {
                const key = `${data.courseId}:${data.name}`;
                if (claimedTeamKeys.has(key)) {
                  throw duplicateTeamError;
                }
                claimedTeamKeys.add(key);
                const created = {
                  key,
                  courseId: data.courseId,
                  name: data.name,
                  members: data.members.create.map(
                    (membership) => membership.user.connect.id,
                  ),
                };
                stagedTeams.push(created);
                return created;
              },
              delete: teamDelete,
              deleteMany: teamDeleteMany,
              update: teamUpdate,
            },
          });
          if (result) {
            persistedTeams.push(
              ...stagedTeams.map(({ courseId, name, members }) => ({
                courseId,
                name,
                members,
              })),
            );
          }
          return result;
        } catch (error) {
          for (const team of stagedTeams) {
            claimedTeamKeys.delete(team.key);
          }
          throw error;
        }
      },
    );

    const responses = await Promise.all([
      request(app)
        .post("/courses/course-1/teams/form")
        .set("x-role", "FACULTY")
        .send({ teamSize: 2 }),
      request(app)
        .post("/courses/course-1/teams/form")
        .set("x-role", "FACULTY")
        .send({ teamSize: 2 }),
    ]);

    const succeeded = responses.filter((response) => response.status === 200);
    const conflicted = responses.filter((response) => response.status === 409);

    expect(succeeded).toHaveLength(1);
    expect(conflicted).toHaveLength(1);
    expect(succeeded[0].body.teams).toHaveLength(1);
    expect(succeeded[0].body.teams[0].members.slice().sort()).toEqual([
      "student-1",
      "student-2",
    ]);
    expect(conflicted[0].body.error).toMatch(/existing teams were preserved/);
    expect(persistedTeams).toHaveLength(1);
    expect(teamDelete).not.toHaveBeenCalled();
    expect(teamDeleteMany).not.toHaveBeenCalled();
    expect(teamUpdate).not.toHaveBeenCalled();

    const followUp = await request(app)
      .post("/courses/course-1/teams/form")
      .set("x-role", "FACULTY")
      .send({ teamSize: 2 });

    expect(followUp.status).toBe(409);
    expect(followUp.body.error).toMatch(/existing teams were preserved/);
    expect(persistedTeams).toHaveLength(1);
  });

  it("seeds every automatically formed team with the same default Kanban columns as manual team creation", async () => {
    const manualResponse = await request(app)
      .post("/courses/course-1/teams")
      .set("x-role", "INSTRUCTOR")
      .send({ name: "Manual Team", memberIds: ["student-2"] });

    expect(manualResponse.status).toBe(201);
    const manualColumns =
      mocks.teamCreate.mock.calls[0][0].data.boardColumns.create;
    expect(manualColumns).toEqual([
      { title: "To do", position: 0 },
      { title: "In progress", position: 1 },
      { title: "Done", position: 2 },
    ]);

    mocks.teamCreate.mockClear();
    mocks.courseFindUnique.mockResolvedValue({
      ownerId: "user-1",
      memberships: [
        { userId: "student-1", user: { role: "STUDENT" } },
        { userId: "student-2", user: { role: "STUDENT" } },
        { userId: "student-3", user: { role: "STUDENT" } },
      ],
    });

    const formResponse = await request(app)
      .post("/courses/course-1/teams/form")
      .set("x-role", "FACULTY")
      .send({ teamSize: 2 });

    expect(formResponse.status).toBe(200);
    expect(mocks.teamCreate).toHaveBeenCalledTimes(2);
    for (const [callArgs] of mocks.teamCreate.mock.calls) {
      expect(callArgs.data.boardColumns.create).toEqual(manualColumns);
      const positions = callArgs.data.boardColumns.create.map(
        (column: { position: number }) => column.position,
      );
      expect(new Set(positions).size).toBe(3);
    }
  });

  it("rolls back teams and columns transactionally on failure and keeps existing teams and columns untouched on conflict", async () => {
    mocks.courseFindUnique.mockResolvedValue({
      ownerId: "user-1",
      memberships: [
        { userId: "student-1", user: { role: "STUDENT" } },
        { userId: "student-2", user: { role: "STUDENT" } },
        { userId: "student-3", user: { role: "STUDENT" } },
      ],
    });

    const persistedTeams: Array<{
      name: string;
      columns: Array<{ title: string; position: number }>;
    }> = [];
    let attempt = 0;
    mocks.transaction.mockImplementation(
      async (callback: (transaction: unknown) => Promise<unknown>) => {
        const stagedTeams: Array<{
          name: string;
          columns: Array<{ title: string; position: number }>;
        }> = [];
        attempt += 1;
        const result = await callback({
          team: {
            findFirst: async () =>
              persistedTeams.length > 0 ? { id: "team-existing" } : null,
            create: async ({
              data,
            }: {
              data: {
                name: string;
                boardColumns: {
                  create: Array<{ title: string; position: number }>;
                };
              };
            }) => {
              if (attempt === 1 && stagedTeams.length === 1) {
                throw new Error("Simulated mid-transaction failure");
              }
              const created = {
                name: data.name,
                columns: data.boardColumns.create,
              };
              stagedTeams.push(created);
              return created;
            },
          },
        });
        if (result) {
          persistedTeams.push(...stagedTeams);
        }
        return result;
      },
    );

    const failed = await request(app)
      .post("/courses/course-1/teams/form")
      .set("x-role", "FACULTY")
      .send({ teamSize: 2 });

    expect(failed.status).toBe(500);
    expect(persistedTeams).toHaveLength(0);

    const succeeded = await request(app)
      .post("/courses/course-1/teams/form")
      .set("x-role", "FACULTY")
      .send({ teamSize: 2 });

    expect(succeeded.status).toBe(200);
    expect(persistedTeams).toHaveLength(2);
    expect(persistedTeams.every((team) => team.columns.length === 3)).toBe(
      true,
    );

    const duplicate = await request(app)
      .post("/courses/course-1/teams/form")
      .set("x-role", "FACULTY")
      .send({ teamSize: 2 });

    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error).toMatch(/existing teams were preserved/);
    expect(persistedTeams).toHaveLength(2);
    expect(persistedTeams.flatMap((team) => team.columns)).toHaveLength(6);
  });

  it("denies students from starting similarity analysis", async () => {
    const response = await request(app)
      .post("/courses/similarity-auth-course/global/similarity/run")
      .set("x-role", "STUDENT");

    expect(response.status).toBe(403);
    expect(mocks.similarityRun).not.toHaveBeenCalled();
    expect(mocks.redisEval).not.toHaveBeenCalled();
  });

  it("allows faculty once per course per 15-minute window", async () => {
    mocks.similarityRun.mockResolvedValue("1");
    mocks.redisEval
      .mockResolvedValueOnce([1, 15 * 60 * 1000])
      .mockResolvedValueOnce([2, 14 * 60 * 1000]);
    const route = "/courses/similarity-rate-course/global/similarity/run";

    const first = await request(app).post(route).set("x-role", "FACULTY");
    const second = await request(app).post(route).set("x-role", "FACULTY");

    expect(first.status).toBe(202);
    expect(first.body).toEqual({ courseId: "similarity-rate-course", jobId: "1", status: "queued" });
    expect(mocks.similarityRun).toHaveBeenCalledTimes(1);
    expect(second.status).toBe(429);
    expect(second.body).toEqual({
      error:
        "Similarity analysis is limited to one run per course every 15 minutes",
    });
    expect(mocks.redisEval).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining("PEXPIRE"),
      1,
      "projectx:rate-limit:similarity:v1:user-1:similarity-rate-course",
      15 * 60 * 1000,
    );
    expect(first.headers["ratelimit-policy"]).toBeDefined();
  });

  it("fails closed with 503 when Redis is not ready", async () => {
    mocks.redisStatus = "reconnecting";

    const response = await request(app)
      .post("/courses/similarity-unavailable/global/similarity/run")
      .set("x-role", "FACULTY");

    expect(response.status).toBe(503);
    expect(response.body).toEqual({
      error: "Similarity rate limiting service unavailable",
    });
    expect(mocks.redisEval).not.toHaveBeenCalled();
    expect(mocks.similarityRun).not.toHaveBeenCalled();
  });

  it("fails closed with 503 when the Redis rate-limit command fails", async () => {
    mocks.redisEval.mockRejectedValue(new Error("connection unavailable"));

    const response = await request(app)
      .post("/courses/similarity-error/global/similarity/run")
      .set("x-role", "FACULTY");

    expect(response.status).toBe(503);
    expect(response.body).toEqual({
      error: "Similarity rate limiting service unavailable",
    });
    expect(mocks.similarityRun).not.toHaveBeenCalled();
  });

  it("fails closed with 503 when the Redis rate-limit command times out", async () => {
    mocks.redisEval.mockImplementation(() => new Promise(() => {}));

    const response = await request(app)
      .post("/courses/similarity-timeout/global/similarity/run")
      .set("x-role", "FACULTY");

    expect(response.status).toBe(503);
    expect(response.body).toEqual({
      error: "Similarity rate limiting service unavailable",
    });
    expect(mocks.similarityRun).not.toHaveBeenCalled();
  });
});
