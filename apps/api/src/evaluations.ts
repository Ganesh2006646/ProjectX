import { Prisma } from "@prisma/client";
import PDFDocument from "pdfkit";
import { Router } from "express";
import { requireAuth, requireRole } from "./auth";
import { analyzerPost } from "./analyzer-client";
import { prisma } from "./db";
import { resolveRepositoryAccess } from "./github-access";
import { parseAndNormalizeGitHubRepoUrl } from "./github-repo";
import {
  requireGlobalCourseScope,
  requirePrivateTeamScope,
} from "./scope-auth";

type CriterionInput = {
  id?: string;
  title: string;
  description: string;
  maxPoints: number;
  weight: number;
};

type AuditResult = {
  realityScore: number;
  verifiedClaims: Array<{ claim: string; evidence: string }>;
  unverifiedClaims: Array<{ claim: string; evidence: string }>;
  summary: string;
  modelUsed: string;
};

type VivaResult = {
  questions: Array<{
    question: string;
    expectedAnswer: string;
    difficulty: string;
    fileRef: string | null;
    reasoning: string;
  }>;
  modelUsed: string;
};

type AuthoredFile = { path: string; diff: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    (error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002") ||
    (isRecord(error) && error.code === "P2002")
  );
}

async function saveRubricEvaluationAtomic(input: {
  courseId: string;
  teamId: string;
  studentId: string | null;
  scores: Prisma.InputJsonObject;
  totalScore: number;
  feedback: string | null;
  evaluatorId: string;
  expectedCriteria: Array<{ id: string; maxPoints: number; weight: number }>;
}) {
  const data = {
    scores: input.scores,
    totalScore: input.totalScore,
    feedback: input.feedback,
    evaluatorId: input.evaluatorId,
  };

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await prisma.$transaction(async (transaction) => {
        await transaction.$queryRaw`SELECT id FROM "Course" WHERE id = ${input.courseId} FOR NO KEY UPDATE`;
        const liveCriteria = await transaction.rubricCriterion.findMany({
          where: { courseId: input.courseId }, orderBy: { order: "asc" },
        });
        if (liveCriteria.length !== input.expectedCriteria.length || liveCriteria.some((criterion, index) => {
          const expected = input.expectedCriteria[index];
          return criterion.id !== expected.id || criterion.maxPoints !== expected.maxPoints || criterion.weight !== expected.weight;
        })) return null;
        if (input.studentId !== null) {
          return transaction.rubricEvaluation.upsert({
            where: {
              courseId_teamId_studentId: {
                courseId: input.courseId,
                teamId: input.teamId,
                studentId: input.studentId,
              },
            },
            update: data,
            create: {
              courseId: input.courseId,
              teamId: input.teamId,
              studentId: input.studentId,
              ...data,
            },
          });
        }

        const existing = await transaction.rubricEvaluation.findFirst({
          where: {
            courseId: input.courseId,
            teamId: input.teamId,
            studentId: null,
          },
        });
        if (existing) {
          return transaction.rubricEvaluation.update({
            where: { id: existing.id },
            data,
          });
        }
        return transaction.rubricEvaluation.create({
          data: {
            courseId: input.courseId,
            teamId: input.teamId,
            studentId: null,
            ...data,
          },
        });
      });
    } catch (error) {
      if (isUniqueConstraintError(error) && attempt < 2) {
        continue;
      }
      throw error;
    }
  }

  throw new Error(
    "Unable to persist rubric evaluation due to concurrent updates",
  );
}

function evaluatorRole() {
  return requireRole("ADMIN", "FACULTY", "INSTRUCTOR");
}

function parseCriteria(value: unknown): CriterionInput[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 40) {
    return null;
  }
  const parsed: CriterionInput[] = [];
  const seenIds = new Set<string>();
  for (const item of value) {
    if (
      !isRecord(item) ||
      (item.id !== undefined &&
        (typeof item.id !== "string" ||
          !item.id.trim() ||
          item.id.trim().length > 120)) ||
      typeof item.title !== "string" ||
      !item.title.trim() ||
      item.title.length > 120 ||
      typeof item.description !== "string" ||
      item.description.length > 2000 ||
      typeof item.maxPoints !== "number" ||
      !Number.isFinite(item.maxPoints) ||
      item.maxPoints <= 0 ||
      typeof item.weight !== "number" ||
      !Number.isFinite(item.weight) ||
      item.weight <= 0 ||
      item.weight > 100
    ) {
      return null;
    }
    const id = typeof item.id === "string" ? item.id.trim() : undefined;
    if (id) {
      if (seenIds.has(id)) {
        return null;
      }
      seenIds.add(id);
    }
    parsed.push({
      ...(id ? { id } : {}),
      title: item.title.trim(),
      description: item.description.trim(),
      maxPoints: item.maxPoints,
      weight: item.weight,
    });
  }
  return parsed;
}

export function calculateWeightedTotal(
  criteria: Array<{ id: string; maxPoints: number; weight: number }>,
  scores: Record<string, number>,
): number {
  if (criteria.length === 0) {
    return 0;
  }
  const totalWeight = criteria.reduce(
    (sum, criterion) => sum + criterion.weight,
    0,
  );
  if (totalWeight <= 0) {
    return 0;
  }
  const weighted = criteria.reduce((sum, criterion) => {
    const earned = scores[criterion.id] ?? 0;
    return sum + (earned / criterion.maxPoints) * criterion.weight;
  }, 0);
  return Math.round((weighted / totalWeight) * 10000) / 100;
}

async function seedDefaultRubric(courseId: string) {
  const existing = await prisma.rubricCriterion.findMany({
    where: { courseId },
    orderBy: { order: "asc" },
  });
  if (existing.length > 0) {
    return existing;
  }
  const defaults: CriterionInput[] = [
    {
      title: "Implementation",
      description:
        "Correctness and completeness of the working implementation.",
      maxPoints: 10,
      weight: 0.35,
    },
    {
      title: "Code quality",
      description:
        "Structure, readability, maintainability, and appropriate testing.",
      maxPoints: 10,
      weight: 0.25,
    },
    {
      title: "Collaboration",
      description: "Evidence of meaningful and balanced team contribution.",
      maxPoints: 10,
      weight: 0.2,
    },
    {
      title: "Presentation",
      description:
        "Clarity of the README, demonstration, and technical explanation.",
      maxPoints: 10,
      weight: 0.2,
    },
  ];
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Course" WHERE id = ${courseId} FOR NO KEY UPDATE`;
    const current = await tx.rubricCriterion.findMany({ where: { courseId }, orderBy: { order: "asc" } });
    if (current.length) return current;
    return tx.rubricCriterion.createManyAndReturn({ data: defaults.map((criterion, order) => ({ courseId, ...criterion, order })) });
  });
}

async function getCourseIdForTeam(teamId: string): Promise<string | null> {
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    select: { courseId: true },
  });
  return team?.courseId ?? null;
}

function parseGitHubRepository(value: string): string {
  const url = new URL(value);
  const parts = url.pathname.split("/").filter(Boolean);
  if (
    url.protocol !== "https:" ||
    url.hostname !== "github.com" ||
    parts.length !== 2
  ) {
    throw new Error("The linked team repository is not a supported GitHub URL");
  }
  const owner = decodeURIComponent(parts[0]);
  const repository = decodeURIComponent(parts[1].replace(/\.git$/, ""));
  return `${encodeURIComponent(owner)}/${encodeURIComponent(repository)}`;
}

async function loadAuthoredDiffs(options: {
  teamId: string;
  courseId: string;
  repositoryUrl: string | null;
  events: Array<{ metadata: Prisma.JsonValue }>;
  requesterUserId?: string;
  studentId?: string;
}): Promise<AuthoredFile[]> {
  const {
    teamId,
    courseId,
    repositoryUrl,
    events,
    requesterUserId,
    studentId,
  } = options;
  const files = new Map<string, string>();
  const repository = repositoryUrl
    ? parseGitHubRepository(repositoryUrl)
    : null;
  const parsedRepo = repositoryUrl
    ? parseAndNormalizeGitHubRepoUrl(repositoryUrl)
    : null;
  let resolvedToken: string | null | undefined;

  async function getToken(): Promise<string | null> {
    if (resolvedToken !== undefined) {
      return resolvedToken;
    }
    if (!parsedRepo) {
      resolvedToken = null;
      return null;
    }
    const access = await resolveRepositoryAccess({
      owner: parsedRepo.owner,
      repo: parsedRepo.repo,
      teamId,
      courseId,
      preferredUserIds: [requesterUserId, studentId],
    });
    resolvedToken = access.token;
    return resolvedToken;
  }

  for (const event of events) {
    const metadata = isRecord(event.metadata) ? event.metadata : {};
    const hasValidAfter =
      typeof metadata.after === "string" &&
      /^[a-f0-9]{40}$/i.test(metadata.after) &&
      !/^0+$/.test(metadata.after);
    const hasValidBefore =
      typeof metadata.before === "string" &&
      /^[a-f0-9]{40}$/i.test(metadata.before);
    const isInitialPush =
      hasValidBefore && /^0+$/.test(metadata.before as string);

    if (repository && hasValidAfter && hasValidBefore) {
      const token = await getToken();
      const endpoint = isInitialPush
        ? `https://api.github.com/repos/${repository}/commits/${metadata.after}`
        : `https://api.github.com/repos/${repository}/compare/${metadata.before}...${metadata.after}`;
      const response = await fetch(endpoint, {
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "ProjectX-Viva",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        signal: AbortSignal.timeout(20000),
      });
      if (!response.ok) {
        throw new Error(
          `Could not load authored GitHub diffs (status ${response.status})`,
        );
      }
      const comparison: unknown = await response.json();
      if (!isRecord(comparison) || !Array.isArray(comparison.files)) {
        throw new Error(
          "GitHub returned an invalid file comparison for the viva",
        );
      }
      for (const item of comparison.files) {
        if (
          !isRecord(item) ||
          typeof item.filename !== "string" ||
          typeof item.patch !== "string" ||
          files.has(item.filename)
        ) {
          continue;
        }
        files.set(item.filename, item.patch.slice(0, 40_000));
        if (files.size >= 40) break;
      }
    } else if (Array.isArray(metadata.commits)) {
      for (const commit of metadata.commits) {
        if (!isRecord(commit)) continue;
        const message =
          typeof commit.message === "string" ? commit.message : "Commit";
        for (const field of ["added", "modified"] as const) {
          if (!Array.isArray(commit[field])) continue;
          for (const path of commit[field]) {
            if (typeof path === "string" && !files.has(path)) {
              files.set(
                path,
                `Diff unavailable in stored webhook data. Commit message: ${message}`,
              );
            }
          }
        }
      }
    }
    if (files.size >= 40) break;
  }
  let budget = 250_000;
  const result: AuthoredFile[] = [];
  for (const [path, diff] of files) {
    if (budget <= 0) break;
    const boundedDiff = diff.slice(0, Math.min(40_000, budget));
    result.push({ path, diff: boundedDiff });
    budget -= boundedDiff.length;
  }
  return result;
}

function instructorCourseRouter(): Router {
  const router = Router();
  router.use(requireAuth);
  router.use("/:courseId/faculty", requireGlobalCourseScope, evaluatorRole());

  router.get("/:courseId/faculty/overview", async (req, res, next) => {
    try {
      const courseId = req.params.courseId as string;
      const teams = await prisma.team.findMany({
        where: { courseId },
        orderBy: { name: "asc" },
        select: {
          id: true,
          name: true,
          githubRepoUrl: true,
          members: { select: { user: { select: { id: true, name: true } } } },
          contributionEvents: {
            select: { astScore: true, anomalyFlags: true },
          },
          similarityAsA: { where: { courseId }, select: { id: true } },
          similarityAsB: { where: { courseId }, select: { id: true } },
          vaporwareAudits: {
            orderBy: { createdAt: "desc" },
            take: 1,
            select: { realityScore: true, createdAt: true },
          },
          rubricEvaluations: {
            where: { courseId, studentId: null },
            orderBy: { updatedAt: "desc" },
            take: 1,
            select: { totalScore: true, updatedAt: true },
          },
        },
      });
      const [criteria, evaluation] = await Promise.all([
        seedDefaultRubric(courseId), prisma.rubricEvaluation.findFirst({ where: { courseId }, select: { id: true } }),
      ]);
      res.json({
        courseId,
        rubricLocked: Boolean(evaluation),
        teams: teams.map((team) => ({
          id: team.id,
          name: team.name,
          repoUrl: team.githubRepoUrl,
          members: team.members.map(({ user }) => user),
          memberCount: team.members.length,
          contributionCount: team.contributionEvents.length,
          astScore: team.contributionEvents.reduce(
            (sum, event) => sum + (event.astScore ?? 0),
            0,
          ),
          anomalyCount: team.contributionEvents.filter(
            (event) => event.anomalyFlags.length > 0,
          ).length,
          similarityFlagCount:
            team.similarityAsA.length + team.similarityAsB.length,
          vaporwareRealityScore: team.vaporwareAudits[0]?.realityScore ?? null,
          rubricTotal: team.rubricEvaluations[0]?.totalScore ?? null,
        })),
        criteria,
      });
    } catch (error) {
      next(error);
    }
  });

  router.use("/:courseId/rubric", requireGlobalCourseScope, evaluatorRole());
  router.get("/:courseId/rubric", async (req, res, next) => {
    try {
      const courseId = req.params.courseId as string;
      const [criteria, evaluation] = await Promise.all([
        seedDefaultRubric(courseId), prisma.rubricEvaluation.findFirst({ where: { courseId }, select: { id: true } }),
      ]);
      res.json({ criteria, locked: Boolean(evaluation) });
    } catch (error) {
      next(error);
    }
  });
  router.post("/:courseId/rubric", async (req, res, next) => {
    try {
      const courseId = req.params.courseId as string;
      const criteria = parseCriteria(req.body.criteria);
      if (!criteria) {
        res
          .status(400)
          .json({ error: "criteria must contain 1 to 40 valid rubric items" });
        return;
      }
      const created = await prisma.$transaction(async (transaction) => {
        await transaction.$queryRaw`SELECT id FROM "Course" WHERE id = ${courseId} FOR NO KEY UPDATE`;
        if (await transaction.rubricEvaluation.findFirst({ where: { courseId }, select: { id: true } })) return null;
        const existing = await transaction.rubricCriterion.findMany({ where: { courseId }, orderBy: { order: "desc" }, take: 1 });
        return transaction.rubricCriterion.createManyAndReturn({ data: criteria.map(({ id: _id, ...criterion }, index) => ({
          courseId, ...criterion, order: (existing[0]?.order ?? -1) + index + 1,
        })) });
      });
      if (!created) { res.status(409).json({ error: "Rubric criteria are locked after grading begins" }); return; }
      res.status(201).json({ criteria: created });
    } catch (error) {
      next(error);
    }
  });
  router.put("/:courseId/rubric", async (req, res, next) => {
    try {
      const courseId = req.params.courseId as string;
      const criteria = parseCriteria(req.body.criteria);
      if (!criteria) {
        res
          .status(400)
          .json({ error: "criteria must contain 1 to 40 valid rubric items" });
        return;
      }
      const result = await prisma.$transaction(async (transaction) => {
        await transaction.$queryRaw`SELECT id FROM "Course" WHERE id = ${courseId} FOR NO KEY UPDATE`;
        const existingCriteria = await transaction.rubricCriterion.findMany({
          where: { courseId },
          orderBy: { order: "asc" },
        });
        const existingById = new Map(
          existingCriteria.map((criterion) => [criterion.id, criterion]),
        );
        for (const item of criteria) {
          if (item.id && !existingById.has(item.id)) {
            return { kind: "invalid_id" as const };
          }
        }

        const keptIds = new Set(
          criteria
            .map((item) => item.id)
            .filter((id): id is string => typeof id === "string"),
        );
        const removedCriteria = existingCriteria.filter(
          (criterion) => !keptIds.has(criterion.id),
        );
        if (removedCriteria.length > 0) {
          const evaluations = await transaction.rubricEvaluation.findMany({
            where: { courseId },
            select: { scores: true },
          });
          const scoredIds = new Set<string>();
          for (const evaluation of evaluations) {
            if (!isRecord(evaluation.scores)) continue;
            for (const [criterionId, score] of Object.entries(
              evaluation.scores,
            )) {
              if (typeof score === "number" && Number.isFinite(score)) {
                scoredIds.add(criterionId);
              }
            }
          }
          const blocked = removedCriteria.filter((criterion) =>
            scoredIds.has(criterion.id),
          );
          if (blocked.length > 0) {
            return { kind: "scored_removal" as const, blocked };
          }
        }

        if (await transaction.rubricEvaluation.findFirst({ where: { courseId }, select: { id: true } })) {
          return { kind: "graded" as const };
        }

        // Move existing rows to temporary negative order slots before reordering/creating
        // so @@unique([courseId, order]) never collides mid-update.
        const minOrder = existingCriteria.reduce(
          (min, criterion) => Math.min(min, criterion.order),
          0,
        );
        for (const [index, criterion] of existingCriteria.entries()) {
          await transaction.rubricCriterion.update({
            where: { id: criterion.id },
            data: { order: minOrder - 1 - index },
          });
        }

        if (removedCriteria.length > 0) {
          await transaction.rubricCriterion.deleteMany({
            where: {
              courseId,
              id: { in: removedCriteria.map((criterion) => criterion.id) },
            },
          });
        }

        for (const [order, item] of criteria.entries()) {
          if (item.id) {
            await transaction.rubricCriterion.update({
              where: { id: item.id },
              data: {
                title: item.title,
                description: item.description,
                maxPoints: item.maxPoints,
                weight: item.weight,
                order,
              },
            });
          } else {
            await transaction.rubricCriterion.create({
              data: {
                courseId,
                title: item.title,
                description: item.description,
                maxPoints: item.maxPoints,
                weight: item.weight,
                order,
              },
            });
          }
        }

        const updated = await transaction.rubricCriterion.findMany({
          where: { courseId },
          orderBy: { order: "asc" },
        });
        return { kind: "updated" as const, criteria: updated };
      });

      if (result.kind === "invalid_id") {
        res
          .status(400)
          .json({ error: "Rubric criterion IDs must belong to this course" });
        return;
      }
      if (result.kind === "scored_removal") {
        res.status(409).json({
          error: `Cannot remove rubric criteria with existing evaluation scores: ${result.blocked.map((item) => item.title).join(", ")}`,
          blockedCriterionIds: result.blocked.map((item) => item.id),
        });
        return;
      }
      if (result.kind === "graded") {
        res.status(409).json({ error: "Rubric criteria are locked after grading begins" });
        return;
      }
      res.json({ criteria: result.criteria });
    } catch (error) {
      next(error);
    }
  });
  router.use("/:courseId/export", requireGlobalCourseScope, evaluatorRole());
  router.get("/:courseId/export/csv", async (req, res, next) => {
    try {
      const courseId = req.params.courseId as string;
      const [criteria, teams] = await Promise.all([
        seedDefaultRubric(courseId),
        prisma.team.findMany({
          where: { courseId },
          orderBy: { name: "asc" },
          select: {
            id: true,
            name: true,
            rubricEvaluations: {
              where: { courseId },
              orderBy: { updatedAt: "desc" },
              select: {
                studentId: true,
                scores: true,
                totalScore: true,
                feedback: true,
                student: { select: { name: true } },
              },
            },
          },
        }),
      ]);
      const activeCriterionIds = new Set(
        criteria.map((criterion) => criterion.id),
      );
      const historicalCriterionIds = Array.from(
        new Set(
          teams.flatMap((team) =>
            team.rubricEvaluations.flatMap((evaluation) =>
              isRecord(evaluation.scores)
                ? Object.keys(evaluation.scores).filter(
                    (key) => !activeCriterionIds.has(key),
                  )
                : [],
            ),
          ),
        ),
      );
      const columns = [
        "Team",
        "Student",
        ...criteria.map((criterion) => criterion.title),
        ...historicalCriterionIds.map(
          (criterionId) => `Historical (${criterionId})`,
        ),
        "Total score",
        "Feedback",
      ];
      const escapeCell = (value: unknown): string => {
        let text = value === null || value === undefined ? "" : String(value);
        if (/^[\s]*[=+\-@]/.test(text)) {
          text = `'${text}`;
        }
        return `"${text.replace(/"/g, '""')}"`;
      };
      const rows = [columns.map(escapeCell).join(",")];
      for (const team of teams) {
        const evaluations = team.rubricEvaluations.filter(
          (evaluation, index, list) =>
            list.findIndex(
              (item) => item.studentId === evaluation.studentId,
            ) === index,
        );
        if (evaluations.length === 0) {
          rows.push(
            [
              team.name,
              "",
              ...criteria.map(() => ""),
              ...historicalCriterionIds.map(() => ""),
              "",
              "",
            ]
              .map(escapeCell)
              .join(","),
          );
          continue;
        }
        for (const evaluation of evaluations) {
          const scores = isRecord(evaluation.scores) ? evaluation.scores : {};
          rows.push(
            [
              team.name,
              evaluation.student?.name ?? "",
              ...criteria.map((criterion) => scores[criterion.id] ?? ""),
              ...historicalCriterionIds.map(
                (criterionId) => scores[criterionId] ?? "",
              ),
              evaluation.totalScore,
              evaluation.feedback ?? "",
            ]
              .map(escapeCell)
              .join(","),
          );
        }
      }
      const csv = `\uFEFF${rows.join("\r\n")}\r\n`;
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="course-${courseId}-gradebook.csv"`,
      );
      res.send(csv);
    } catch (error) {
      next(error);
    }
  });

  return router;
}

function instructorTeamRouter(): Router {
  const router = Router();
  router.use(requireAuth);
  router.use("/:teamId", requirePrivateTeamScope, evaluatorRole());

  router.post("/:teamId/vaporware-audit", async (_req, res, next) => {
    try {
      const teamId = res.locals.teamId as string;
      const team = await prisma.team.findUnique({
        where: { id: teamId },
        select: {
          id: true,
          courseId: true,
          readmeContent: true,
          contributionEvents: {
            orderBy: { createdAt: "desc" },
            take: 100,
            select: {
              astBreakdown: true,
              astScore: true,
              metadata: true,
              createdAt: true,
            },
          },
        },
      });
      if (!team) {
        res.status(404).json({ error: "Team not found" });
        return;
      }
      if (!team.readmeContent?.trim()) {
        res
          .status(400)
          .json({
            error:
              "A synced README is required before running a vaporware audit",
          });
        return;
      }
      const fileTree = new Set<string>();
      const astInventory: Record<string, number> = {
        functions: 0,
        controlFlow: 0,
        typesClasses: 0,
        importsHandlers: 0,
        totalScore: 0,
      };
      for (const event of team.contributionEvents) {
        astInventory.totalScore += event.astScore ?? 0;
        if (isRecord(event.astBreakdown)) {
          for (const [key, value] of Object.entries(event.astBreakdown)) {
            if (typeof value === "number") {
              astInventory[key] = (astInventory[key] ?? 0) + value;
            }
          }
        }
        if (isRecord(event.metadata) && Array.isArray(event.metadata.commits)) {
          for (const commit of event.metadata.commits) {
            if (!isRecord(commit)) continue;
            for (const key of ["added", "modified"] as const) {
              if (Array.isArray(commit[key])) {
                for (const path of commit[key]) {
                  if (typeof path === "string") fileTree.add(path);
                }
              }
            }
          }
        }
      }
      const audit = await analyzerPost<AuditResult>("/ai/vaporware-audit", {
        readmeText: team.readmeContent ?? "",
        astInventory,
        fileTree: Array.from(fileTree).slice(0, 500),
      });
      if (
        !Number.isFinite(audit.realityScore) ||
        audit.realityScore < 0 ||
        audit.realityScore > 100 ||
        !Array.isArray(audit.verifiedClaims) ||
        !Array.isArray(audit.unverifiedClaims) ||
        typeof audit.summary !== "string" ||
        typeof audit.modelUsed !== "string"
      ) {
        throw new Error("Analyzer returned an invalid vaporware audit");
      }
      const persisted = await prisma.vaporwareAudit.create({
        data: {
          teamId,
          courseId: team.courseId,
          realityScore: audit.realityScore,
          verifiedClaims: audit.verifiedClaims as Prisma.InputJsonArray,
          unverifiedClaims: audit.unverifiedClaims as Prisma.InputJsonArray,
          summary: audit.summary,
          modelUsed: audit.modelUsed,
        },
      });
      res.status(201).json(persisted);
    } catch (error) {
      next(error);
    }
  });
  router.get("/:teamId/vaporware-audit", async (_req, res, next) => {
    try {
      const audit = await prisma.vaporwareAudit.findFirst({
        where: { teamId: res.locals.teamId as string },
        orderBy: { createdAt: "desc" },
      });
      if (!audit) {
        res
          .status(404)
          .json({ error: "No vaporware audit has been run for this team" });
        return;
      }
      res.json(audit);
    } catch (error) {
      next(error);
    }
  });

  router.post("/:teamId/viva/:studentId", async (req, res, next) => {
    try {
      const teamId = res.locals.teamId as string;
      const { studentId } = req.params;
      if (typeof studentId !== "string") {
        res.status(400).json({ error: "Invalid student ID" });
        return;
      }
      const [team, student, events] = await Promise.all([
        prisma.team.findUnique({
          where: { id: teamId },
          select: {
            courseId: true,
            githubRepoUrl: true,
            members: { select: { userId: true } },
          },
        }),
        prisma.user.findUnique({
          where: { id: studentId },
          select: { id: true, name: true },
        }),
        prisma.contributionEvent.findMany({
          where: { teamId, userId: studentId, eventType: "push" },
          orderBy: { createdAt: "desc" },
          take: 20,
          select: { astScore: true, astBreakdown: true, metadata: true },
        }),
      ]);
      if (
        !team ||
        !student ||
        !team.members.some((member) => member.userId === studentId)
      ) {
        res.status(404).json({ error: "Student is not a member of this team" });
        return;
      }
      const astSummary: Record<string, number> = {};
      for (const event of events) {
        astSummary.totalScore =
          (astSummary.totalScore ?? 0) + (event.astScore ?? 0);
        if (isRecord(event.astBreakdown)) {
          for (const [key, value] of Object.entries(event.astBreakdown)) {
            if (typeof value === "number")
              astSummary[key] = (astSummary[key] ?? 0) + value;
          }
        }
      }
      const requester = res.locals.user as { id: string };
      const authoredFiles = await loadAuthoredDiffs({
        teamId,
        courseId: team.courseId,
        repositoryUrl: team.githubRepoUrl,
        events,
        requesterUserId: requester.id,
        studentId,
      });
      const result = await analyzerPost<VivaResult>("/ai/viva-questions", {
        studentName: student.name,
        authoredFiles,
        astSummary: JSON.stringify(astSummary),
      });
      if (
        !Array.isArray(result.questions) ||
        result.questions.length !== 4 ||
        typeof result.modelUsed !== "string" ||
        result.questions.some(
          (question) =>
            !isRecord(question) ||
            typeof question.question !== "string" ||
            typeof question.expectedAnswer !== "string" ||
            typeof question.difficulty !== "string" ||
            (question.fileRef !== null &&
              typeof question.fileRef !== "string") ||
            typeof question.reasoning !== "string",
        )
      ) {
        throw new Error("Analyzer returned an invalid viva question set");
      }
      const saved = await prisma.vivaQuestionSet.create({
        data: {
          teamId,
          studentId,
          courseId: team.courseId,
          questions: result.questions as Prisma.InputJsonArray,
          modelUsed: result.modelUsed,
        },
      });
      res.status(201).json(saved);
    } catch (error) {
      next(error);
    }
  });
  router.get("/:teamId/viva", async (req, res, next) => {
    try {
      const studentId =
        typeof req.query.studentId === "string"
          ? req.query.studentId
          : undefined;
      const sets = await prisma.vivaQuestionSet.findMany({
        where: {
          teamId: res.locals.teamId as string,
          ...(studentId ? { studentId } : {}),
        },
        orderBy: { createdAt: "desc" },
        include: { student: { select: { id: true, name: true } } },
      });
      res.json({ vivaQuestionSets: sets });
    } catch (error) {
      next(error);
    }
  });

  router.get("/:teamId/evaluations", async (req, res, next) => {
    try {
      const teamId = res.locals.teamId as string;
      const requestedCourseId =
        typeof req.query.courseId === "string"
          ? req.query.courseId.trim()
          : undefined;
      const requestedStudentId =
        typeof req.query.studentId === "string"
          ? req.query.studentId.trim()
          : undefined;
      const team = await prisma.team.findUnique({
        where: { id: teamId },
        select: { id: true, courseId: true },
      });
      if (!team || (requestedCourseId && team.courseId !== requestedCourseId)) {
        res.status(404).json({ error: "Team not found in this course" });
        return;
      }

      const [criteria, rawEvaluations] = await Promise.all([
        seedDefaultRubric(team.courseId),
        prisma.rubricEvaluation.findMany({
          where: {
            teamId: team.id,
            courseId: team.courseId,
            ...(requestedStudentId === "null"
              ? { studentId: null }
              : requestedStudentId
                ? { studentId: requestedStudentId }
                : {}),
          },
          orderBy: { updatedAt: "desc" },
          select: {
            id: true,
            courseId: true,
            teamId: true,
            studentId: true,
            evaluatorId: true,
            scores: true,
            totalScore: true,
            feedback: true,
            updatedAt: true,
            student: { select: { id: true, name: true } },
            evaluator: { select: { id: true, name: true } },
          },
        }),
      ]);

      const evaluations = rawEvaluations.filter(
        (evaluation, index, list) =>
          list.findIndex((item) => item.studentId === evaluation.studentId) ===
          index,
      );

      res.json({
        teamId: team.id,
        courseId: team.courseId,
        criteria,
        evaluations,
      });
    } catch (error) {
      next(error);
    }
  });

  router.put("/:teamId/evaluations", async (req, res, next) => {
    try {
      const teamId = res.locals.teamId as string;
      const courseId = await getCourseIdForTeam(teamId);
      const scoresInput = req.body.scores;
      const feedback = req.body.feedback;
      const studentId =
        req.body.studentId === null || req.body.studentId === undefined
          ? null
          : req.body.studentId;
      if (
        !courseId ||
        !isRecord(scoresInput) ||
        (feedback !== undefined &&
          feedback !== null &&
          typeof feedback !== "string") ||
        (typeof feedback === "string" && feedback.length > 10000) ||
        (studentId !== null && typeof studentId !== "string")
      ) {
        res.status(400).json({ error: "Invalid rubric evaluation payload" });
        return;
      }
      const criteria = await seedDefaultRubric(courseId);
      const scores: Record<string, number> = {};
      const allowed = new Set(criteria.map((criterion) => criterion.id));
      for (const [criterionId, value] of Object.entries(scoresInput)) {
        if (
          !allowed.has(criterionId) ||
          typeof value !== "number" ||
          !Number.isFinite(value)
        ) {
          res
            .status(400)
            .json({
              error:
                "Scores must use rubric criterion IDs and finite numeric values",
            });
          return;
        }
        const criterion = criteria.find((item) => item.id === criterionId);
        if (!criterion || value < 0 || value > criterion.maxPoints) {
          res
            .status(400)
            .json({
              error: "A score is outside its criterion's allowed range",
            });
          return;
        }
        scores[criterionId] = value;
      }
      if (studentId) {
        const member = await prisma.teamMember.findUnique({
          where: { userId_teamId: { userId: studentId, teamId } },
        });
        if (!member) {
          res
            .status(400)
            .json({ error: "Student is not a member of this team" });
          return;
        }
      }
      const totalScore = calculateWeightedTotal(criteria, scores);
      const user = res.locals.user as { id: string };
      const saved = await saveRubricEvaluationAtomic({
        courseId,
        teamId,
        studentId,
        scores: scores as Prisma.InputJsonObject,
        totalScore,
        feedback: typeof feedback === "string" ? feedback.trim() : null,
        evaluatorId: user.id,
        expectedCriteria: criteria,
      });
      if (!saved) {
        res.status(409).json({ error: "The rubric changed while grading. Reload and try again." });
        return;
      }
      res.json(saved);
    } catch (error) {
      next(error);
    }
  });

  router.get("/:teamId/export/pdf", async (_req, res, next) => {
    try {
      const teamId = res.locals.teamId as string;
      const team = await prisma.team.findUnique({
        where: { id: teamId },
        include: {
          course: { select: { name: true } },
          contributionEvents: {
            orderBy: { createdAt: "desc" },
            take: 100,
            select: {
              astScore: true,
              astBreakdown: true,
              anomalyFlags: true,
              createdAt: true,
            },
          },
          vaporwareAudits: { orderBy: { createdAt: "desc" }, take: 1 },
          rubricEvaluations: {
            orderBy: { updatedAt: "desc" },
            include: { student: { select: { name: true } } },
          },
          vivaQuestionSets: {
            orderBy: { createdAt: "desc" },
            take: 20,
            include: { student: { select: { name: true } } },
          },
        },
      });
      if (!team) {
        res.status(404).json({ error: "Team not found" });
        return;
      }
      const document = new PDFDocument({ margin: 48, size: "LETTER" });
      const chunks: Buffer[] = [];
      document.on("data", (chunk: Buffer) => chunks.push(chunk));
      const finished = new Promise<Buffer>((resolve, reject) => {
        document.on("end", () => resolve(Buffer.concat(chunks)));
        document.on("error", reject);
      });
      document.fontSize(22).text("ProjectX Evaluation Report");
      document.moveDown();
      document.fontSize(16).text(`Team: ${team.name}`);
      document.fontSize(11).text(`Course: ${team.course.name}`);
      document.moveDown().fontSize(14).text("Contribution analysis");
      const astScore = team.contributionEvents.reduce(
        (sum, event) => sum + (event.astScore ?? 0),
        0,
      );
      const anomalyFlags = Array.from(
        new Set(team.contributionEvents.flatMap((event) => event.anomalyFlags)),
      );
      const astBreakdown: Record<string, number> = {};
      for (const event of team.contributionEvents) {
        if (!isRecord(event.astBreakdown)) continue;
        for (const [key, value] of Object.entries(event.astBreakdown)) {
          if (typeof value === "number")
            astBreakdown[key] = (astBreakdown[key] ?? 0) + value;
        }
      }
      document.fontSize(10).text(`AST score total: ${astScore.toFixed(2)}`);
      document.text(
        `Analyzed contribution events: ${team.contributionEvents.length}`,
      );
      document.text(`AST breakdown: ${JSON.stringify(astBreakdown)}`);
      document.text(
        `Anomaly flags: ${anomalyFlags.length ? anomalyFlags.join(", ") : "None"}`,
      );
      document.moveDown().fontSize(14).text("Vaporware audit");
      const audit = team.vaporwareAudits[0];
      document
        .fontSize(10)
        .text(
          audit
            ? `Reality score: ${audit.realityScore}/100. ${audit.summary}`
            : "No audit has been run.",
        );
      if (audit) {
        document.text(
          `Unverified claims: ${JSON.stringify(audit.unverifiedClaims)}`,
        );
      }
      document.moveDown().fontSize(14).text("Rubric evaluations");
      if (team.rubricEvaluations.length === 0) {
        document.fontSize(10).text("No rubric grades saved.");
      }
      for (const evaluation of team.rubricEvaluations) {
        document
          .fontSize(10)
          .text(
            `${evaluation.student?.name ?? "Team"}: ${evaluation.totalScore.toFixed(2)}/100`,
          );
        if (evaluation.feedback)
          document.text(`Feedback: ${evaluation.feedback}`);
      }
      document.moveDown().fontSize(14).text("Viva questions");
      if (team.vivaQuestionSets.length === 0) {
        document.fontSize(10).text("No viva questions generated.");
      }
      for (const set of team.vivaQuestionSets) {
        document.fontSize(10).text(`${set.student.name} (${set.modelUsed})`);
        if (Array.isArray(set.questions)) {
          for (const item of set.questions) {
            if (isRecord(item) && typeof item.question === "string") {
              document.text(
                `• ${item.question} [${typeof item.fileRef === "string" ? item.fileRef : "no file reference"}]`,
              );
            }
          }
        }
      }
      document.end();
      const pdf = await finished;
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="team-${teamId}-evaluation.pdf"`,
      );
      res.send(pdf);
    } catch (error) {
      next(error);
    }
  });

  return router;
}

export const courseEvaluationRouter = instructorCourseRouter();
export const teamEvaluationRouter = instructorTeamRouter();

export const publicShowcaseRouter = Router();
publicShowcaseRouter.get("/", async (req, res, next) => {
  try {
    const query =
      typeof req.query.q === "string" ? req.query.q.trim().slice(0, 100) : "";
    const tag =
      typeof req.query.tag === "string"
        ? req.query.tag.trim().slice(0, 40)
        : "";
    const teams = await prisma.team.findMany({
      where: {
        isPublishedToShowcase: true,
        ...(query
          ? {
              OR: [
                { name: { contains: query, mode: "insensitive" } },
                { showcaseSummary: { contains: query, mode: "insensitive" } },
              ],
            }
          : {}),
        ...(tag ? { showcaseTags: { has: tag } } : {}),
      },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        course: { select: { name: true } },
        showcaseSummary: true,
        showcaseTags: true,
        demoUrl: true,
        _count: {
          select: { members: true, tasks: true, contributionEvents: true },
        },
        contributionEvents: { select: { astScore: true } },
      },
    });
    res.setHeader("Cache-Control", "no-store");
    res.json({
      teams: teams.map((team) => ({
        id: team.id,
        name: team.name,
        courseName: team.course.name,
        summary:
          team.showcaseSummary ?? "This team has not added a public summary.",
        tags: team.showcaseTags,
        demoUrl: team.demoUrl,
        memberCount: team._count.members,
        taskCount: team._count.tasks ?? 0,
        contributionCount: team._count.contributionEvents,
        astScore: team.contributionEvents.reduce(
          (sum, event) => sum + (event.astScore ?? 0),
          0,
        ),
      })),
    });
  } catch (error) {
    next(error);
  }
});

publicShowcaseRouter.get("/:teamId", async (req, res, next) => {
  try {
    const teamId = req.params.teamId as string;
    const team = await prisma.team.findFirst({
      where: { id: teamId, isPublishedToShowcase: true },
      select: {
        id: true,
        name: true,
        course: { select: { name: true } },
        showcaseSummary: true,
        showcaseTags: true,
        demoUrl: true,
        _count: {
          select: { members: true, tasks: true, contributionEvents: true },
        },
        contributionEvents: { select: { astScore: true } },
      },
    });
    if (!team) {
      res.status(404).json({ error: "Showcase project not found" });
      return;
    }
    res.setHeader("Cache-Control", "no-store");
    res.json({
      team: {
        id: team.id,
        name: team.name,
        courseName: team.course.name,
        summary:
          team.showcaseSummary ?? "This team has not added a public summary.",
        tags: team.showcaseTags,
        demoUrl: team.demoUrl,
        memberCount: team._count.members,
        taskCount: team._count.tasks ?? 0,
        contributionCount: team._count.contributionEvents,
        astScore: team.contributionEvents.reduce(
          (sum, event) => sum + (event.astScore ?? 0),
          0,
        ),
      },
    });
  } catch (error) {
    next(error);
  }
});
