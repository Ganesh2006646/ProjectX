import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

type StoredColumn = {
  id: string;
  teamId: string;
  title: string;
  position: number;
};

type StoredTask = {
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
    boardColumnFindMany: vi.fn(),
    taskFindMany: vi.fn(),
    taskUpdate: vi.fn(),
    transactionRunner: vi.fn(),
  };
});

vi.mock("./db", () => ({
  prisma: {
    team: { findUnique: mocks.teamFindUnique },
    boardColumn: { findMany: mocks.boardColumnFindMany },
    task: { findMany: mocks.taskFindMany, update: mocks.taskUpdate },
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
    const userId = req.header("x-user-id");
    if (!userId) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    res.locals.user = {
      id: userId,
      role: req.header("x-role") ?? "STUDENT",
    };
    next();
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

import { teamsRouter } from "./team-routes";

const app = express();
app.use(express.json());
app.use("/teams", teamsRouter);

let columnsStore: StoredColumn[] = [];
let tasksStore: StoredTask[] = [];
let failOnUpdateNumber: number | null = null;

function createInMemoryBoard() {
  columnsStore = [
    { id: "col-todo", teamId: "team-1", title: "To do", position: 0 },
    { id: "col-doing", teamId: "team-1", title: "In progress", position: 1 },
    { id: "col-done", teamId: "team-1", title: "Done", position: 2 },
    {
      id: "col-other",
      teamId: "team-2",
      title: "Other Team Todo",
      position: 0,
    },
  ];
  tasksStore = [
    {
      id: "task-1",
      teamId: "team-1",
      columnId: "col-todo",
      title: "Task 1",
      description: null,
      position: 0,
      assigneeId: "student-1",
      attachmentKey: null,
      createdAt: new Date("2026-12-10T00:00:00Z"),
    },
    {
      id: "task-2",
      teamId: "team-1",
      columnId: "col-todo",
      title: "Task 2",
      description: null,
      position: 1,
      assigneeId: null,
      attachmentKey: null,
      createdAt: new Date("2026-12-10T00:01:00Z"),
    },
    {
      id: "task-3",
      teamId: "team-1",
      columnId: "col-todo",
      title: "Task 3",
      description: null,
      position: 2,
      assigneeId: null,
      attachmentKey: null,
      createdAt: new Date("2026-12-10T00:02:00Z"),
    },
    {
      id: "task-4",
      teamId: "team-1",
      columnId: "col-doing",
      title: "Task 4",
      description: null,
      position: 0,
      assigneeId: null,
      attachmentKey: null,
      createdAt: new Date("2026-12-10T00:03:00Z"),
    },
    {
      id: "task-5",
      teamId: "team-1",
      columnId: "col-doing",
      title: "Task 5",
      description: null,
      position: 1,
      assigneeId: null,
      attachmentKey: null,
      createdAt: new Date("2026-12-10T00:04:00Z"),
    },
    {
      id: "task-foreign",
      teamId: "team-2",
      columnId: "col-other",
      title: "Foreign Task",
      description: null,
      position: 0,
      assigneeId: null,
      attachmentKey: null,
      createdAt: new Date("2026-12-10T00:05:00Z"),
    },
  ];
}

function buildTx(
  columnsRef: StoredColumn[],
  tasksRef: StoredTask[],
  updateCounter: { count: number },
) {
  return {
    boardColumn: {
      findMany: async ({
        where,
        include,
      }: {
        where: { teamId: string; id?: { in: string[] } };
        include?: unknown;
      }) => {
        const matched = columnsRef
          .filter(
            (column) =>
              column.teamId === where.teamId &&
              (!where.id?.in || where.id.in.includes(column.id)),
          )
          .sort((a, b) => a.position - b.position);
        if (!include) {
          return matched.map((column) => ({ ...column }));
        }
        return matched.map((column) => ({
          ...column,
          tasks: tasksRef
            .filter((task) => task.columnId === column.id)
            .sort((a, b) => a.position - b.position)
            .map((task) => ({
              ...task,
              assignee: task.assigneeId
                ? { id: task.assigneeId, name: "Student One" }
                : null,
            })),
        }));
      },
    },
    task: {
      findMany: async ({
        where,
      }: {
        where: {
          teamId: string;
          id?: { in: string[] };
          columnId?: { in: string[] };
        };
      }) =>
        tasksRef
          .filter(
            (task) =>
              task.teamId === where.teamId &&
              (!where.id?.in || where.id.in.includes(task.id)) &&
              (!where.columnId?.in ||
                where.columnId.in.includes(task.columnId)),
          )
          .map((task) => ({ ...task })),
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: { columnId: string; position: number };
      }) => {
        updateCounter.count += 1;
        if (
          failOnUpdateNumber !== null &&
          updateCounter.count === failOnUpdateNumber
        ) {
          throw new Error("Simulated database failure mid-reorder");
        }
        const index = tasksRef.findIndex((task) => task.id === where.id);
        if (index === -1) {
          throw new Error("Task not found during update");
        }
        tasksRef[index] = {
          ...tasksRef[index],
          columnId: data.columnId,
          position: data.position,
        };
        return { ...tasksRef[index] };
      },
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  failOnUpdateNumber = null;
  createInMemoryBoard();

  mocks.teamFindUnique.mockImplementation(
    async ({
      where,
      select,
    }: {
      where: { id: string };
      select?: {
        members?: { where?: { userId?: string } };
        course?: { select?: { memberships?: { where?: { userId?: string } } } };
      };
    }) => {
      const requestedUserId = select?.members?.where?.userId;
      const requestedCourseUserId =
        select?.course?.select?.memberships?.where?.userId;
      if (where.id === "team-1") {
        const teamMembers = ["student-1"];
        return {
          id: "team-1",
          course: {
            ownerId: "faculty-1",
            memberships:
              requestedCourseUserId && requestedCourseUserId === "faculty-1"
                ? [{ userId: requestedCourseUserId }]
                : [],
          },
          members: requestedUserId
            ? teamMembers
                .filter((id) => id === requestedUserId)
                .map((userId) => ({ userId }))
            : teamMembers.map((userId) => ({ userId })),
        };
      }
      if (where.id === "team-2") {
        const teamMembers = ["student-2"];
        return {
          id: "team-2",
          course: {
            ownerId: "faculty-2",
            memberships:
              requestedCourseUserId && requestedCourseUserId === "faculty-2"
                ? [{ userId: requestedCourseUserId }]
                : [],
          },
          members: requestedUserId
            ? teamMembers
                .filter((id) => id === requestedUserId)
                .map((userId) => ({ userId }))
            : teamMembers.map((userId) => ({ userId })),
        };
      }
      return null;
    },
  );

  mocks.transactionRunner.mockImplementation(
    async (callback: (tx: unknown) => Promise<unknown>) => {
      // Snapshot board before executing transaction and commit only if callback succeeds
      const snapshotColumns = columnsStore.map((column) => ({ ...column }));
      const snapshotTasks = tasksStore.map((task) => ({ ...task }));
      const updateCounter = { count: 0 };
      const result = await callback(
        buildTx(snapshotColumns, snapshotTasks, updateCounter),
      );
      columnsStore = snapshotColumns;
      tasksStore = snapshotTasks;
      return result;
    },
  );
});

describe("PATCH /teams/:teamId/tasks/reorder (BUG-13)", () => {
  it("reorders tasks within a single column atomically and returns canonical board state", async () => {
    const response = await request(app)
      .patch("/teams/team-1/tasks/reorder")
      .set("x-user-id", "student-1")
      .send({
        columns: [
          { columnId: "col-todo", taskIds: ["task-3", "task-1", "task-2"] },
        ],
      });

    expect(response.status).toBe(200);
    expect(response.body.teamId).toBe("team-1");
    const todo = response.body.columns.find(
      (col: { id: string }) => col.id === "col-todo",
    );
    expect(
      todo.tasks.map((task: { id: string; position: number }) => [
        task.id,
        task.position,
      ]),
    ).toEqual([
      ["task-3", 0],
      ["task-1", 1],
      ["task-2", 2],
    ]);
  });

  it("moves a task between columns and updates both columns in one request", async () => {
    const response = await request(app)
      .patch("/teams/team-1/tasks/reorder")
      .set("x-user-id", "student-1")
      .send({
        columns: [
          { columnId: "col-todo", taskIds: ["task-2", "task-3"] },
          { columnId: "col-doing", taskIds: ["task-4", "task-1", "task-5"] },
        ],
      });

    expect(response.status).toBe(200);
    expect(mocks.transactionRunner).toHaveBeenCalledTimes(1);
    const todo = response.body.columns.find(
      (col: { id: string }) => col.id === "col-todo",
    );
    const doing = response.body.columns.find(
      (col: { id: string }) => col.id === "col-doing",
    );
    expect(
      todo.tasks.map((task: { id: string; position: number }) => [
        task.id,
        task.position,
      ]),
    ).toEqual([
      ["task-2", 0],
      ["task-3", 1],
    ]);
    expect(
      doing.tasks.map(
        (task: { id: string; position: number; columnId: string }) => [
          task.id,
          task.columnId,
          task.position,
        ],
      ),
    ).toEqual([
      ["task-4", "col-doing", 0],
      ["task-1", "col-doing", 1],
      ["task-5", "col-doing", 2],
    ]);
  });

  it("reorders multiple tasks across three columns in a single transaction", async () => {
    const response = await request(app)
      .patch("/teams/team-1/tasks/reorder")
      .set("x-user-id", "student-1")
      .send({
        columns: [
          { columnId: "col-todo", taskIds: ["task-3"] },
          { columnId: "col-doing", taskIds: ["task-5", "task-2", "task-4"] },
          { columnId: "col-done", taskIds: ["task-1"] },
        ],
      });

    expect(response.status).toBe(200);
    expect(mocks.transactionRunner).toHaveBeenCalledTimes(1);
    const done = response.body.columns.find(
      (col: { id: string }) => col.id === "col-done",
    );
    const doing = response.body.columns.find(
      (col: { id: string }) => col.id === "col-doing",
    );
    expect(done.tasks.map((task: { id: string }) => task.id)).toEqual([
      "task-1",
    ]);
    expect(doing.tasks.map((task: { id: string }) => task.id)).toEqual([
      "task-5",
      "task-2",
      "task-4",
    ]);
  });

  it("rejects nonexistent or duplicate task IDs cleanly without altering stored positions", async () => {
    const invalidIdResponse = await request(app)
      .patch("/teams/team-1/tasks/reorder")
      .set("x-user-id", "student-1")
      .send({
        columns: [
          {
            columnId: "col-todo",
            taskIds: ["task-1", "task-does-not-exist", "task-3"],
          },
        ],
      });
    expect(invalidIdResponse.status).toBe(400);

    const duplicateIdResponse = await request(app)
      .patch("/teams/team-1/tasks/reorder")
      .set("x-user-id", "student-1")
      .send({
        columns: [
          {
            columnId: "col-todo",
            taskIds: ["task-1", "task-1", "task-2", "task-3"],
          },
        ],
      });
    expect(duplicateIdResponse.status).toBe(400);

    expect(
      tasksStore
        .filter((t) => t.columnId === "col-todo")
        .map((t) => [t.id, t.position]),
    ).toEqual([
      ["task-1", 0],
      ["task-2", 1],
      ["task-3", 2],
    ]);
  });

  it("prevents unauthorized cross-team task movement and non-member access", async () => {
    const foreignTaskResponse = await request(app)
      .patch("/teams/team-1/tasks/reorder")
      .set("x-user-id", "student-1")
      .send({
        columns: [
          {
            columnId: "col-todo",
            taskIds: ["task-1", "task-2", "task-3", "task-foreign"],
          },
        ],
      });
    expect(foreignTaskResponse.status).toBe(400);
    expect(tasksStore.find((task) => task.id === "task-foreign")?.teamId).toBe(
      "team-2",
    );
    expect(
      tasksStore.find((task) => task.id === "task-foreign")?.columnId,
    ).toBe("col-other");

    const foreignColumnResponse = await request(app)
      .patch("/teams/team-1/tasks/reorder")
      .set("x-user-id", "student-1")
      .send({
        columns: [{ columnId: "col-other", taskIds: ["task-foreign"] }],
      });
    expect(foreignColumnResponse.status).toBe(404);

    mocks.transactionRunner.mockClear();
    const outsiderResponse = await request(app)
      .patch("/teams/team-1/tasks/reorder")
      .set("x-user-id", "outsider-student")
      .send({
        columns: [
          { columnId: "col-todo", taskIds: ["task-2", "task-1", "task-3"] },
        ],
      });
    expect(outsiderResponse.status).toBe(403);
    expect(mocks.transactionRunner).not.toHaveBeenCalled();
  });

  it("rejects stale or incomplete reorder requests with 409 conflict", async () => {
    const missingTaskResponse = await request(app)
      .patch("/teams/team-1/tasks/reorder")
      .set("x-user-id", "student-1")
      .send({
        columns: [{ columnId: "col-todo", taskIds: ["task-1", "task-2"] }],
      });

    expect(missingTaskResponse.status).toBe(409);

    const concurrentMoveFromUnlistedColumn = await request(app)
      .patch("/teams/team-1/tasks/reorder")
      .set("x-user-id", "student-1")
      .send({
        columns: [
          {
            columnId: "col-todo",
            taskIds: ["task-1", "task-2", "task-3", "task-4"],
          },
        ],
      });

    expect(concurrentMoveFromUnlistedColumn.status).toBe(409);
    expect(tasksStore.find((task) => task.id === "task-4")?.columnId).toBe(
      "col-doing",
    );
  });

  it("rolls back all position updates when the transaction fails mid-reorder", async () => {
    failOnUpdateNumber = 2;
    const silentErrorApp = express();
    silentErrorApp.use(express.json());
    silentErrorApp.use("/teams", teamsRouter);
    silentErrorApp.use(
      (
        error: Error,
        _req: express.Request,
        res: express.Response,
        _next: express.NextFunction,
      ) => {
        res.status(500).json({ error: error.message });
      },
    );

    const response = await request(silentErrorApp)
      .patch("/teams/team-1/tasks/reorder")
      .set("x-user-id", "student-1")
      .send({
        columns: [
          { columnId: "col-todo", taskIds: ["task-3", "task-2", "task-1"] },
        ],
      });

    expect(response.status).toBe(500);
    expect(
      tasksStore
        .filter((task) => task.columnId === "col-todo")
        .sort((a, b) => a.position - b.position)
        .map((task) => [task.id, task.position]),
    ).toEqual([
      ["task-1", 0],
      ["task-2", 1],
      ["task-3", 2],
    ]);
  });
});
