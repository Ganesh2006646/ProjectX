import { randomUUID } from "node:crypto";
import { Prisma, Role } from "@prisma/client";
import { Response, Router } from "express";
import { analyzerPost } from "./analyzer-client";
import { requireAuth, type AuthUser } from "./auth";
import { prisma } from "./db";
import { requirePrivateTeamScope } from "./scope-auth";
import {
  createAttachmentDownloadUrl,
  createAttachmentUploadUrl,
  normalizeAllowedAttachmentContentType,
  ObjectStorageError,
  validateAttachmentSizeBytes,
} from "./storage";
import { resolveGitHubAvatarUrl } from "./github-profile";
import {
  fetchGitHubRepositoryReadme,
  GitHubRepoError,
  parseAndNormalizeGitHubRepoUrl,
  verifyGitHubRepositoryAccess,
} from "./github-repo";
import { decryptGitHubToken } from "./token-crypto";
import { containsShowcaseSecret, presentShowcase, showcaseContent, showcaseSelect } from "./showcase";

const attachmentExpirySeconds = 15 * 60;
export const SHOWCASE_SUMMARY_MAX_LENGTH = 3000;

function getTeamId(res: Response): string {
  return res.locals.teamId as string;
}

function isTeamAttachmentKey(teamId: string, key: unknown): key is string {
  return (
    typeof key === "string" &&
    key.startsWith(`teams/${teamId}/`) &&
    key.length > `teams/${teamId}/`.length &&
    !key.includes("\\") &&
    !key.split("/").includes("..")
  );
}

function safeFileName(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim() || value.length > 255) {
    return undefined;
  }
  const baseName = value.replace(/\\/g, "/").split("/").pop();
  const safeName = baseName?.replace(/[^a-zA-Z0-9._-]/g, "_");
  return safeName && safeName !== "." && safeName !== ".."
    ? safeName
    : undefined;
}

function isContentType(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 200 &&
    /^[a-zA-Z0-9!#$&^_.+-]+\/[a-zA-Z0-9!#$&^_.+-]+$/.test(value)
  );
}

function sendError(res: Response, status: number, error: string): void {
  res.status(status).json({ error });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export const teamsRouter = Router();
teamsRouter.use(requireAuth);
teamsRouter.use("/:teamId", requirePrivateTeamScope);

async function getTeamMemberContext(teamId: string, userId: string) {
  return prisma.team.findUnique({
    where: { id: teamId },
    select: {
      courseId: true,
      course: {
        select: {
          ownerId: true,
          memberships: { where: { userId }, select: { userId: true } },
        },
      },
      members: { where: { userId }, select: { userId: true } },
    },
  });
}

function canManageTeamMembers(
  user: { id: string; role: string },
  team: NonNullable<Awaited<ReturnType<typeof getTeamMemberContext>>>,
): boolean {
  return (
    user.role === "ADMIN" ||
    (["FACULTY", "INSTRUCTOR"].includes(user.role) &&
      (team.course.ownerId === user.id || team.course.memberships.length > 0))
  );
}

function presentMember(user: {
  id: string;
  name: string;
  githubId: string;
  githubUsername: string | null;
  avatarUrl: string | null;
}) {
  return {
    id: user.id,
    name: user.name,
    githubUsername: user.githubUsername,
    avatarUrl: resolveGitHubAvatarUrl(user.githubId, user.avatarUrl),
  };
}

teamsRouter.get("/:teamId", async (_req, res, next) => {
  try {
    const user = res.locals.user as { id: string; role: string };
    const teamId = getTeamId(res);
    const team = await prisma.team.findUnique({
      where: { id: teamId },
      select: {
        id: true,
        name: true,
        description: true,
        githubRepoUrl: true,
        course: {
          select: {
            id: true,
            name: true,
            ownerId: true,
            memberships: {
              where: { userId: user.id },
              select: { userId: true },
            },
          },
        },
        members: {
          select: {
            user: {
              select: {
                id: true,
                name: true,
                githubId: true,
                githubUsername: true,
                avatarUrl: true,
              },
            },
          },
        },
        _count: { select: { tasks: true, contributionEvents: true } },
      },
    });
    if (!team) {
      sendError(res, 404, "Team not found");
      return;
    }
    const membershipContext = {
      courseId: team.course.id,
      course: {
        ownerId: team.course.ownerId,
        memberships: team.course.memberships,
      },
      members: team.members
        .filter(({ user: member }) => member.id === user.id)
        .map(({ user: member }) => ({ userId: member.id })),
    };
    const canManageMembers = canManageTeamMembers(user, membershipContext);
    const canManageRepository =
      canManageMembers || membershipContext.members.length > 0;
    const account =
      canManageRepository && typeof prisma.user?.findUnique === "function"
        ? await prisma.user.findUnique({
            where: { id: user.id },
            select: { githubAccessTokenEncrypted: true },
          })
        : null;
    res.json({
      team: {
        id: team.id,
        name: team.name,
        description: team.description,
        repoUrl: team.githubRepoUrl,
        course: { id: team.course.id, name: team.course.name },
        members: team.members.map(({ user: member }) => presentMember(member)),
        currentUserId: user.id,
        canManageMembers,
        canAddMembers: canManageRepository,
        canManageRepository,
        hasGitHubRepoAccess: Boolean(account?.githubAccessTokenEncrypted),
        taskCount: team._count.tasks,
        contributionCount: team._count.contributionEvents,
      },
    });
  } catch (error) {
    next(error);
  }
});

teamsRouter.patch("/:teamId/repository", async (req, res, next) => {
  try {
    const teamId = getTeamId(res);
    const user = res.locals.user as { id: string; role: Role };
    if (!isRecord(req.body) || !("repositoryUrl" in req.body)) {
      sendError(res, 400, "repositoryUrl is required");
      return;
    }
    const rawUrl = req.body.repositoryUrl;
    if (rawUrl !== null && typeof rawUrl !== "string") {
      sendError(res, 400, "repositoryUrl must be a string or null");
      return;
    }

    const team = await prisma.team.findUnique({
      where: { id: teamId },
      select: {
        id: true,
        courseId: true,
        githubRepoUrl: true,
        course: {
          select: {
            ownerId: true,
            memberships: {
              where: { userId: user.id },
              select: { userId: true },
            },
          },
        },
        members: { where: { userId: user.id }, select: { userId: true } },
      },
    });
    if (!team) {
      sendError(res, 404, "Team not found");
      return;
    }

    const canManageRepo =
      canManageTeamMembers(user, team) || team.members.length > 0;
    if (!canManageRepo) {
      sendError(
        res,
        403,
        "You do not have permission to manage this team's repository",
      );
      return;
    }

    if (rawUrl === null || rawUrl.trim() === "") {
      await prisma.$transaction(async (transaction) => {
        await transaction.team.update({
          where: { id: teamId },
          data: { githubRepoUrl: null, readmeContent: null },
        });
        await transaction.readmeEmbedding.deleteMany({ where: { teamId } });
      });
      res.json({
        teamId,
        repoUrl: null,
        readmeSynced: false,
        embeddingUpdated: false,
      });
      return;
    }

    let parsed;
    try {
      parsed = parseAndNormalizeGitHubRepoUrl(rawUrl);
    } catch (error) {
      if (error instanceof GitHubRepoError) {
        res
          .status(error.status)
          .json({ error: error.message, code: error.code });
        return;
      }
      throw error;
    }

    const account = await prisma.user.findUnique({
      where: { id: user.id },
      select: { githubAccessTokenEncrypted: true },
    });
    if (!account?.githubAccessTokenEncrypted) {
      res.status(403).json({
        error:
          "Please sign in with GitHub again to grant repository verification permissions.",
        code: "GITHUB_REAUTH_REQUIRED",
        reauthRequired: true,
      });
      return;
    }

    let accessToken: string;
    try {
      accessToken = decryptGitHubToken(account.githubAccessTokenEncrypted);
    } catch {
      res.status(403).json({
        error:
          "Your stored GitHub authorization could not be read. Please sign in with GitHub again.",
        code: "GITHUB_REAUTH_REQUIRED",
        reauthRequired: true,
      });
      return;
    }

    let verified;
    try {
      verified = await verifyGitHubRepositoryAccess({
        owner: parsed.owner,
        repo: parsed.repo,
        accessToken,
        userRole: user.role,
      });
    } catch (error) {
      if (error instanceof GitHubRepoError) {
        res.status(error.status).json({
          error: error.message,
          code: error.code,
          ...(error.code === "GITHUB_REAUTH_REQUIRED"
            ? { reauthRequired: true }
            : {}),
        });
        return;
      }
      throw error;
    }

    let readmeContent: string | null | undefined;
    try {
      readmeContent = await fetchGitHubRepositoryReadme({
        owner: verified.owner,
        repo: verified.repo,
        accessToken,
      });
    } catch {
      readmeContent = undefined;
    }

    const repoChanged =
      !team.githubRepoUrl ||
      team.githubRepoUrl.toLowerCase() !== verified.canonicalUrl.toLowerCase();
    const nextReadmeContent =
      readmeContent !== undefined
        ? readmeContent
        : repoChanged
          ? null
          : undefined;

    let outcome: "updated" | "conflict";
    try {
      outcome = await prisma.$transaction(async (transaction) => {
        const conflictingTeam = await transaction.team.findFirst({
          where: {
            id: { not: teamId },
            githubRepoUrl: {
              equals: verified.canonicalUrl,
              mode: "insensitive",
            },
          },
          select: { id: true },
        });
        if (conflictingTeam) {
          return "conflict";
        }
        await transaction.team.update({
          where: { id: teamId },
          data: {
            githubRepoUrl: verified.canonicalUrl,
            ...(nextReadmeContent !== undefined
              ? { readmeContent: nextReadmeContent }
              : {}),
          },
        });
        if (
          repoChanged ||
          (nextReadmeContent !== undefined && !nextReadmeContent?.trim())
        ) {
          await transaction.readmeEmbedding.deleteMany({ where: { teamId } });
        }
        return "updated";
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        res.status(409).json({
          error: "This GitHub repository is already linked to another team.",
          code: "REPOSITORY_ALREADY_LINKED",
        });
        return;
      }
      throw error;
    }

    if (outcome === "conflict") {
      res.status(409).json({
        error: "This GitHub repository is already linked to another team.",
        code: "REPOSITORY_ALREADY_LINKED",
      });
      return;
    }

    let embeddingUpdated = false;
    if (typeof readmeContent === "string" && readmeContent.trim()) {
      try {
        await analyzerPost("/embed/readme", {
          team_id: teamId,
          course_id: team.courseId,
          text: readmeContent,
        });
        embeddingUpdated = true;
      } catch {
        embeddingUpdated = false;
      }
    }

    res.json({
      teamId,
      repoUrl: verified.canonicalUrl,
      isPrivate: verified.isPrivate,
      readmeSynced: typeof readmeContent === "string",
      embeddingUpdated,
    });
  } catch (error) {
    next(error);
  }
});

teamsRouter.post("/:teamId/members", async (req, res, next) => {
  try {
    const teamId = getTeamId(res);
    const user = res.locals.user as { id: string; role: string };
    if (!isRecord(req.body) || !Array.isArray(req.body.memberIds)) {
      sendError(res, 400, "memberIds must be an array of student IDs");
      return;
    }
    const memberIds = Array.from(
      new Set(
        req.body.memberIds.filter(
          (memberId: unknown): memberId is string =>
            typeof memberId === "string" && memberId.length > 0,
        ),
      ),
    );
    if (memberIds.length === 0) {
      sendError(res, 400, "Select at least one student to add");
      return;
    }

    const team = await getTeamMemberContext(teamId, user.id);
    if (!team) {
      sendError(res, 404, "Team not found");
      return;
    }
    const isTeamMember = team.members.length > 0;
    if (!canManageTeamMembers(user, team) && !isTeamMember) {
      sendError(res, 403, "You do not have permission to add team members");
      return;
    }

    const eligibleMembers = await prisma.courseMembership.findMany({
      where: {
        courseId: team.courseId,
        userId: { in: memberIds },
        user: { role: "STUDENT" },
      },
      select: { userId: true },
    });
    const eligibleIds = new Set(eligibleMembers.map(({ userId }) => userId));
    if (memberIds.some((memberId) => !eligibleIds.has(memberId))) {
      sendError(
        res,
        400,
        "Only students enrolled in this course can join its team",
      );
      return;
    }

    const existingMemberships = await prisma.teamMember.findMany({
      where: {
        courseId: team.courseId,
        userId: { in: memberIds },
        teamId: { not: teamId },
      },
      select: { userId: true },
    });
    if (existingMemberships.length > 0) {
      res.status(409).json({
        error:
          "A selected student is already assigned to another team in this course",
        code: "STUDENT_ALREADY_IN_TEAM",
      });
      return;
    }

    await prisma.teamMember.createMany({
      data: memberIds.map((userId) => ({
        teamId,
        userId,
        courseId: team.courseId,
      })),
      skipDuplicates: true,
    });
    const members = await prisma.teamMember.findMany({
      where: { teamId },
      orderBy: { user: { name: "asc" } },
      select: {
        user: {
          select: {
            id: true,
            name: true,
            githubId: true,
            githubUsername: true,
            avatarUrl: true,
          },
        },
      },
    });
    res.json({
      members: members.map(({ user: member }) => presentMember(member)),
    });
  } catch (error) {
    next(error);
  }
});

teamsRouter.delete("/:teamId/members/:studentId", async (req, res, next) => {
  try {
    const teamId = getTeamId(res);
    const studentId = req.params.studentId;
    const user = res.locals.user as { id: string; role: string };
    if (typeof studentId !== "string") {
      sendError(res, 400, "Invalid student ID");
      return;
    }
    const team = await getTeamMemberContext(teamId, user.id);
    if (!team) {
      sendError(res, 404, "Team not found");
      return;
    }
    const canManage = canManageTeamMembers(user, team);
    if (!canManage && studentId !== user.id) {
      sendError(res, 403, "Team members can only remove themselves");
      return;
    }
    const result = await prisma.teamMember.deleteMany({
      where: { teamId, userId: studentId },
    });
    if (result.count === 0) {
      sendError(res, 404, "Team member not found");
      return;
    }
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

teamsRouter.get("/:teamId/readme", async (_req, res, next) => {
  try {
    const teamId = getTeamId(res);
    const team = await prisma.team.findUnique({
      where: { id: teamId },
      select: { readmeContent: true },
    });
    if (!team) {
      sendError(res, 404, "Team not found");
      return;
    }
    res.json({ teamId, readmeContent: team.readmeContent });
  } catch (error) {
    next(error);
  }
});

teamsRouter.get("/:teamId/contributions", async (_req, res, next) => {
  try {
    const teamId = getTeamId(res);
    const contributions = await prisma.contributionEvent.findMany({
      where: { teamId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 100,
      select: {
        id: true,
        eventType: true,
        externalId: true,
        metadata: true,
        astScore: true,
        astBreakdown: true,
        anomalyFlags: true,
        createdAt: true,
        user: { select: { id: true, name: true } },
      },
    });
    res.json({ teamId, contributions });
  } catch (error) {
    next(error);
  }
});

teamsRouter.get("/:teamId/heatmap", async (req, res, next) => {
  try {
    const teamId = getTeamId(res);
    const requestedDays = Number(req.query.days ?? 90);
    const days = Number.isInteger(requestedDays)
      ? Math.min(365, Math.max(7, requestedDays))
      : 90;
    const since = new Date();
    since.setUTCDate(since.getUTCDate() - days);
    const events = await prisma.contributionEvent.findMany({
      where: { teamId, createdAt: { gte: since }, eventType: "push" },
      orderBy: { createdAt: "asc" },
      select: { createdAt: true, astScore: true, astBreakdown: true },
    });
    const byDate = new Map<
      string,
      { count: number; score: number; breakdown: Record<string, number> }
    >();
    for (const event of events) {
      const date = event.createdAt.toISOString().slice(0, 10);
      const day = byDate.get(date) ?? {
        count: 0,
        score: 0,
        breakdown: {
          functions: 0,
          controlFlow: 0,
          typesClasses: 0,
          importsHandlers: 0,
        },
      };
      day.count += 1;
      day.score += event.astScore ?? 0;
      if (
        event.astBreakdown &&
        typeof event.astBreakdown === "object" &&
        !Array.isArray(event.astBreakdown)
      ) {
        for (const [key, value] of Object.entries(event.astBreakdown)) {
          if (typeof value === "number") {
            day.breakdown[key] = (day.breakdown[key] ?? 0) + value;
          }
        }
      }
      byDate.set(date, day);
    }
    res.json({
      teamId,
      days,
      heatmap: Array.from(byDate, ([date, value]) => ({ date, ...value })),
    });
  } catch (error) {
    next(error);
  }
});

teamsRouter.get("/:teamId/anomalies", async (_req, res, next) => {
  try {
    const teamId = getTeamId(res);
    const events = await prisma.contributionEvent.findMany({
      where: { teamId, anomalyFlags: { isEmpty: false } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 100,
      select: {
        id: true,
        eventType: true,
        createdAt: true,
        astScore: true,
        anomalyFlags: true,
        metadata: true,
      },
    });
    res.json({ teamId, anomalies: events });
  } catch (error) {
    next(error);
  }
});

teamsRouter.get("/:teamId/board", async (_req, res, next) => {
  try {
    const teamId = getTeamId(res);
    const columns = await prisma.boardColumn.findMany({
      where: { teamId },
      orderBy: { position: "asc" },
      include: {
        tasks: {
          orderBy: { position: "asc" },
          include: { assignee: { select: { id: true, name: true } } },
        },
      },
    });
    res.json({ teamId, columns });
  } catch (error) {
    next(error);
  }
});

teamsRouter.post("/:teamId/columns", async (req, res, next) => {
  try {
    const teamId = getTeamId(res);
    if (!isRecord(req.body)) {
      sendError(res, 400, "A JSON request body is required");
      return;
    }
    const title =
      typeof req.body.title === "string" ? req.body.title.trim() : "";
    if (!title || title.length > 80) {
      sendError(res, 400, "Column title must be between 1 and 80 characters");
      return;
    }

    const column = await prisma.$transaction(async (transaction) => {
      const currentPosition = await transaction.boardColumn.aggregate({
        where: { teamId },
        _max: { position: true },
      });
      return transaction.boardColumn.create({
        data: {
          teamId,
          title,
          position: (currentPosition._max.position ?? -1) + 1,
        },
        include: { tasks: true },
      });
    });
    res.status(201).json(column);
  } catch (error) {
    next(error);
  }
});

teamsRouter.patch("/:teamId/columns/:columnId/move", async (req, res, next) => {
  try {
    const teamId = getTeamId(res);
    const columnId = req.params.columnId;
    if (typeof columnId !== "string" || !isRecord(req.body)) {
      sendError(res, 400, "columnId and a JSON request body are required");
      return;
    }
    const position = req.body.position;
    if (
      typeof position !== "number" ||
      !Number.isInteger(position) ||
      position < 0
    ) {
      sendError(res, 400, "position must be a non-negative integer");
      return;
    }

    const result = await prisma.$transaction(async (transaction) => {
      const columns = await transaction.boardColumn.findMany({
        where: { teamId },
        orderBy: { position: "asc" },
        select: { id: true, position: true },
      });
      const fromIndex = columns.findIndex((column) => column.id === columnId);
      if (fromIndex === -1) {
        return {
          kind: "error" as const,
          error: "Board column not found",
          status: 404,
        };
      }
      if (position >= columns.length) {
        return {
          kind: "error" as const,
          error: "position is outside the board",
          status: 400,
        };
      }
      const reordered = [...columns];
      const [moved] = reordered.splice(fromIndex, 1);
      reordered.splice(position, 0, moved);

      const lowestPosition = Math.min(
        ...columns.map((column) => column.position),
      );
      const temporaryStart = lowestPosition - columns.length;
      for (const [index, column] of reordered.entries()) {
        await transaction.boardColumn.update({
          where: { id: column.id },
          data: { position: temporaryStart - index },
        });
      }
      for (const [index, column] of reordered.entries()) {
        await transaction.boardColumn.update({
          where: { id: column.id },
          data: { position: index },
        });
      }
      return { kind: "success" as const };
    });

    if (result.kind === "error") {
      sendError(res, result.status, result.error);
      return;
    }
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

teamsRouter.post("/:teamId/tasks", async (req, res, next) => {
  try {
    const teamId = getTeamId(res);
    if (!isRecord(req.body)) {
      sendError(res, 400, "A JSON request body is required");
      return;
    }
    const title =
      typeof req.body.title === "string" ? req.body.title.trim() : "";
    const columnId = req.body.columnId;
    const description = req.body.description;
    const assigneeId = req.body.assigneeId;
    const attachmentKey = req.body.attachmentKey;
    const requestedPosition = req.body.position;

    if (!title || title.length > 200) {
      sendError(res, 400, "Task title must be between 1 and 200 characters");
      return;
    }
    if (typeof columnId !== "string") {
      sendError(res, 400, "columnId is required");
      return;
    }
    if (
      description !== undefined &&
      description !== null &&
      typeof description !== "string"
    ) {
      sendError(res, 400, "description must be a string");
      return;
    }
    if (description && description.length > 20000) {
      sendError(res, 400, "description must be 20000 characters or fewer");
      return;
    }
    if (
      assigneeId !== undefined &&
      assigneeId !== null &&
      typeof assigneeId !== "string"
    ) {
      sendError(res, 400, "assigneeId must be a user ID");
      return;
    }
    if (
      attachmentKey !== undefined &&
      attachmentKey !== null &&
      !isTeamAttachmentKey(teamId, attachmentKey)
    ) {
      sendError(res, 400, "attachmentKey must belong to this team's files");
      return;
    }
    if (
      requestedPosition !== undefined &&
      (typeof requestedPosition !== "number" ||
        !Number.isInteger(requestedPosition) ||
        requestedPosition < 0)
    ) {
      sendError(res, 400, "position must be a non-negative integer");
      return;
    }

    const result = await prisma.$transaction(async (transaction) => {
      const column = await transaction.boardColumn.findFirst({
        where: { id: columnId, teamId },
        select: { id: true },
      });
      if (!column) {
        return {
          kind: "error" as const,
          error: "Board column not found",
          status: 404,
        };
      }

      if (typeof assigneeId === "string") {
        const membership = await transaction.teamMember.findUnique({
          where: { userId_teamId: { userId: assigneeId, teamId } },
          select: { userId: true },
        });
        if (!membership) {
          return {
            kind: "error" as const,
            error: "Assignee must be a member of this team",
            status: 400,
          };
        }
      }

      let position: number;
      if (requestedPosition === undefined) {
        const currentPosition = await transaction.task.aggregate({
          where: { columnId },
          _max: { position: true },
        });
        position = (currentPosition._max.position ?? -1) + 1;
      } else {
        position = requestedPosition;
      }

      const task = await transaction.task.create({
        data: {
          teamId,
          columnId,
          title,
          description: description ?? undefined,
          position,
          assigneeId: assigneeId ?? undefined,
          attachmentKey: attachmentKey ?? undefined,
        },
        include: { assignee: { select: { id: true, name: true } } },
      });
      return { kind: "success" as const, task };
    });

    if (result.kind === "error") {
      sendError(res, result.status, result.error);
      return;
    }
    res.status(201).json(result.task);
  } catch (error) {
    next(error);
  }
});

type ReorderColumnInput = {
  columnId: string;
  taskIds: string[];
};

function parseReorderColumns(
  value: unknown,
): { columns: ReorderColumnInput[] } | { error: string } {
  if (!Array.isArray(value) || value.length === 0 || value.length > 50) {
    return { error: "columns must be a non-empty array of up to 50 columns" };
  }

  const seenColumns = new Set<string>();
  const seenTasks = new Set<string>();
  const parsed: ReorderColumnInput[] = [];

  for (const item of value) {
    if (
      !isRecord(item) ||
      typeof item.columnId !== "string" ||
      !item.columnId.trim() ||
      !Array.isArray(item.taskIds)
    ) {
      return { error: "Each column entry must include columnId and taskIds" };
    }
    const columnId = item.columnId.trim();
    if (seenColumns.has(columnId)) {
      return { error: "Duplicate columnId values are not allowed" };
    }
    seenColumns.add(columnId);

    const taskIds: string[] = [];
    for (const rawTaskId of item.taskIds) {
      if (typeof rawTaskId !== "string" || !rawTaskId.trim()) {
        return { error: "taskIds must contain valid task ID strings" };
      }
      const taskId = rawTaskId.trim();
      if (seenTasks.has(taskId)) {
        return { error: "Duplicate taskId values are not allowed" };
      }
      if (seenTasks.size >= 1000) {
        return { error: "Cannot reorder more than 1000 tasks in one request" };
      }
      seenTasks.add(taskId);
      taskIds.push(taskId);
    }
    parsed.push({ columnId, taskIds });
  }

  return { columns: parsed };
}

teamsRouter.patch("/:teamId/tasks/reorder", async (req, res, next) => {
  try {
    const teamId = getTeamId(res);
    if (!isRecord(req.body)) {
      sendError(res, 400, "A JSON request body is required");
      return;
    }

    const parsed = parseReorderColumns(req.body.columns);
    if ("error" in parsed) {
      sendError(res, 400, parsed.error);
      return;
    }

    const requestedColumns = parsed.columns;
    const requestedColumnIds = requestedColumns.map(
      (column) => column.columnId,
    );
    const requestedTaskIds = requestedColumns.flatMap(
      (column) => column.taskIds,
    );
    const requestedColumnIdSet = new Set(requestedColumnIds);
    const requestedTaskIdSet = new Set(requestedTaskIds);

    const result = await prisma.$transaction(async (transaction) => {
      const existingColumns = await transaction.boardColumn.findMany({
        where: { teamId, id: { in: requestedColumnIds } },
        select: { id: true },
      });
      if (existingColumns.length !== requestedColumnIds.length) {
        return {
          kind: "error" as const,
          status: 404,
          error: "Board column not found",
        };
      }

      const existingRequestedTasks =
        requestedTaskIds.length === 0
          ? []
          : await transaction.task.findMany({
              where: { teamId, id: { in: requestedTaskIds } },
              select: { id: true, columnId: true, position: true },
            });
      if (existingRequestedTasks.length !== requestedTaskIds.length) {
        return {
          kind: "error" as const,
          status: 400,
          error:
            "One or more task IDs are invalid or do not belong to this team",
        };
      }

      const tasksInAffectedColumns = await transaction.task.findMany({
        where: { teamId, columnId: { in: requestedColumnIds } },
        select: { id: true, columnId: true, position: true },
      });

      const currentTaskById = new Map<
        string,
        { id: string; columnId: string; position: number }
      >();
      for (const task of tasksInAffectedColumns) {
        currentTaskById.set(task.id, task);
      }

      const allTasksBelongToAffectedColumns = existingRequestedTasks.every(
        (task) => requestedColumnIdSet.has(task.columnId),
      );
      const allAffectedColumnTasksIncluded =
        tasksInAffectedColumns.length === requestedTaskIds.length &&
        tasksInAffectedColumns.every((task) => requestedTaskIdSet.has(task.id));

      if (!allTasksBelongToAffectedColumns || !allAffectedColumnTasksIncluded) {
        return {
          kind: "error" as const,
          status: 409,
          error:
            "Task board state is out of date or incomplete. Refresh the board and try again.",
        };
      }

      for (const column of requestedColumns) {
        for (const [position, taskId] of column.taskIds.entries()) {
          const current = currentTaskById.get(taskId);
          if (
            !current ||
            current.columnId !== column.columnId ||
            current.position !== position
          ) {
            await transaction.task.update({
              where: { id: taskId },
              data: { columnId: column.columnId, position },
            });
          }
        }
      }

      const updatedColumns = await transaction.boardColumn.findMany({
        where: { teamId },
        orderBy: { position: "asc" },
        include: {
          tasks: {
            orderBy: { position: "asc" },
            include: { assignee: { select: { id: true, name: true } } },
          },
        },
      });

      return { kind: "success" as const, columns: updatedColumns };
    });

    if (result.kind === "error") {
      sendError(res, result.status, result.error);
      return;
    }
    res.json({ teamId, columns: result.columns });
  } catch (error) {
    next(error);
  }
});

teamsRouter.patch("/:teamId/tasks/:taskId/move", async (req, res, next) => {
  try {
    const teamId = getTeamId(res);
    const taskId = req.params.taskId;
    if (!isRecord(req.body)) {
      sendError(res, 400, "A JSON request body is required");
      return;
    }
    const { columnId, position } = req.body;
    if (typeof taskId !== "string" || typeof columnId !== "string") {
      sendError(res, 400, "taskId and columnId are required");
      return;
    }
    if (
      typeof position !== "number" ||
      !Number.isInteger(position) ||
      position < 0
    ) {
      sendError(res, 400, "position must be a non-negative integer");
      return;
    }

    const result = await prisma.$transaction(async (transaction) => {
      const task = await transaction.task.findFirst({
        where: { id: taskId, teamId },
        select: { id: true },
      });
      if (!task) {
        return { kind: "error" as const, error: "Task not found", status: 404 };
      }
      const column = await transaction.boardColumn.findFirst({
        where: { id: columnId, teamId },
        select: { id: true },
      });
      if (!column) {
        return {
          kind: "error" as const,
          error: "Board column not found",
          status: 404,
        };
      }
      return {
        kind: "success" as const,
        task: await transaction.task.update({
          where: { id: taskId },
          data: { columnId, position },
        }),
      };
    });

    if (result.kind === "error") {
      sendError(res, result.status, result.error);
      return;
    }
    res.json(result.task);
  } catch (error) {
    next(error);
  }
});

teamsRouter.delete("/:teamId/tasks/:taskId", async (req, res, next) => {
  try {
    const teamId = getTeamId(res);
    const taskId = req.params.taskId;
    if (typeof taskId !== "string") {
      sendError(res, 400, "Invalid task ID");
      return;
    }
    const result = await prisma.task.deleteMany({
      where: { id: taskId, teamId },
    });
    if (result.count === 0) {
      sendError(res, 404, "Task not found");
      return;
    }
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

teamsRouter.post("/:teamId/files/presign-upload", async (req, res, next) => {
  try {
    const teamId = getTeamId(res);
    if (!isRecord(req.body)) {
      sendError(res, 400, "A JSON request body is required");
      return;
    }
    const fileName = safeFileName(req.body.fileName);
    const contentType = req.body.contentType;
    if (!fileName || !isContentType(contentType)) {
      sendError(res, 400, "A valid fileName and contentType are required");
      return;
    }
    const normalizedType = normalizeAllowedAttachmentContentType(contentType);
    const sizeBytes = validateAttachmentSizeBytes(req.body.sizeBytes);
    const attachmentKey = `teams/${teamId}/${randomUUID()}-${fileName}`;
    const uploadUrl = await createAttachmentUploadUrl(
      attachmentKey,
      normalizedType,
      sizeBytes,
    );
    res.status(201).json({
      attachmentKey,
      uploadUrl,
      contentType: normalizedType,
      sizeBytes,
      expiresInSeconds: attachmentExpirySeconds,
    });
  } catch (error) {
    if (error instanceof ObjectStorageError) {
      res.status(error.status).json({ error: error.message, code: error.code });
      return;
    }
    next(error);
  }
});

teamsRouter.get("/:teamId/files/presign-download", async (req, res, next) => {
  try {
    const teamId = getTeamId(res);
    const attachmentKey = req.query.key;
    if (!isTeamAttachmentKey(teamId, attachmentKey)) {
      sendError(res, 400, "key must reference a file in this team's folder");
      return;
    }
    const downloadUrl = await createAttachmentDownloadUrl(attachmentKey);
    res.json({
      attachmentKey,
      downloadUrl,
      expiresInSeconds: attachmentExpirySeconds,
    });
  } catch (error) {
    if (error instanceof ObjectStorageError) {
      res.status(error.status).json({ error: error.message, code: error.code });
      return;
    }
    next(error);
  }
});

teamsRouter.get("/:teamId/showcase", async (_req, res, next) => {
  try {
    const team = await prisma.team.findUnique({
      where: { id: getTeamId(res) },
      select: showcaseSelect,
    });
    if (!team) {
      sendError(res, 404, "Team not found");
      return;
    }
    res.json(presentShowcase(team, res.locals.user as AuthUser));
  } catch (error) {
    next(error);
  }
});

teamsRouter.patch("/:teamId/showcase", async (req, res, next) => {
  try {
    const teamId = getTeamId(res);
    const user = res.locals.user as AuthUser;
    const body = req.body;
    if (!isRecord(body) || !["save", "approve", "withdraw"].includes(String(body.action))) {
      sendError(res, 400, "Choose save, approve, or withdraw");
      return;
    }
    const summary = body.showcaseSummary;
    const tags = body.showcaseTags;
    const demoUrl = body.demoUrl;
    let normalizedSummary: string | null | undefined;
    if (summary !== undefined) {
      if (summary === null) {
        normalizedSummary = null;
      } else if (
        typeof summary !== "string" ||
        summary.length > SHOWCASE_SUMMARY_MAX_LENGTH
      ) {
        sendError(
          res,
          400,
          `showcaseSummary must be at most ${SHOWCASE_SUMMARY_MAX_LENGTH} characters`,
        );
        return;
      } else {
        normalizedSummary = summary.trim() || null;
      }
    }
    if (
      tags !== undefined &&
      (!Array.isArray(tags) ||
        tags.length > 15 ||
        tags.some(
          (tag) => typeof tag !== "string" || !tag.trim() || tag.length > 40,
        ))
    ) {
      sendError(
        res,
        400,
        "showcaseTags must contain at most 15 tags of 40 characters or fewer",
      );
      return;
    }
    if (demoUrl !== undefined && demoUrl !== null) {
      if (typeof demoUrl !== "string" || demoUrl.length > 2048) {
        sendError(res, 400, "demoUrl must be a valid HTTP(S) URL");
        return;
      }
      let parsed: URL;
      try {
        parsed = new URL(demoUrl);
      } catch {
        sendError(res, 400, "demoUrl must be a valid HTTP(S) URL");
        return;
      }
      if (!["https:", "http:"].includes(parsed.protocol) || parsed.username || parsed.password) {
        sendError(res, 400, "demoUrl must be a valid HTTP(S) URL");
        return;
      }
    }

    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Team" WHERE id = ${teamId} FOR NO KEY UPDATE`;
      const team = await tx.team.findUnique({ where: { id: teamId }, select: showcaseSelect });
      if (!team) return { status: 404, error: "Team not found" };
      const current = presentShowcase(team, user);
      if (body.revision !== current.revision) {
        return { status: 409, error: "The showcase changed. Reload settings and review the draft." };
      }
      let data: Prisma.TeamUpdateInput;
      if (body.action === "save") {
        data = {
          showcaseSummary: normalizedSummary,
          showcaseTags: tags === undefined ? undefined : (tags as string[]).map((tag) => tag.trim()),
          demoUrl: demoUrl as string | null | undefined,
        };
      } else {
        if (!current.canEndorse && !current.canApprove) {
          return { status: 403, error: "Only the team lead or course faculty may approve the showcase" };
        }
        const approving = body.action === "approve";
        if (approving && containsShowcaseSecret(showcaseContent(team))) {
          return { status: 422, error: "The README or showcase metadata appears to contain a secret. Remove it before approving." };
        }
        let faculty = current.canEndorse ? (approving ? user.id : null) : team.showcaseEndorsedById;
        let lead = current.canApprove ? (approving ? user.id : null) : team.showcaseApprovedById;
        if (lead !== team.members[0]?.userId) lead = null;
        if (faculty && lead) {
          const instructor = await tx.user.findFirst({ where: {
            id: faculty,
            OR: [
              { role: "ADMIN" },
              { role: { in: ["FACULTY", "INSTRUCTOR"] }, OR: [
                { courses: { some: { id: team.courseId } } },
                { memberships: { some: { courseId: team.courseId } } },
              ] },
            ],
          }, select: { id: true } });
          if (!instructor) faculty = null;
        }
        data = {
          showcaseEndorsedById: faculty,
          showcaseApprovedById: lead,
          isPublishedToShowcase: Boolean(faculty && lead && faculty !== lead),
        };
      }
      const updated = await tx.team.update({ where: { id: teamId }, data, select: showcaseSelect });
      return { status: 200, body: presentShowcase(updated, user) };
    });
    res.status(result.status).json(result.body ?? { error: result.error });
  } catch (error) {
    next(error);
  }
});
