import { NextFunction, Request, Response } from "express";
import type { AuthUser } from "./auth";
import { prisma } from "./db";

type CourseAccessData = {
  ownerId: string;
  memberships: Array<{ userId: string }>;
};

type TeamAccessData = {
  course: CourseAccessData;
  members: Array<{ userId: string }>;
};

export function canAccessGlobalCourse(
  user: AuthUser,
  course: CourseAccessData,
): boolean {
  return (
    user.role === "ADMIN" ||
    (["FACULTY", "INSTRUCTOR"].includes(user.role) &&
      course.ownerId === user.id) ||
    course.memberships.length > 0
  );
}

export function canAccessPrivateTeam(
  user: AuthUser,
  team: TeamAccessData,
): boolean {
  return (
    user.role === "ADMIN" ||
    team.members.length > 0 ||
    (["FACULTY", "INSTRUCTOR"].includes(user.role) &&
      (team.course.ownerId === user.id || team.course.memberships.length > 0))
  );
}

export async function requireGlobalCourseScope(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const courseId = req.params.courseId;
  if (typeof courseId !== "string") {
    res.status(400).json({ error: "Invalid course ID" });
    return;
  }

  const user = res.locals.user as AuthUser;
  try {
    const course = await prisma.course.findUnique({
      where: { id: courseId },
      select: {
        ownerId: true,
        memberships: { where: { userId: user.id }, select: { userId: true } },
      },
    });
    if (!course) {
      res.status(404).json({ error: "Course not found" });
      return;
    }

    if (!canAccessGlobalCourse(user, course)) {
      res
        .status(403)
        .json({
          error: "You do not have access to this course's global scope",
        });
      return;
    }
    next();
  } catch (error) {
    next(error);
  }
}

export async function requirePrivateTeamScope(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const teamId = req.params.teamId;
  if (typeof teamId !== "string") {
    res.status(400).json({ error: "Invalid team ID" });
    return;
  }

  const user = res.locals.user as AuthUser;
  try {
    const team = await prisma.team.findUnique({
      where: { id: teamId },
      select: {
        id: true,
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
      res.status(404).json({ error: "Team not found" });
      return;
    }

    if (!canAccessPrivateTeam(user, team)) {
      res
        .status(403)
        .json({ error: "You do not have access to this private team" });
      return;
    }

    res.locals.teamId = team.id;
    next();
  } catch (error) {
    next(error);
  }
}
