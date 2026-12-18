import { randomUUID } from "node:crypto";
import { Prisma, SubmissionStatus } from "@prisma/client";
import { Router, type Request, type Response, type NextFunction } from "express";
import { requireAuth, requireRole, type AuthUser } from "./auth";
import { prisma } from "./db";
import { requireGlobalCourseScope } from "./scope-auth";
import {
  createAttachmentDownloadUrl, createAttachmentUploadUrl, inspectUpload, isObjectStorageConfigured,
  normalizeAllowedAttachmentContentType, ObjectStorageError, trackUpload, validateAttachmentSizeBytes,
} from "./storage";

export const projectsRouter = Router();
const root = "/:courseId/projects";
const assignments = `${root}/assignments/:assignmentId`;
const staffOnly = requireRole("ADMIN", "FACULTY", "INSTRUCTOR");
projectsRouter.use(root, requireAuth, requireGlobalCourseScope);

class ProjectError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

function handle(fn: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    void fn(req, res).catch((error: unknown) => {
      if (error instanceof ProjectError || error instanceof ObjectStorageError) {
        res.status(error.status).json({ error: error.message });
      } else if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        res.status(409).json({ error: "This assignment or file already exists" });
      } else {
        next(error);
      }
    });
  };
}

function text(value: unknown, maximum: number, required = false): string | null {
  if ((value === undefined || value === null || value === "") && !required) return null;
  if (typeof value !== "string" || value.length > maximum || (required && !value.trim())) {
    throw new ProjectError(400, `Expected ${required ? "nonempty " : ""}text up to ${maximum} characters`);
  }
  return value.trim() || null;
}

function date(value: unknown) {
  if (value === undefined || value === null || value === "") return null;
  const result = new Date(typeof value === "string" ? value : NaN);
  if (!Number.isFinite(result.getTime())) throw new ProjectError(400, "Provide a valid date and time");
  return result;
}

function assignedTo(user: AuthUser): Prisma.ProjectAssignmentWhereInput {
  return user.role === "STUDENT" ? { OR: [
    { studentId: user.id }, { team: { members: { some: { userId: user.id } } } },
  ] } : {};
}

const fileFields = { id: true, fileName: true, contentType: true, sizeBytes: true } satisfies Prisma.SubmissionFileSelect;
const submissionDetails = {
  files: { select: fileFields }, submittedBy: { select: { name: true } },
} satisfies Prisma.SubmissionInclude;

async function findAssignment(db: Prisma.TransactionClient, req: Request, user: AuthUser) {
  const assignment = await db.projectAssignment.findFirst({
    where: { id: String(req.params.assignmentId), project: { courseId: String(req.params.courseId),
      ...(user.role === "STUDENT" ? { status: { not: "DRAFT" } } : {}),
    }, ...assignedTo(user) },
    include: { project: true },
  });
  if (!assignment) throw new ProjectError(404, "Assignment not found");
  return assignment;
}

function requireOpen(assignment: Awaited<ReturnType<typeof findAssignment>>, user: AuthUser) {
  const { project } = assignment;
  const now = Date.now();
  const deadline = assignment.deadlineOverrideAt ?? project.deadlineAt;
  if (user.role !== "STUDENT") throw new ProjectError(403, "Only assigned students may submit work");
  if ((project.status !== "ACTIVE" && project.status !== "IN_PROGRESS") ||
      (project.startsAt && project.startsAt.getTime() > now) ||
      (!project.allowLateSubmissions && deadline && deadline.getTime() < now) ||
      (!project.allowResubmissions && assignment.nextVersion > 1)) {
    throw new ProjectError(409, "The assignment is closed to new submissions");
  }
}

projectsRouter.get(root, handle(async (req, res) => {
  const user = res.locals.user as AuthUser;
  const filter = assignedTo(user);
  const projects = await prisma.project.findMany({
    where: { courseId: String(req.params.courseId), ...(user.role === "STUDENT" ? {
      status: { not: "DRAFT" }, assignments: { some: filter },
    } : {}) },
    orderBy: { createdAt: "desc" },
    include: { assignments: { where: filter, include: {
      team: { select: { id: true, name: true } }, student: { select: { id: true, name: true } },
      submissions: { orderBy: { version: "desc" }, include: submissionDetails },
    } } },
  });
  res.json({ projects, uploadsEnabled: isObjectStorageConfigured(), currentUserId: user.id });
}));

projectsRouter.post(root, staffOnly, handle(async (req, res) => {
  const user = res.locals.user as AuthUser;
  const body = req.body ?? {};
  const startsAt = date(body.startsAt);
  const deadlineAt = date(body.deadlineAt);
  if ((startsAt && deadlineAt && startsAt >= deadlineAt) ||
      [body.allowResubmissions, body.allowLateSubmissions].some((value) => value !== undefined && typeof value !== "boolean")) {
    throw new ProjectError(400, "Invalid project dates or submission policy");
  }
  const project = await prisma.project.create({ data: {
    courseId: String(req.params.courseId), createdById: user.id,
    title: text(body.title, 120, true)!, description: text(body.description, 6000, true)!,
    objectives: text(body.objectives, 3000), submissionInstructions: text(body.submissionInstructions, 3000),
    startsAt, deadlineAt, status: "ACTIVE",
    allowResubmissions: body.allowResubmissions, allowLateSubmissions: body.allowLateSubmissions,
  } });
  res.status(201).json({ project });
}));

projectsRouter.post(`${root}/:projectId/assignments`, staffOnly, handle(async (req, res) => {
  const courseId = String(req.params.courseId);
  const projectId = String(req.params.projectId);
  const teamId = text(req.body?.teamId, 128);
  const studentId = text(req.body?.studentId, 128);
  if (Boolean(teamId) === Boolean(studentId)) throw new ProjectError(400, "Choose one team or one student");
  const assignment = await prisma.$transaction(async (tx) => {
    const project = await tx.project.findFirst({ where: { id: projectId, courseId }, select: { id: true } });
    if (!project) throw new ProjectError(404, "Project not found");
    const eligible = teamId
      ? await tx.team.findFirst({ where: { id: teamId, courseId }, select: { id: true } })
      : await tx.courseMembership.findFirst({ where: { courseId, userId: studentId!, user: { role: "STUDENT" } }, select: { userId: true } });
    if (!eligible) throw new ProjectError(400, "Assign only an enrolled student or a team in this course");
    return tx.projectAssignment.create({ data: { projectId, studentId, teamId, deadlineOverrideAt: date(req.body?.deadlineOverrideAt) } });
  });
  res.status(201).json({ assignment });
}));

function uploadPrefix(assignmentId: string, userId: string) {
  return `submissions/${assignmentId}/${userId}/`;
}

projectsRouter.post(`${assignments}/files/presign-upload`, handle(async (req, res) => {
  const user = res.locals.user as AuthUser;
  const assignment = await findAssignment(prisma, req, user);
  requireOpen(assignment, user);
  const filename = text(req.body?.fileName, 180, true)!.replace(/[^a-zA-Z0-9._-]/g, "_");
  const contentType = normalizeAllowedAttachmentContentType(req.body?.contentType);
  const sizeBytes = validateAttachmentSizeBytes(req.body?.sizeBytes);
  if (!assignment.project.allowedMimeTypes.includes(contentType) || sizeBytes > assignment.project.maxFileSizeBytes) {
    throw new ProjectError(400, "File type or size exceeds the project's upload limits");
  }
  const objectKey = `${uploadPrefix(assignment.id, user.id)}${randomUUID()}-${filename}`;
  const uploadUrl = await createAttachmentUploadUrl(objectKey, contentType, sizeBytes, true);
  await trackUpload(objectKey);
  res.status(201).json({ objectKey, uploadUrl, contentType, headers: { "If-None-Match": "*" } });
}));

projectsRouter.post(`${assignments}/submissions`, handle(async (req, res) => {
  const user = res.locals.user as AuthUser;
  const assignment = await findAssignment(prisma, req, user);
  requireOpen(assignment, user);
  const description = text(req.body?.description, 6000);
  const repositoryUrl = text(req.body?.repositoryUrl, 2048);
  if (repositoryUrl) {
    let parsed: URL;
    try { parsed = new URL(repositoryUrl); } catch { throw new ProjectError(400, "Provide a valid HTTPS repository URL"); }
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) throw new ProjectError(400, "Provide a valid HTTPS repository URL");
  }
  const keys: unknown = req.body?.objectKeys ?? [];
  const prefix = uploadPrefix(assignment.id, user.id);
  if (!Array.isArray(keys) || keys.length > Math.min(assignment.project.maxFiles, 20) || new Set(keys).size !== keys.length ||
      keys.some((key) => typeof key !== "string" || !key.startsWith(prefix) || !/^[a-f0-9-]{36}-[a-zA-Z0-9._-]{1,180}$/.test(key.slice(prefix.length)))) {
    throw new ProjectError(400, "Provide unique files uploaded for this assignment");
  }
  if (!description && !repositoryUrl && !keys.length) throw new ProjectError(400, "Add submission notes, a repository, or a file");
  const files = await Promise.all((keys as string[]).map(async (objectKey) => {
    const file = await inspectUpload(objectKey);
    if (!assignment.project.allowedMimeTypes.includes(file.contentType) || file.sizeBytes > assignment.project.maxFileSizeBytes) {
      throw new ProjectError(400, "Uploaded file is outside the project limits");
    }
    return { ...file, objectKey, fileName: objectKey.slice(prefix.length + 37) };
  }));
  const submission = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "ProjectAssignment" WHERE id = ${assignment.id} FOR NO KEY UPDATE`;
    const current = await findAssignment(tx, req, user);
    requireOpen(current, user);
    if (files.length) {
      const claimed = await tx.objectDeletion.deleteMany({ where: {
        objectKey: { in: files.map((file) => file.objectKey) }, deleteAfter: { gt: new Date(Date.now() + 60_000) },
      } });
      if (claimed.count !== files.length) throw new ProjectError(409, "Upload expired or was already submitted");
    }
    await tx.projectAssignment.update({ where: { id: current.id }, data: { nextVersion: { increment: 1 } } });
    return tx.submission.create({ data: {
      assignmentId: current.id, version: current.nextVersion, submittedById: user.id,
      description, repositoryUrl, files: { create: files },
    }, include: submissionDetails });
  });
  res.status(201).json({ submission });
}));

const submissionRoute = `${assignments}/submissions/:submissionId`;

projectsRouter.get(`${submissionRoute}/files/:fileId`, handle(async (req, res) => {
  const assignment = await findAssignment(prisma, req, res.locals.user as AuthUser);
  const file = await prisma.submissionFile.findFirst({ where: {
    id: String(req.params.fileId), submission: { id: String(req.params.submissionId), assignmentId: assignment.id },
  } });
  if (!file) throw new ProjectError(404, "File not found");
  res.json({ downloadUrl: await createAttachmentDownloadUrl(file.objectKey) });
}));

projectsRouter.patch(submissionRoute, staffOnly, handle(async (req, res) => {
  const user = res.locals.user as AuthUser;
  const assignment = await findAssignment(prisma, req, user);
  const status = req.body?.status as SubmissionStatus;
  if (!Object.values(SubmissionStatus).includes(status) || status === "SUBMITTED") {
    throw new ProjectError(400, "Choose a valid review status");
  }
  const reviewed = await prisma.submission.updateMany({
    where: { id: String(req.params.submissionId), assignmentId: assignment.id },
    data: { status, reviewerId: user.id, reviewedAt: new Date(), reviewComment: text(req.body?.reviewComment, 6000) },
  });
  if (!reviewed.count) throw new ProjectError(404, "Submission not found");
  res.status(204).end();
}));

projectsRouter.delete(submissionRoute, handle(async (req, res) => {
  const user = res.locals.user as AuthUser;
  const assignment = await findAssignment(prisma, req, user);
  const removed = await prisma.submission.deleteMany({ where: {
    id: String(req.params.submissionId), assignmentId: assignment.id,
    ...(user.role === "STUDENT" ? { submittedById: user.id, status: "SUBMITTED" } : {}),
  } });
  if (!removed.count) throw new ProjectError(404, "Submission is unavailable for deletion");
  res.status(204).end();
}));
