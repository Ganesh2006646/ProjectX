import { Prisma } from "@prisma/client";
import { Job, Queue, Worker } from "bullmq";
import { analyzerPost } from "./analyzer-client";
import { prisma } from "./db";
import { resolveRepositoryAccess } from "./github-access";
import { parseAndNormalizeGitHubRepoUrl } from "./github-repo";
import { redisConnection } from "./redis-client";

export { redisConnection };

export type GitHubEventType = "push" | "pull_request" | "issues";

export type GitHubEventJob = {
  deliveryId: string;
  eventType: GitHubEventType;
  repositoryUrl: string;
  repositoryFullName: string;
  defaultBranch: string | null;
  ref: string | null;
  senderGithubId: string | null;
  metadata: Prisma.InputJsonObject;
  readmeChanged: boolean;
  readmeRemoved: boolean;
  readmePath?: string | null;
  beforeSha: string | null;
  afterSha: string | null;
  commitCount: number;
};

type DiffChange = {
  path: string;
  before: string;
  after: string;
  additions: number;
};
type DiffAnalysis = {
  score: number;
  breakdown: Record<string, number>;
  anomalyFlags: string[];
};

const queueName = "github-events";
const sourceExtensions = new Set([
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".py",
  ".java",
  ".c",
  ".h",
  ".cc",
  ".cpp",
  ".hpp",
]);

export const githubEventsQueue = new Queue<GitHubEventJob>(queueName, {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 5,
    backoff: { type: "exponential", delay: 1000 },
    removeOnComplete: { age: 3600, count: 150 },
    removeOnFail: { age: 86400, count: 100 },
  },
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSourcePath(path: string): boolean {
  const normalized = path.replace(/\\/g, "/");
  if (
    normalized
      .split("/")
      .some((part) =>
        ["dist", ".next", "node_modules", "vendor", "build"].includes(part),
      )
  ) {
    return false;
  }
  const extension = normalized.slice(normalized.lastIndexOf(".")).toLowerCase();
  return sourceExtensions.has(extension);
}

function githubHeaders(
  token: string | null,
  accept = "application/vnd.github+json",
): HeadersInit {
  return {
    Accept: accept,
    "User-Agent": "ProjectX-Analyzer",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function fetchRawFile(
  repository: string,
  sha: string,
  path: string,
  token: string | null,
): Promise<string> {
  const encodedRepo = repository.split("/").map(encodeURIComponent).join("/");
  const encodedPath = path.split("/").map(encodeURIComponent).join("/");
  const response = await fetch(
    `https://raw.githubusercontent.com/${encodedRepo}/${sha}/${encodedPath}`,
    {
      headers: token
        ? {
            Authorization: `Bearer ${token}`,
            "User-Agent": "ProjectX-Analyzer",
          }
        : { "User-Agent": "ProjectX-Analyzer" },
      signal: AbortSignal.timeout(20000),
    },
  );
  if (response.status === 404) {
    return "";
  }
  if (!response.ok) {
    throw new Error(
      `GitHub source fetch failed with status ${response.status} for ${path}`,
    );
  }
  const content = await response.text();
  if (Buffer.byteLength(content, "utf8") > 512 * 1024) {
    throw new Error(`Source file exceeds the 512 KiB analysis limit: ${path}`);
  }
  return content;
}

async function fetchInitialPushChanges(
  job: GitHubEventJob,
  repository: string,
  afterSha: string,
  token: string | null,
): Promise<{ changes: DiffChange[]; additions: number; lateCommit: boolean }> {
  const commitResponse = await fetch(
    `https://api.github.com/repos/${repository}/commits/${afterSha}`,
    { headers: githubHeaders(token), signal: AbortSignal.timeout(30000) },
  );
  if (!commitResponse.ok) {
    throw new Error(
      `GitHub initial-commit request failed with status ${commitResponse.status}`,
    );
  }
  const commitData: unknown = await commitResponse.json();
  if (!isRecord(commitData)) {
    throw new Error("GitHub returned an invalid commit payload");
  }

  const parents = Array.isArray(commitData.parents) ? commitData.parents : [];
  let filesToAnalyze: Array<{
    path: string;
    status: string;
    additions?: number;
  }> = [];

  if (parents.length === 0 && Array.isArray(commitData.files)) {
    filesToAnalyze = commitData.files
      .filter(isRecord)
      .filter(
        (file) =>
          typeof file.filename === "string" && isSourcePath(file.filename),
      )
      .slice(0, 40)
      .map((file) => ({
        path: file.filename as string,
        status: typeof file.status === "string" ? file.status : "added",
        additions:
          typeof file.additions === "number" ? file.additions : undefined,
      }));
  } else {
    const treeResponse = await fetch(
      `https://api.github.com/repos/${repository}/git/trees/${afterSha}?recursive=1`,
      { headers: githubHeaders(token), signal: AbortSignal.timeout(30000) },
    );
    if (!treeResponse.ok) {
      throw new Error(
        `GitHub initial-tree request failed with status ${treeResponse.status}`,
      );
    }
    const tree: unknown = await treeResponse.json();
    if (isRecord(tree) && Array.isArray(tree.tree)) {
      filesToAnalyze = tree.tree
        .filter(isRecord)
        .filter(
          (entry) =>
            entry.type === "blob" &&
            typeof entry.path === "string" &&
            isSourcePath(entry.path),
        )
        .slice(0, 40)
        .map((entry) => ({ path: entry.path as string, status: "added" }));
    }
  }

  const changes = await Promise.all(
    filesToAnalyze.map(async (file): Promise<DiffChange> => {
      const after =
        file.status === "removed"
          ? ""
          : await fetchRawFile(
              job.repositoryFullName,
              afterSha,
              file.path,
              token,
            );
      const lineCount = after ? after.split(/\r?\n/).length : 0;
      return {
        path: file.path,
        before: "",
        after,
        additions: file.additions ?? lineCount,
      };
    }),
  );
  const additions = changes.reduce(
    (total, change) => total + change.additions,
    0,
  );
  const lastCommitAdditions =
    isRecord(commitData.stats) && typeof commitData.stats.additions === "number"
      ? commitData.stats.additions
      : 0;
  const lateCommit =
    job.commitCount > 1 &&
    additions >= 100 &&
    lastCommitAdditions >= Math.max(100, additions * 0.8);
  return { changes, additions, lateCommit };
}

async function fetchDiffChanges(
  job: GitHubEventJob,
  token: string | null,
): Promise<{ changes: DiffChange[]; additions: number; lateCommit: boolean }> {
  if (
    !job.afterSha ||
    !/^[a-f0-9]{40}$/i.test(job.afterSha) ||
    /^0+$/.test(job.afterSha)
  ) {
    return { changes: [], additions: 0, lateCommit: false };
  }

  const repository = job.repositoryFullName
    .split("/")
    .map(encodeURIComponent)
    .join("/");
  if (
    !job.beforeSha ||
    !/^[a-f0-9]{40}$/i.test(job.beforeSha) ||
    /^0+$/.test(job.beforeSha)
  ) {
    if (job.beforeSha && /^0+$/.test(job.beforeSha)) {
      return fetchInitialPushChanges(job, repository, job.afterSha, token);
    }
    return { changes: [], additions: 0, lateCommit: false };
  }

  const response = await fetch(
    `https://api.github.com/repos/${repository}/compare/${job.beforeSha}...${job.afterSha}`,
    { headers: githubHeaders(token), signal: AbortSignal.timeout(30000) },
  );
  if (!response.ok) {
    throw new Error(
      `GitHub compare request failed with status ${response.status}`,
    );
  }
  const comparison: unknown = await response.json();
  if (!isRecord(comparison) || !Array.isArray(comparison.files)) {
    throw new Error("GitHub compare response did not contain a file list");
  }

  const files = comparison.files
    .filter(isRecord)
    .filter(
      (file) =>
        typeof file.filename === "string" && isSourcePath(file.filename),
    )
    .slice(0, 40);
  const changes = await Promise.all(
    files.map(async (file): Promise<DiffChange> => {
      const path = file.filename as string;
      const status = typeof file.status === "string" ? file.status : "modified";
      const before =
        status === "added"
          ? ""
          : await fetchRawFile(
              job.repositoryFullName,
              job.beforeSha as string,
              path,
              token,
            );
      const after =
        status === "removed"
          ? ""
          : await fetchRawFile(
              job.repositoryFullName,
              job.afterSha as string,
              path,
              token,
            );
      return {
        path,
        before,
        after,
        additions: typeof file.additions === "number" ? file.additions : 0,
      };
    }),
  );
  const additions = files.reduce(
    (total, file) =>
      total + (typeof file.additions === "number" ? file.additions : 0),
    0,
  );
  const commitCount =
    isRecord(comparison) && Array.isArray(comparison.commits)
      ? comparison.commits.length
      : job.commitCount;
  let lateCommit = false;
  if (
    commitCount > 1 &&
    additions >= 100 &&
    Array.isArray(comparison.commits)
  ) {
    const lastCommit = comparison.commits[comparison.commits.length - 1];
    const lastSha =
      isRecord(lastCommit) && typeof lastCommit.sha === "string"
        ? lastCommit.sha
        : "";
    if (/^[a-f0-9]{40}$/i.test(lastSha)) {
      const commitResponse = await fetch(
        `https://api.github.com/repos/${repository}/commits/${lastSha}`,
        { headers: githubHeaders(token), signal: AbortSignal.timeout(20000) },
      );
      if (!commitResponse.ok) {
        throw new Error(
          `GitHub last-commit request failed with status ${commitResponse.status}`,
        );
      }
      const commitData: unknown = await commitResponse.json();
      const commitAdditions =
        isRecord(commitData) &&
        isRecord(commitData.stats) &&
        typeof commitData.stats.additions === "number"
          ? commitData.stats.additions
          : 0;
      lateCommit = commitAdditions >= Math.max(100, additions * 0.8);
    }
  }
  return { changes, additions, lateCommit };
}

async function analyzePush(
  teamId: string,
  job: GitHubEventJob,
  token: string | null,
): Promise<DiffAnalysis> {
  const diff = await fetchDiffChanges(job, token);
  const previousZeroScoreEvents = await prisma.contributionEvent.findMany({
    where: { teamId, eventType: "push", astScore: 0 },
    orderBy: { createdAt: "desc" },
    take: 5,
    select: { id: true },
  });
  return analyzerPost<DiffAnalysis>("/analyze/diff", {
    changes: diff.changes,
    commit_count: job.commitCount,
    late_commit: diff.lateCommit,
    recent_zero_progress_count: previousZeroScoreEvents.length,
  });
}

async function syncReadme(
  teamId: string,
  courseId: string,
  job: GitHubEventJob,
  token: string | null,
): Promise<void> {
  if (!job.readmeChanged) {
    return;
  }
  if (job.readmeRemoved) {
    await prisma.team.update({
      where: { id: teamId },
      data: { readmeContent: null },
    });
    await prisma.readmeEmbedding.deleteMany({ where: { teamId } });
    return;
  }

  const branch = job.defaultBranch || job.ref?.replace(/^refs\/heads\//, "");
  if (!branch) {
    throw new Error(
      `Cannot determine branch for README sync on ${job.repositoryFullName}`,
    );
  }
  const repositoryPath = job.repositoryFullName
    .split("/")
    .map(encodeURIComponent)
    .join("/");
  const branchPath = branch.split("/").map(encodeURIComponent).join("/");
  const candidateFile = job.readmePath?.trim() || "README.md";
  const encodedReadmePath = candidateFile
    .split("/")
    .map(encodeURIComponent)
    .join("/");

  let response = await fetch(
    `https://raw.githubusercontent.com/${repositoryPath}/${branchPath}/${encodedReadmePath}`,
    {
      headers: {
        Accept: "text/plain",
        "User-Agent": "ProjectX-Webhook",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      signal: AbortSignal.timeout(15000),
    },
  );
  if (response.status === 404) {
    response = await fetch(
      `https://api.github.com/repos/${repositoryPath}/readme?ref=${encodeURIComponent(branch)}`,
      {
        headers: {
          Accept: "application/vnd.github.raw+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "ProjectX-Webhook",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        signal: AbortSignal.timeout(15000),
      },
    );
  }
  if (!response.ok) {
    throw new Error(
      `GitHub README fetch failed with status ${response.status}`,
    );
  }

  const readmeContent = await response.text();
  if (Buffer.byteLength(readmeContent, "utf8") > 1024 * 1024) {
    throw new Error(
      `README exceeds the 1 MiB sync limit for ${job.repositoryFullName}`,
    );
  }
  await prisma.team.update({ where: { id: teamId }, data: { readmeContent } });
  if (readmeContent.trim()) {
    await analyzerPost("/embed/readme", {
      team_id: teamId,
      course_id: courseId,
      text: readmeContent,
    });
  } else {
    await prisma.readmeEmbedding.deleteMany({ where: { teamId } });
  }
}

async function resolveWebhookToken(
  teamId: string,
  courseId: string,
  repositoryUrl: string,
  senderUserId: string | undefined,
): Promise<string | null> {
  const parsed = parseAndNormalizeGitHubRepoUrl(repositoryUrl);
  const access = await resolveRepositoryAccess({
    owner: parsed.owner,
    repo: parsed.repo,
    teamId,
    courseId,
    preferredUserIds: senderUserId ? [senderUserId] : [],
  });
  return access.token;
}

export async function processGitHubEvent(
  job: Job<GitHubEventJob>,
): Promise<void> {
  const team = await prisma.team.findFirst({
    where: {
      githubRepoUrl: { equals: job.data.repositoryUrl, mode: "insensitive" },
    },
    select: { id: true, courseId: true },
  });
  if (!team) {
    console.warn(
      `Ignoring GitHub delivery for an unlinked repository: ${job.data.repositoryUrl}`,
    );
    return;
  }

  const member = job.data.senderGithubId
    ? await prisma.teamMember.findFirst({
        where: { teamId: team.id, courseId: team.courseId, user: { githubId: job.data.senderGithubId, role: "STUDENT" } },
        select: { userId: true },
      })
    : null;

  const existing = await prisma.contributionEvent.findUnique({
    where: { externalId: job.data.deliveryId },
    select: { id: true },
  });
  const needsGitHubAccess =
    job.data.eventType === "push" ||
    (job.data.readmeChanged && !job.data.readmeRemoved);
  const token = needsGitHubAccess
    ? await resolveWebhookToken(
        team.id,
        team.courseId,
        job.data.repositoryUrl,
        member?.userId,
      )
    : null;

  if (existing) {
    await syncReadme(team.id, team.courseId, job.data, token);
    return;
  }

  const analysis =
    job.data.eventType === "push"
      ? await analyzePush(team.id, job.data, token)
      : null;
  try {
    await prisma.contributionEvent.create({
      data: {
        teamId: team.id,
        userId: member?.userId,
        eventType: job.data.eventType,
        externalId: job.data.deliveryId,
        metadata: { ...job.data.metadata, attribution: member ? "team_member" : "external" },
        anomalyFlags: [...(analysis?.anomalyFlags ?? []), ...(member ? [] : ["EXTERNAL_CONTRIBUTION"])],
        ...(analysis
          ? {
              astScore: analysis.score,
              astBreakdown: analysis.breakdown,
            }
          : {}),
      },
    });
  } catch (error) {
    if (
      !(error instanceof Prisma.PrismaClientKnownRequestError) ||
      error.code !== "P2002"
    ) {
      throw error;
    }
  }

  await syncReadme(team.id, team.courseId, job.data, token);
}

let githubEventsWorker: Worker<GitHubEventJob> | undefined;
export function startGitHubEventsWorker() {
  githubEventsWorker = new Worker<GitHubEventJob>(queueName, processGitHubEvent, {
    connection: redisConnection, concurrency: 1,
  });
  githubEventsWorker.on("failed", (job, error) => {
    console.error(`GitHub event job ${job?.id ?? "unknown"} failed`, error);
  });
  githubEventsWorker.on("error", (error) => console.error("GitHub event worker error", error));
}

export async function closeGitHubEventsQueue(): Promise<void> {
  await Promise.all([githubEventsWorker?.close(), githubEventsQueue.close()]);
}
