import { randomBytes } from "node:crypto";
import { Router } from "express";
import { Prisma, Role } from "@prisma/client";
import { prisma } from "./db";
import { requireAuth, requireRole } from "./auth";
import { requireGlobalCourseScope } from "./scope-auth";
import { similarityRunLimiter } from "./similarity-rate-limit";
import { enqueueSimilarityRun, getSimilarityRun } from "./similarity-queue";
import { formTeams } from "./teams";
import { resolveGitHubAvatarUrl } from "./github-profile";

export const coursesRouter = Router();
coursesRouter.use(requireAuth);
coursesRouter.use("/:courseId/global", requireGlobalCourseScope);

function defaultBoardColumns() {
  return [
    { title: "To do", position: 0 },
    { title: "In progress", position: 1 },
    { title: "Done", position: 2 },
  ];
}

coursesRouter.get("/:courseId/global/teams", async (req, res, next) => {
  try {
    const courseId = req.params.courseId;
    if (typeof courseId !== "string") {
      res.status(400).json({ error: "Invalid course ID" });
      return;
    }
    const user = res.locals.user as { id: string; role: Role };
    const teams = await prisma.team.findMany({
      where: {
        courseId,
        ...(user.role === "STUDENT"
          ? { members: { some: { userId: user.id } } }
          : {}),
      },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        githubRepoUrl: true,
        members: { select: { user: { select: { id: true, name: true } } } },
        _count: { select: { tasks: true, contributionEvents: true } },
      },
    });

    res.json({ teams });
  } catch (error) {
    next(error);
  }
});

coursesRouter.get("/:courseId/members", async (req, res, next) => {
  try {
    const courseId = req.params.courseId;
    if (typeof courseId !== "string") {
      res.status(400).json({ error: "Invalid course ID" });
      return;
    }
    const user = res.locals.user as { id: string; role: Role };
    const course = await prisma.course.findUnique({
      where: { id: courseId },
      select: {
        ownerId: true,
        joinCode: true,
        joinCodeEnabled: true,
        joinCodeExpiresAt: true,
        memberships: {
          select: {
            user: {
              select: {
                id: true,
                name: true,
                role: true,
                githubId: true,
                githubUsername: true,
                avatarUrl: true,
              },
            },
          },
        },
      },
    });
    if (!course) {
      res.status(404).json({ error: "Course not found" });
      return;
    }

    const isEnrolled = course.memberships.some(
      ({ user: member }) => member.id === user.id,
    );
    const hasGlobalCourseAccess =
      user.role === "ADMIN" || course.ownerId === user.id || isEnrolled;
    const isFacultyRole =
      user.role === "ADMIN" ||
      user.role === "FACULTY" ||
      user.role === "INSTRUCTOR";
    const canManageTeams =
      user.role === "ADMIN" ||
      course.ownerId === user.id ||
      ((user.role === "FACULTY" || user.role === "INSTRUCTOR") && isEnrolled);
    const canEvaluate = isFacultyRole && hasGlobalCourseAccess;
    const canViewSimilarity = canEvaluate;
    const canCreateTeams =
      canManageTeams || (user.role === "STUDENT" && isEnrolled);
    if (!canCreateTeams) {
      res.status(403).json({ error: "You do not have access to this course" });
      return;
    }

    const requestedTeamId = req.query.teamId;
    if (
      requestedTeamId !== undefined &&
      (typeof requestedTeamId !== "string" || !requestedTeamId)
    ) {
      res
        .status(400)
        .json({ error: "teamId must be a single non-empty team ID" });
      return;
    }

    let excludedMemberIds = new Set<string>();
    if (typeof requestedTeamId === "string") {
      const team = await prisma.team.findUnique({
        where: { id: requestedTeamId },
        select: {
          courseId: true,
          members: { where: { userId: user.id }, select: { userId: true } },
        },
      });
      if (!team || team.courseId !== courseId) {
        res.status(404).json({ error: "Team not found in this course" });
        return;
      }

      const canViewTeamRoster = canManageTeams || team.members.length > 0;
      if (!canViewTeamRoster) {
        res
          .status(403)
          .json({ error: "You do not have access to this team's membership" });
        return;
      }

      const teamMembers = await prisma.teamMember.findMany({
        where: { team: { courseId } },
        select: { userId: true },
      });
      excludedMemberIds = new Set(teamMembers.map(({ userId }) => userId));
    } else {
      const teamMembers = await prisma.teamMember.findMany({
        where: { team: { courseId } },
        select: { userId: true },
      });
      excludedMemberIds = new Set(teamMembers.map(({ userId }) => userId));
    }

    const enrolledStudents = course.memberships
      .map(({ user: member }) => member)
      .filter((member) => member.role === "STUDENT")
      .sort((left, right) => left.name.localeCompare(right.name));
    const students = enrolledStudents
      .filter((member) => !excludedMemberIds.has(member.id))
      .map(({ githubId, avatarUrl, ...member }) => ({
        ...member,
        avatarUrl: resolveGitHubAvatarUrl(githubId, avatarUrl),
      }));
    res.json({
      students,
      enrolledStudentCount: enrolledStudents.length,
      canManageTeams,
      canCreateTeams,
      canEvaluate,
      canViewSimilarity,
      currentUserRole: user.role,
      courseRole: canEvaluate ? user.role : "STUDENT",
      ...(user.role === "ADMIN" || course.ownerId === user.id ? {
        joinCodeEnabled: course.joinCodeEnabled,
        joinCodeExpiresAt: course.joinCodeExpiresAt,
        assignmentStudents: enrolledStudents.map(({ id, name }) => ({ id, name })),
      } : canEvaluate ? { assignmentStudents: enrolledStudents.map(({ id, name }) => ({ id, name })) } : {}),
      joinCode:
        user.role === "ADMIN" || course.ownerId === user.id
          ? course.joinCode
          : null,
    });
  } catch (error) {
    next(error);
  }
});

coursesRouter.post("/:courseId/teams", async (req, res, next) => {
  try {
    const courseId = req.params.courseId;
    if (typeof courseId !== "string") {
      res.status(400).json({ error: "Invalid course ID" });
      return;
    }
    const name = typeof req.body.name === "string" ? req.body.name.trim() : "";
    const description =
      typeof req.body.description === "string"
        ? req.body.description.trim()
        : "";
    const memberIds: string[] = Array.isArray(req.body.memberIds)
      ? Array.from(
          new Set(
            req.body.memberIds.filter(
              (id: unknown): id is string => typeof id === "string",
            ),
          ),
        )
      : [];
    if (!name || name.length > 120) {
      res
        .status(400)
        .json({ error: "Team name must be between 1 and 120 characters" });
      return;
    }
    if (description.length > 2000) {
      res
        .status(400)
        .json({ error: "Team description must be 2000 characters or fewer" });
      return;
    }

    const user = res.locals.user as { id: string; role: Role };
    const course = await prisma.course.findUnique({
      where: { id: courseId },
      select: {
        ownerId: true,
        memberships: {
          select: { userId: true, user: { select: { role: true } } },
        },
      },
    });
    if (!course) {
      res.status(404).json({ error: "Course not found" });
      return;
    }

    const isEnrolled = course.memberships.some(
      ({ userId }) => userId === user.id,
    );
    const canManageTeams =
      user.role === "ADMIN" ||
      course.ownerId === user.id ||
      ((user.role === "FACULTY" || user.role === "INSTRUCTOR") && isEnrolled);
    const canCreateTeams =
      canManageTeams || (user.role === "STUDENT" && isEnrolled);
    if (!canCreateTeams) {
      res
        .status(403)
        .json({
          error: "You do not have permission to create teams in this course",
        });
      return;
    }

    const courseStudentIds = new Set<string>(
      course.memberships
        .filter(({ user: member }) => member.role === "STUDENT")
        .map(({ userId }) => userId),
    );
    const selectedIds: string[] =
      user.role === "STUDENT"
        ? Array.from(new Set([user.id, ...memberIds]))
        : memberIds;
    const invalidMemberIds = selectedIds.filter(
      (memberId) => !courseStudentIds.has(memberId),
    );
    if (invalidMemberIds.length > 0) {
      res
        .status(400)
        .json({ error: "Every selected member must be an enrolled student" });
      return;
    }

    const existingMemberships = await prisma.teamMember.findMany({
      where: {
        courseId,
        userId: { in: selectedIds },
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

    const existing = await prisma.team.findUnique({
      where: { courseId_name: { courseId, name } },
      select: { id: true },
    });
    if (existing) {
      res
        .status(409)
        .json({ error: "A team with this name already exists in the course" });
      return;
    }

    const team = await prisma.$transaction(async (transaction) => {
      return transaction.team.create({
        data: {
          courseId,
          name,
          description: description || null,
          members: {
            create: selectedIds.map((memberId) => ({
              course: { connect: { id: courseId } },
              user: { connect: { id: memberId } },
            })),
          },
          boardColumns: {
            create: defaultBoardColumns(),
          },
        },
        select: {
          id: true,
          name: true,
          description: true,
          courseId: true,
        },
      });
    });
    const persistedTeam = await prisma.team.findUnique({
      where: { id: team.id },
      select: {
        members: { select: { user: { select: { id: true, name: true } } } },
      },
    });

    res.status(201).json({
      team: {
        id: team.id,
        name: team.name,
        description: team.description,
        courseId: team.courseId,
        members: persistedTeam?.members.map(({ user: member }) => member) ?? [],
      },
    });
  } catch (error) {
    next(error);
  }
});

coursesRouter.get(
  "/:courseId/global/similarity",
  requireRole("ADMIN", "FACULTY", "INSTRUCTOR"),
  async (req, res, next) => {
    try {
      const courseId = req.params.courseId;
      if (typeof courseId !== "string") {
        res.status(400).json({ error: "Invalid course ID" });
        return;
      }
      const reports = await prisma.similarityReport.findMany({
        where: { courseId },
        orderBy: [{ createdAt: "desc" }, { readmeScore: "desc" }],
        include: {
          teamA: { select: { id: true, name: true } },
          teamB: { select: { id: true, name: true } },
        },
      });
      res.json({ courseId, reports });
    } catch (error) {
      next(error);
    }
  },
);

coursesRouter.get("/", async (_req, res, next) => {
  try {
    const user = res.locals.user as { id: string; role: Role };
    const where =
      user.role === "ADMIN"
        ? {}
        : user.role === "STUDENT"
          ? { memberships: { some: { userId: user.id } } }
          : {
              OR: [
                { ownerId: user.id },
                { memberships: { some: { userId: user.id } } },
              ],
            };
    const courses = await prisma.course.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 100,
      select: {
        id: true,
        name: true,
        joinCode: true,
        joinCodeEnabled: true,
        joinCodeExpiresAt: true,
        ownerId: true,
        createdAt: true,
        _count: { select: { memberships: true } },
        teams: {
          ...(user.role === "STUDENT"
            ? { where: { members: { some: { userId: user.id } } } }
            : {}),
          orderBy: { name: "asc" },
          select: {
            id: true,
            name: true,
            githubRepoUrl: true,
            _count: {
              select: { members: true, tasks: true, contributionEvents: true },
            },
          },
        },
      },
    });
    const courseIds = courses.map((course) => course.id);
    const activities = courseIds.length
      ? await prisma.contributionEvent.findMany({
          where: {
            team: {
              courseId: { in: courseIds },
              ...(user.role === "STUDENT"
                ? { members: { some: { userId: user.id } } }
                : {}),
            },
          },
          orderBy: { createdAt: "desc" },
          take: 8,
          select: {
            id: true,
            eventType: true,
            createdAt: true,
            user: { select: { id: true, name: true } },
            team: { select: { id: true, name: true, courseId: true } },
          },
        })
      : [];
    const courseNames = new Map(
      courses.map((course) => [course.id, course.name]),
    );

    res.json({
      courses: courses.map((course) => ({
        id: course.id,
        name: course.name,
        createdAt: course.createdAt,
        isOwner: user.role === "ADMIN" || course.ownerId === user.id,
        canEvaluate:
          user.role === "ADMIN" ||
          user.role === "FACULTY" ||
          user.role === "INSTRUCTOR",
        joinCode:
          user.role === "ADMIN" || course.ownerId === user.id
            ? course.joinCode
            : null,
        joinCodeEnabled: user.role === "ADMIN" || course.ownerId === user.id
          ? course.joinCodeEnabled : null,
        joinCodeExpiresAt: user.role === "ADMIN" || course.ownerId === user.id
          ? course.joinCodeExpiresAt : null,
        memberCount: course._count.memberships,
        teams: course.teams.map((team) => ({
          id: team.id,
          name: team.name,
          repoUrl: team.githubRepoUrl,
          memberCount: team._count.members,
          taskCount: team._count.tasks,
          contributionCount: team._count.contributionEvents,
        })),
      })),
      recentActivities: activities.map((activity) => ({
        ...activity,
        courseName: courseNames.get(activity.team.courseId) ?? "Course",
      })),
    });
  } catch (error) {
    next(error);
  }
});

coursesRouter.post(
  "/:courseId/global/similarity/run",
  requireRole("ADMIN", "FACULTY", "INSTRUCTOR"),
  similarityRunLimiter,
  async (req, res, next) => {
    try {
      const courseId = req.params.courseId;
      if (typeof courseId !== "string") {
        res.status(400).json({ error: "Invalid course ID" });
        return;
      }
      const user = res.locals.user as { id: string };
      const jobId = await enqueueSimilarityRun(courseId, user.id);
      res.status(202).json({ courseId, jobId, status: "queued" });
    } catch (error) {
      next(error);
    }
  },
);

coursesRouter.get(
  "/:courseId/global/similarity/runs/:jobId",
  requireRole("ADMIN", "FACULTY", "INSTRUCTOR"),
  async (req, res, next) => {
    try {
      const run = await getSimilarityRun(String(req.params.courseId), String(req.params.jobId));
      res.setHeader("Cache-Control", "no-store");
      if (!run) {
        res.status(404).json({ error: "Similarity run not found" });
        return;
      }
      res.json(run);
    } catch (error) {
      next(error);
    }
  },
);

coursesRouter.patch(
  "/:courseId/join-code",
  requireRole("ADMIN", "FACULTY", "INSTRUCTOR"),
  async (req, res, next) => {
    try {
      const user = res.locals.user as { id: string; role: Role };
      const { rotate, enabled, expiresInDays } = req.body ?? {};
      if ((rotate !== undefined && typeof rotate !== "boolean") ||
          (enabled !== undefined && typeof enabled !== "boolean") ||
          (expiresInDays !== undefined && (!Number.isInteger(expiresInDays) || expiresInDays < 1 || expiresInDays > 365)) ||
          (!rotate && enabled === undefined && expiresInDays === undefined)) {
        res.status(400).json({ error: "Provide rotate, enabled, or an expiry of 1 to 365 days" });
        return;
      }
      const id = String(req.params.courseId);
      const course = await prisma.course.findUnique({ where: { id }, select: { ownerId: true } });
      if (!course || (user.role !== "ADMIN" && course.ownerId !== user.id)) {
        res.status(course ? 403 : 404).json({ error: course ? "Only the course owner or an admin can manage join codes" : "Course not found" });
        return;
      }
      const updated = await prisma.course.update({
        where: { id, ...(user.role !== "ADMIN" ? { ownerId: user.id } : {}) },
        data: {
          ...(rotate ? { joinCode: randomBytes(12).toString("hex").toUpperCase() } : {}),
          joinCodeEnabled: enabled,
          ...(rotate || expiresInDays ? { joinCodeExpiresAt: new Date(Date.now() + (expiresInDays ?? 30) * 86_400_000) } : {}),
        },
        select: { joinCode: true, joinCodeEnabled: true, joinCodeExpiresAt: true },
      });
      res.json(updated);
    } catch (error) {
      next(error);
    }
  },
);

coursesRouter.post(
  "/",
  requireRole("ADMIN", "FACULTY", "INSTRUCTOR"),
  async (req, res, next) => {
    try {
      const name =
        typeof req.body.name === "string" ? req.body.name.trim() : "";
      if (!name || name.length > 120) {
        res
          .status(400)
          .json({ error: "Course name must be between 1 and 120 characters" });
        return;
      }
      const user = res.locals.user as { id: string };
      const course = await prisma.course.create({
        data: {
          name,
          joinCode: randomBytes(12).toString("hex").toUpperCase(),
          ownerId: user.id,
        },
      });
      res.status(201).json(course);
    } catch (error) {
      next(error);
    }
  },
);

coursesRouter.post(
  "/join",
  requireRole("ADMIN", "FACULTY", "INSTRUCTOR", "STUDENT"),
  async (req, res, next) => {
    try {
      const joinCode =
        typeof req.body.joinCode === "string"
          ? req.body.joinCode.trim().toUpperCase()
          : "";
      const user = res.locals.user as { id: string; role: Role };
      const course = joinCode.length > 64 || !joinCode ? null : await prisma.$transaction(async (transaction) => {
        const [available] = await transaction.$queryRaw<{ id: string; name: string }[]>`
          SELECT id, name FROM "Course" WHERE "joinCode" = ${joinCode} AND "joinCodeEnabled"
          AND ("joinCodeExpiresAt" IS NULL OR "joinCodeExpiresAt" > CURRENT_TIMESTAMP)
          FOR SHARE
        `;
        if (!available) return null;
        await transaction.courseMembership.upsert({
          where: { userId_courseId: { userId: user.id, courseId: available.id } },
          create: { userId: user.id, courseId: available.id },
          update: {},
        });
        return available;
      });
      if (!course) {
        res.status(404).json({ error: "Course not found" });
        return;
      }
      res.status(200).json({ courseId: course.id, name: course.name });
    } catch (error) {
      next(error);
    }
  },
);

coursesRouter.post(
  "/:courseId/teams/form",
  requireRole("ADMIN", "FACULTY", "INSTRUCTOR"),
  async (req, res, next) => {
    try {
      const parsedTeamSize = Number(req.body.teamSize ?? 4);
      if (
        !Number.isInteger(parsedTeamSize) ||
        parsedTeamSize < 1 ||
        parsedTeamSize > 20
      ) {
        res
          .status(400)
          .json({ error: "teamSize must be an integer between 1 and 20" });
        return;
      }

      const courseId = req.params.courseId;
      if (typeof courseId !== "string") {
        res.status(400).json({ error: "Invalid course ID" });
        return;
      }
      const user = res.locals.user as { id: string; role: Role };
      const course = await prisma.course.findUnique({
        where: { id: courseId },
        include: {
          memberships: {
            select: { userId: true, user: { select: { role: true } } },
          },
        },
      });
      if (!course) {
        res.status(404).json({ error: "Course not found" });
        return;
      }
      if (user.role !== "ADMIN" && course.ownerId !== user.id) {
        res
          .status(403)
          .json({ error: "Only the course owner or an admin can form teams" });
        return;
      }

      const studentIds = course.memberships
        .filter((member) => member.user.role === "STUDENT")
        .map((member) => member.userId);
      if (studentIds.length === 0) {
        res
          .status(400)
          .json({
            error:
              "Cannot form teams because this course has no enrolled students",
          });
        return;
      }

      const teams = formTeams(studentIds, parsedTeamSize);
      let formed: boolean;
      try {
        formed = await prisma.$transaction(async (transaction) => {
          const existingTeam = await transaction.team.findFirst({
            where: { courseId },
            select: { id: true },
          });
          if (existingTeam) {
            return false;
          }

          for (const [index, memberIds] of teams.entries()) {
            await transaction.team.create({
              data: {
                courseId,
                name: `Team ${index + 1}`,
                members: {
                  create: memberIds.map((userId) => ({
                    course: { connect: { id: courseId } },
                    user: { connect: { id: userId } },
                  })),
                },
                boardColumns: {
                  create: defaultBoardColumns(),
                },
              },
            });
          }
          return true;
        });
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2002"
        ) {
          res
            .status(409)
            .json({
              error:
                "Teams already exist for this course; existing teams were preserved",
            });
          return;
        }
        throw error;
      }
      if (!formed) {
        res
          .status(409)
          .json({
            error:
              "Teams already exist for this course; existing teams were preserved",
          });
        return;
      }
      res
        .status(200)
        .json({
          teams: teams.map((members, index) => ({
            name: `Team ${index + 1}`,
            members,
          })),
        });
    } catch (error) {
      next(error);
    }
  },
);
