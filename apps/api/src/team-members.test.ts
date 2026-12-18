import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  teamFindUnique: vi.fn(),
  courseMembershipFindMany: vi.fn(),
  teamMemberCreateMany: vi.fn(),
  teamMemberFindMany: vi.fn(),
  teamMemberDeleteMany: vi.fn(),
}));

vi.mock("./db", () => ({
  prisma: {
    team: { findUnique: mocks.teamFindUnique },
    courseMembership: { findMany: mocks.courseMembershipFindMany },
    teamMember: {
      createMany: mocks.teamMemberCreateMany,
      findMany: mocks.teamMemberFindMany,
      deleteMany: mocks.teamMemberDeleteMany,
    },
  },
}));

vi.mock("./auth", () => ({
  requireAuth: (
    req: express.Request,
    res: express.Response,
    next: express.NextFunction,
  ) => {
    res.locals.user = {
      id: req.header("x-user-id") ?? "student-1",
      role: req.header("x-role") ?? "STUDENT",
    };
    next();
  },
}));

vi.mock("./scope-auth", () => ({
  requirePrivateTeamScope: (
    req: express.Request,
    res: express.Response,
    next: express.NextFunction,
  ) => {
    res.locals.teamId = req.params.teamId;
    next();
  },
}));

vi.mock("./storage", () => ({
  createAttachmentDownloadUrl: vi.fn(),
  createAttachmentUploadUrl: vi.fn(),
  closeObjectStorage: vi.fn(),
}));

vi.mock("./analyzer-client", () => ({
  analyzerPost: vi.fn(),
}));

vi.mock("./token-crypto", () => ({
  encryptGitHubToken: vi.fn(),
  decryptGitHubToken: vi.fn(),
}));

import { teamsRouter } from "./team-routes";

const app = express();
app.use(express.json());
app.use("/teams", teamsRouter);

function teamContext(userId = "student-1", role = "STUDENT", isMember = true) {
  mocks.teamFindUnique.mockImplementation(async (_args: unknown) => ({
    id: "team-1",
    courseId: "course-1",
    course: {
      id: "course-1",
      name: "Course One",
      ownerId: "faculty-1",
      memberships:
        role === "FACULTY" && userId === "faculty-1" ? [{ userId }] : [],
    },
    members: isMember ? [{ userId }] : [],
    name: "Team Alpha",
    description: null,
    githubRepoUrl: null,
    _count: { tasks: 0, contributionEvents: 0 },
  }));
}

beforeEach(() => {
  vi.clearAllMocks();
  teamContext();
  mocks.courseMembershipFindMany.mockResolvedValue([
    { userId: "student-2" },
    { userId: "student-3" },
  ]);
  mocks.teamMemberCreateMany.mockResolvedValue({ count: 1 });
  mocks.teamMemberFindMany.mockImplementation((args: unknown) => {
    if (
      typeof args === "object" &&
      args !== null &&
      "where" in args &&
      typeof (args as { where: unknown }).where === "object"
    ) {
      const where = (args as { where: { courseId?: unknown } }).where;
      if (where.courseId) return Promise.resolve([]);
    }
    return Promise.resolve([
      {
        user: {
          id: "student-1",
          name: "Student One",
          githubId: "101",
          githubUsername: "one",
          avatarUrl: null,
        },
      },
      {
        user: {
          id: "student-2",
          name: "Student Two",
          githubId: "102",
          githubUsername: "two",
          avatarUrl: null,
        },
      },
    ]);
  });
  mocks.teamMemberDeleteMany.mockResolvedValue({ count: 1 });
});

describe("team member management", () => {
  it("adds one course-enrolled student and returns the persisted roster", async () => {
    const response = await request(app)
      .post("/teams/team-1/members")
      .send({ memberIds: ["student-2"] });

    expect(response.status).toBe(200);
    expect(mocks.teamMemberCreateMany).toHaveBeenCalledWith({
      data: [{ teamId: "team-1", userId: "student-2", courseId: "course-1" }],
      skipDuplicates: true,
    });
    expect(response.body.members).toHaveLength(2);
    expect(response.body.members[1]).toMatchObject({
      id: "student-2",
      githubUsername: "two",
      avatarUrl: "https://avatars.githubusercontent.com/u/102?v=4",
    });
  });

  it("deduplicates multiple selected IDs and relies on the database unique constraint", async () => {
    mocks.courseMembershipFindMany.mockResolvedValue([
      { userId: "student-2" },
      { userId: "student-3" },
    ]);

    const response = await request(app)
      .post("/teams/team-1/members")
      .send({ memberIds: ["student-2", "student-3", "student-2"] });

    expect(response.status).toBe(200);
    expect(mocks.teamMemberCreateMany).toHaveBeenCalledWith({
      data: [
        { teamId: "team-1", userId: "student-2", courseId: "course-1" },
        { teamId: "team-1", userId: "student-3", courseId: "course-1" },
      ],
      skipDuplicates: true,
    });
  });

  it("rejects users who are not enrolled students in the course", async () => {
    mocks.courseMembershipFindMany.mockResolvedValue([]);

    const response = await request(app)
      .post("/teams/team-1/members")
      .send({ memberIds: ["outsider"] });

    expect(response.status).toBe(400);
    expect(mocks.teamMemberCreateMany).not.toHaveBeenCalled();
  });

  it("rejects a student already assigned to another team in the course", async () => {
    mocks.teamMemberFindMany.mockImplementation((args: unknown) => {
      if (
        typeof args === "object" &&
        args !== null &&
        "where" in args &&
        typeof (args as { where: unknown }).where === "object"
      ) {
        const where = (args as { where: { courseId?: unknown } }).where;
        if (where.courseId) return Promise.resolve([{ userId: "student-2" }]);
      }
      return Promise.resolve([]);
    });

    const response = await request(app)
      .post("/teams/team-1/members")
      .send({ memberIds: ["student-2"] });

    expect(response.status).toBe(409);
    expect(response.body.code).toBe("STUDENT_ALREADY_IN_TEAM");
    expect(mocks.teamMemberCreateMany).not.toHaveBeenCalled();
  });

  it("allows course faculty to remove an existing member", async () => {
    teamContext("faculty-1", "FACULTY", false);

    const response = await request(app)
      .delete("/teams/team-1/members/student-2")
      .set("x-user-id", "faculty-1")
      .set("x-role", "FACULTY");

    expect(response.status).toBe(204);
    expect(mocks.teamMemberDeleteMany).toHaveBeenCalledWith({
      where: { teamId: "team-1", userId: "student-2" },
    });
  });

  it("prevents a team member from removing another student", async () => {
    const response = await request(app)
      .delete("/teams/team-1/members/student-2")
      .set("x-user-id", "student-1")
      .set("x-role", "STUDENT");

    expect(response.status).toBe(403);
    expect(mocks.teamMemberDeleteMany).not.toHaveBeenCalled();
  });

  it("allows a team member to remove themselves", async () => {
    const response = await request(app)
      .delete("/teams/team-1/members/student-1")
      .set("x-user-id", "student-1")
      .set("x-role", "STUDENT");

    expect(response.status).toBe(204);
  });

  it("rejects membership changes from users outside the team and its faculty", async () => {
    teamContext("outsider", "STUDENT", false);

    const response = await request(app)
      .post("/teams/team-1/members")
      .set("x-user-id", "outsider")
      .set("x-role", "STUDENT")
      .send({ memberIds: ["student-2"] });

    expect(response.status).toBe(403);
    expect(mocks.teamMemberCreateMany).not.toHaveBeenCalled();
  });
});
