import fs from "node:fs";
import path from "node:path";
import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

type TeamStoreRecord = {
  id: string;
  name: string;
  courseId: string;
  course: { id: string; name: string; ownerId: string };
  isPublishedToShowcase: boolean;
  showcaseSummary: string | null;
  showcaseTags: string[];
  demoUrl: string | null;
  members: Array<{ userId: string }>;
};

type ColumnStoreRecord = {
  id: string;
  teamId: string;
  title: string;
  position: number;
};

type TaskStoreRecord = {
  id: string;
  teamId: string;
  columnId: string;
  title: string;
  description: string | null;
  position: number;
  assigneeId: string | null;
  attachmentKey: string | null;
  createdAt: Date;
};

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
    teamFindMany: vi.fn(),
    teamUpdate: vi.fn(),
    boardColumnFindFirst: vi.fn(),
    boardColumnFindMany: vi.fn(),
    taskAggregate: vi.fn(),
    taskCreate: vi.fn(),
    taskDeleteMany: vi.fn(),
    transactionRunner: vi.fn(),
  };
});

vi.mock("./db", () => ({
  prisma: {
    team: {
      findUnique: mocks.teamFindUnique,
      findFirst: mocks.teamFindFirst,
      findMany: mocks.teamFindMany,
      update: mocks.teamUpdate,
    },
    boardColumn: {
      findFirst: mocks.boardColumnFindFirst,
      findMany: mocks.boardColumnFindMany,
    },
    task: {
      aggregate: mocks.taskAggregate,
      create: mocks.taskCreate,
      deleteMany: mocks.taskDeleteMany,
    },
    $transaction: vi.fn(async (callback: (tx: unknown) => Promise<unknown>) =>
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
      id: req.header("x-user-id") ?? "student-1",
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

vi.mock("./storage", () => ({
  createAttachmentDownloadUrl: vi.fn(),
  createAttachmentUploadUrl: vi.fn(),
  normalizeAllowedAttachmentContentType: vi.fn(),
  ObjectStorageError: class extends Error {},
  validateAttachmentSizeBytes: vi.fn(),
  closeObjectStorage: vi.fn(),
}));
vi.mock("./analyzer-client", () => ({ analyzerPost: vi.fn() }));
vi.mock("./token-crypto", () => ({
  encryptGitHubToken: vi.fn(),
  decryptGitHubToken: vi.fn(),
}));

import { publicShowcaseRouter } from "./evaluations";
import { SHOWCASE_SUMMARY_MAX_LENGTH, teamsRouter } from "./team-routes";

const app = express();
app.use(express.json());
app.use("/teams", teamsRouter);
app.use("/public/showcase", publicShowcaseRouter);

let teamsStore: TeamStoreRecord[] = [];
let columnsStore: ColumnStoreRecord[] = [];
let tasksStore: TaskStoreRecord[] = [];
let seq = 0;

function resetStores() {
  seq = 0;
  teamsStore = [
    {
      id: "team-1",
      name: "Team Atlas",
      courseId: "course-1",
      course: { id: "course-1", name: "Capstone", ownerId: "faculty-1" },
      isPublishedToShowcase: true,
      showcaseSummary: "Initial summary",
      showcaseTags: ["web"],
      demoUrl: null,
      members: [{ userId: "student-1" }],
    },
    {
      id: "team-2",
      name: "Team Beacon",
      courseId: "course-1",
      course: { id: "course-1", name: "Capstone", ownerId: "faculty-1" },
      isPublishedToShowcase: true,
      showcaseSummary: "Second project",
      showcaseTags: ["ai"],
      demoUrl: null,
      members: [{ userId: "student-2" }],
    },
  ];
  columnsStore = [
    { id: "col-1-todo", teamId: "team-1", title: "To do", position: 0 },
    { id: "col-1-doing", teamId: "team-1", title: "In progress", position: 1 },
    { id: "col-2-todo", teamId: "team-2", title: "To do", position: 0 },
  ];
  tasksStore = [
    {
      id: "task-1",
      teamId: "team-1",
      columnId: "col-1-todo",
      title: "Build API",
      description: null,
      position: 0,
      assigneeId: null,
      attachmentKey: null,
      createdAt: new Date("2026-12-10T00:00:00Z"),
    },
    {
      id: "task-2",
      teamId: "team-1",
      columnId: "col-1-todo",
      title: "Write tests",
      description: null,
      position: 1,
      assigneeId: null,
      attachmentKey: null,
      createdAt: new Date("2026-12-10T00:01:00Z"),
    },
    {
      id: "task-3",
      teamId: "team-2",
      columnId: "col-2-todo",
      title: "Team 2 task",
      description: null,
      position: 0,
      assigneeId: null,
      attachmentKey: null,
      createdAt: new Date("2026-12-10T00:02:00Z"),
    },
  ];
}

function presentPublicTeam(team: TeamStoreRecord) {
  return {
    id: team.id,
    name: team.name,
    course: { name: team.course.name },
    showcaseSummary: team.showcaseSummary,
    showcaseTags: team.showcaseTags,
    demoUrl: team.demoUrl,
    _count: {
      members: team.members.length,
      tasks: tasksStore.filter((task) => task.teamId === team.id).length,
      contributionEvents: 0,
    },
    contributionEvents: [],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  resetStores();

  mocks.teamFindUnique.mockImplementation(
    async ({
      where,
      select,
    }: {
      where: { id: string };
      select?: { members?: { where?: { userId?: string } } };
    }) => {
      const team = teamsStore.find((item) => item.id === where.id);
      if (!team) return null;
      const requestedUserId = select?.members?.where?.userId;
      return {
        ...team,
        course: { ...team.course, memberships: [] },
        members: requestedUserId
          ? team.members.filter((m) => m.userId === requestedUserId)
          : team.members.map((m) => ({
              userId: m.userId,
              user: {
                id: m.userId,
                name: m.userId,
                githubId: "1",
                githubUsername: m.userId,
                avatarUrl: null,
              },
            })),
        _count: {
          members: team.members.length,
          tasks: tasksStore.filter((task) => task.teamId === team.id).length,
          contributionEvents: 0,
        },
      };
    },
  );

  mocks.teamFindMany.mockImplementation(async () =>
    teamsStore
      .filter((team) => team.isPublishedToShowcase)
      .map(presentPublicTeam),
  );

  mocks.teamFindFirst.mockImplementation(
    async ({
      where,
    }: {
      where: { id?: string; isPublishedToShowcase?: boolean };
    }) => {
      const team = teamsStore.find(
        (item) =>
          (!where.id || item.id === where.id) &&
          (where.isPublishedToShowcase === undefined ||
            item.isPublishedToShowcase === where.isPublishedToShowcase),
      );
      return team ? presentPublicTeam(team) : null;
    },
  );

  mocks.teamUpdate.mockImplementation(
    async ({
      where,
      data,
    }: {
      where: { id: string };
      data: Partial<
        Pick<
          TeamStoreRecord,
          | "isPublishedToShowcase"
          | "showcaseSummary"
          | "showcaseTags"
          | "demoUrl"
        >
      >;
    }) => {
      const index = teamsStore.findIndex((item) => item.id === where.id);
      if (index === -1) throw new Error("Team not found");
      teamsStore[index] = {
        ...teamsStore[index],
        ...Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined)),
        ...(data.showcaseSummary !== undefined && data.showcaseSummary !== teamsStore[index].showcaseSummary ? { isPublishedToShowcase: false } : {}),
      };
      return teamsStore[index];
    },
  );

  mocks.taskDeleteMany.mockImplementation(
    async ({ where }: { where: { id: string; teamId: string } }) => {
      const before = tasksStore.length;
      tasksStore = tasksStore.filter(
        (task) => !(task.id === where.id && task.teamId === where.teamId),
      );
      return { count: before - tasksStore.length };
    },
  );

  mocks.transactionRunner.mockImplementation(
    async (callback: (tx: unknown) => Promise<unknown>) => {
      const tx = {
        $queryRaw: vi.fn(),
        team: { findUnique: mocks.teamFindUnique, update: mocks.teamUpdate },
        boardColumn: {
          findFirst: async ({
            where,
          }: {
            where: { id: string; teamId: string };
          }) =>
            columnsStore.find(
              (column) =>
                column.id === where.id && column.teamId === where.teamId,
            ) ?? null,
          findMany: async ({
            where,
            include,
          }: {
            where: { teamId: string; id?: { in: string[] } };
            include?: unknown;
          }) => {
            const matched = columnsStore
              .filter(
                (column) =>
                  column.teamId === where.teamId &&
                  (!where.id?.in || where.id.in.includes(column.id)),
              )
              .sort((a, b) => a.position - b.position);
            if (!include) return matched.map((c) => ({ ...c }));
            return matched.map((col) => ({
              ...col,
              tasks: tasksStore
                .filter((task) => task.columnId === col.id)
                .sort((a, b) => a.position - b.position)
                .map((task) => ({ ...task, assignee: null })),
            }));
          },
        },
        task: {
          findFirst: async ({
            where,
          }: {
            where: { id: string; teamId: string };
          }) =>
            tasksStore.find(
              (task) => task.id === where.id && task.teamId === where.teamId,
            ) ?? null,
          findMany: async ({
            where,
          }: {
            where: {
              teamId: string;
              id?: { in: string[] };
              columnId?: { in: string[] };
            };
          }) =>
            tasksStore
              .filter(
                (task) =>
                  task.teamId === where.teamId &&
                  (!where.id?.in || where.id.in.includes(task.id)) &&
                  (!where.columnId?.in ||
                    where.columnId.in.includes(task.columnId)),
              )
              .map((t) => ({ ...t })),
          aggregate: async ({ where }: { where: { columnId: string } }) => {
            const positions = tasksStore
              .filter((t) => t.columnId === where.columnId)
              .map((t) => t.position);
            return {
              _max: {
                position: positions.length ? Math.max(...positions) : null,
              },
            };
          },
          create: async ({
            data,
          }: {
            data: Omit<
              TaskStoreRecord,
              | "id"
              | "createdAt"
              | "description"
              | "assigneeId"
              | "attachmentKey"
            > &
              Partial<TaskStoreRecord>;
          }) => {
            const created: TaskStoreRecord = {
              id: `task-new-${++seq}`,
              teamId: data.teamId,
              columnId: data.columnId,
              title: data.title,
              description: data.description ?? null,
              position: data.position,
              assigneeId: data.assigneeId ?? null,
              attachmentKey: data.attachmentKey ?? null,
              createdAt: new Date(),
            };
            tasksStore.push(created);
            return { ...created, assignee: null };
          },
          update: async ({
            where,
            data,
          }: {
            where: { id: string };
            data: { columnId: string; position: number };
          }) => {
            const idx = tasksStore.findIndex((t) => t.id === where.id);
            if (idx === -1) throw new Error("Task not found");
            tasksStore[idx] = {
              ...tasksStore[idx],
              columnId: data.columnId,
              position: data.position,
            };
            return tasksStore[idx];
          },
        },
      };
      return callback(tx);
    },
  );
});

describe("BUG-15 Part A — showcase summary limit consistency", () => {
  it("matches the 3000-character limit across frontend component and backend route", () => {
    expect(SHOWCASE_SUMMARY_MAX_LENGTH).toBe(3000);
    const showcaseSettingsPath = path.resolve(
      process.cwd(),
      "..",
      "web",
      "components",
      "showcase-settings.tsx",
    );
    const showcaseSettingsSource = fs.readFileSync(
      showcaseSettingsPath,
      "utf8",
    );
    expect(showcaseSettingsSource).toContain(
      "SHOWCASE_SUMMARY_MAX_LENGTH = 3000",
    );
    expect(showcaseSettingsSource).not.toContain("maxLength={500}");
  });

  it("accepts summaries at the exact 3000-character boundary and rejects 3001 characters", async () => {
    const exactBoundary = "a".repeat(3000);
    const draft = await request(app).get("/teams/team-1/showcase").set("x-user-id", "student-1");
    const accepted = await request(app)
      .patch("/teams/team-1/showcase")
      .set("x-user-id", "student-1")
      .send({ action: "save", revision: draft.body.revision, showcaseSummary: exactBoundary });

    expect(accepted.status).toBe(200);
    expect(accepted.body.showcaseSummary).toBe(exactBoundary);

    const exceeded = await request(app)
      .patch("/teams/team-1/showcase")
      .set("x-user-id", "student-1")
      .send({ action: "save", revision: accepted.body.revision, showcaseSummary: "a".repeat(3001) });

    expect(exceeded.status).toBe(400);
    expect(exceeded.body.error).toContain("3000");
    expect(teamsStore[0].showcaseSummary).toBe(exactBoundary);
  });

  it("normalizes empty and whitespace-only summaries consistently to null", async () => {
    const draft = await request(app).get("/teams/team-1/showcase").set("x-user-id", "student-1");
    const emptyRes = await request(app)
      .patch("/teams/team-1/showcase")
      .set("x-user-id", "student-1")
      .send({ action: "save", revision: draft.body.revision, showcaseSummary: "" });
    expect(emptyRes.status).toBe(200);
    expect(emptyRes.body.showcaseSummary).toBeNull();

    const whitespaceRes = await request(app)
      .patch("/teams/team-1/showcase")
      .set("x-user-id", "student-1")
      .send({ action: "save", revision: emptyRes.body.revision, showcaseSummary: "   \n\t  " });
    expect(whitespaceRes.status).toBe(200);
    expect(whitespaceRes.body.showcaseSummary).toBeNull();

    const detail = await request(app).get("/public/showcase/team-1");
    expect(detail.status).toBe(404);
  });
});

describe("BUG-15 Part B — showcase taskCount stays consistent across Kanban mutations", () => {
  it("updates showcase taskCount on task creation and deletion and preserves count across column moves", async () => {
    const initialList = await request(app).get("/public/showcase");
    expect(initialList.status).toBe(200);
    expect(initialList.headers["cache-control"]).toBe("no-store");
    expect(
      initialList.body.teams.find((t: { id: string }) => t.id === "team-1")
        ?.taskCount,
    ).toBe(2);
    expect(
      initialList.body.teams.find((t: { id: string }) => t.id === "team-2")
        ?.taskCount,
    ).toBe(1);

    // Create task on team-1
    const createRes = await request(app)
      .post("/teams/team-1/tasks")
      .set("x-user-id", "student-1")
      .send({ columnId: "col-1-todo", title: "Deploy app" });
    expect(createRes.status).toBe(201);

    const afterCreate = await request(app).get("/public/showcase/team-1");
    expect(afterCreate.status).toBe(200);
    expect(afterCreate.headers["cache-control"]).toBe("no-store");
    expect(afterCreate.body.team.taskCount).toBe(3);

    // Move task between columns on team-1 -> total count stays 3
    const moveRes = await request(app)
      .patch("/teams/team-1/tasks/reorder")
      .set("x-user-id", "student-1")
      .send({
        columns: [
          { columnId: "col-1-todo", taskIds: ["task-1", "task-2"] },
          { columnId: "col-1-doing", taskIds: [createRes.body.id] },
        ],
      });
    expect(moveRes.status).toBe(200);

    const afterMove = await request(app).get("/public/showcase/team-1");
    expect(afterMove.status).toBe(200);
    expect(afterMove.body.team.taskCount).toBe(3);

    // Delete task from team-1 -> count drops to 2
    const deleteRes = await request(app)
      .delete(`/teams/team-1/tasks/${createRes.body.id}`)
      .set("x-user-id", "student-1");
    expect(deleteRes.status).toBe(204);

    const afterDelete = await request(app).get("/public/showcase");
    expect(afterDelete.status).toBe(200);
    expect(
      afterDelete.body.teams.find((t: { id: string }) => t.id === "team-1")
        ?.taskCount,
    ).toBe(2);
    // team-2 count remained isolated
    expect(
      afterDelete.body.teams.find((t: { id: string }) => t.id === "team-2")
        ?.taskCount,
    ).toBe(1);
  });

  it("keeps team-specific taskCounts isolated and rejects cross-team task moves", async () => {
    const createTeam2Task = await request(app)
      .post("/teams/team-2/tasks")
      .set("x-user-id", "student-2")
      .send({ columnId: "col-2-todo", title: "Another Team 2 Task" });
    expect(createTeam2Task.status).toBe(201);

    const crossTeamMove = await request(app)
      .patch("/teams/team-1/tasks/reorder")
      .set("x-user-id", "student-1")
      .send({
        columns: [
          { columnId: "col-1-todo", taskIds: ["task-1", "task-2", "task-3"] },
        ],
      });
    expect(crossTeamMove.status).toBe(400);

    const showcase = await request(app).get("/public/showcase");
    expect(showcase.status).toBe(200);
    expect(
      showcase.body.teams.find((t: { id: string }) => t.id === "team-1")
        ?.taskCount,
    ).toBe(2);
    expect(
      showcase.body.teams.find((t: { id: string }) => t.id === "team-2")
        ?.taskCount,
    ).toBe(2);
  });
});
