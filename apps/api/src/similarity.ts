import { Prisma } from "@prisma/client";
import { analyzerPost } from "./analyzer-client";
import { prisma } from "./db";
import { resolveRepositoryAccess } from "./github-access";
import { parseAndNormalizeGitHubRepoUrl } from "./github-repo";

type RepositoryFile = { path: string; content: string };
type WinnowingResult = {
  score: number;
  matched_fingerprints: number;
  details?: unknown;
};
type ReadmePair = { teamAId: string; teamBId: string; readmeScore: number };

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
const maxRepositoryFiles = 20;
const maxFileBytes = 256 * 1024;
const maxTotalBytes = 512 * 1024;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function apiHeaders(token: string | null): HeadersInit {
  return {
    Accept: "application/vnd.github+json",
    "User-Agent": "ProjectX-Similarity",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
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

async function fetchRepositoryFiles(options: {
  teamId: string;
  courseId: string;
  repositoryUrl: string;
  requesterUserId?: string;
  signal: AbortSignal;
}): Promise<RepositoryFile[]> {
  const signalFor = (ms: number) => AbortSignal.any([options.signal, AbortSignal.timeout(ms)]);
  const { owner, repo } = parseAndNormalizeGitHubRepoUrl(options.repositoryUrl);
  const access = await resolveRepositoryAccess({
    owner,
    repo,
    teamId: options.teamId,
    courseId: options.courseId,
    preferredUserIds: options.requesterUserId ? [options.requesterUserId] : [],
    signal: options.signal,
  });
  const base = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  let defaultBranch = access.defaultBranch ?? "";
  if (!defaultBranch) {
    const repositoryResponse = await fetch(base, {
      headers: apiHeaders(access.token),
      signal: signalFor(20000),
    });
    if (!repositoryResponse.ok) {
      throw new Error(
        `GitHub repository request failed with status ${repositoryResponse.status} for ${owner}/${repo}`,
      );
    }
    const repositoryData: unknown = await repositoryResponse.json();
    defaultBranch =
      isRecord(repositoryData) &&
      typeof repositoryData.default_branch === "string"
        ? repositoryData.default_branch
        : "";
  }
  if (!defaultBranch) {
    throw new Error(`GitHub returned no default branch for ${owner}/${repo}`);
  }
  const branchPath = defaultBranch.split("/").map(encodeURIComponent).join("/");
  const branchResponse = await fetch(`${base}/branches/${branchPath}`, {
    headers: apiHeaders(access.token),
    signal: signalFor(20000),
  });
  if (!branchResponse.ok) {
    throw new Error(
      `GitHub branch request failed with status ${branchResponse.status} for ${owner}/${repo}`,
    );
  }
  const branchData: unknown = await branchResponse.json();
  const headSha =
    isRecord(branchData) &&
    isRecord(branchData.commit) &&
    typeof branchData.commit.sha === "string"
      ? branchData.commit.sha
      : "";
  if (!headSha) {
    throw new Error(
      `GitHub returned no commit for ${owner}/${repo}'s default branch`,
    );
  }
  const treeResponse = await fetch(`${base}/git/trees/${headSha}?recursive=1`, {
    headers: apiHeaders(access.token),
    signal: signalFor(30000),
  });
  if (!treeResponse.ok) {
    throw new Error(
      `GitHub repository tree request failed with status ${treeResponse.status} for ${owner}/${repo}`,
    );
  }
  const tree: unknown = await treeResponse.json();
  if (!isRecord(tree) || !Array.isArray(tree.tree)) {
    throw new Error(
      `GitHub returned an invalid repository tree for ${owner}/${repo}`,
    );
  }
  const paths = tree.tree
    .filter(isRecord)
    .filter(
      (entry) =>
        entry.type === "blob" &&
        typeof entry.path === "string" &&
        (typeof entry.size !== "number" || entry.size <= maxFileBytes) &&
        isSourcePath(entry.path),
    )
    .map((entry) => entry.path as string)
    .slice(0, maxRepositoryFiles);

  let totalBytes = 0;
  const files: RepositoryFile[] = [];
  for (const path of paths) {
    const encodedPath = path.split("/").map(encodeURIComponent).join("/");
    const response = await fetch(
      `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${headSha}/${encodedPath}`,
      {
        headers: access.token
          ? {
              Authorization: `Bearer ${access.token}`,
              "User-Agent": "ProjectX-Similarity",
            }
          : { "User-Agent": "ProjectX-Similarity" },
        signal: signalFor(20000),
      },
    );
    if (!response.ok) {
      throw new Error(
        `GitHub source fetch failed with status ${response.status} for ${path}`,
      );
    }
    const content = await response.text();
    const bytes = Buffer.byteLength(content, "utf8");
    if (bytes > maxFileBytes || totalBytes + bytes > maxTotalBytes) {
      break;
    }
    totalBytes += bytes;
    files.push({ path, content });
  }
  return files;
}

export async function runCourseSimilarity(
  courseId: string,
  requesterUserId?: string,
  signal = AbortSignal.timeout(10 * 60_000),
) {
  const maxTeams = 32;
  const teams = await prisma.team.findMany({
    where: { courseId, readmeContent: { not: null, notIn: [""] } },
    orderBy: { id: "asc" },
    take: maxTeams + 1,
    select: { id: true, name: true, githubRepoUrl: true, readmeContent: true },
  });
  if (teams.length > maxTeams) throw new Error(`Similarity supports up to ${maxTeams} teams per run`);
  if (teams.length < 2) {
    await prisma.similarityReport.deleteMany({ where: { courseId } });
    return [];
  }

  for (const team of teams) {
    await analyzerPost("/embed/readme", {
      team_id: team.id,
      course_id: courseId,
      text: team.readmeContent,
    }, signal);
  }
  const readmePairs = await prisma.$queryRaw<ReadmePair[]>(Prisma.sql`
    SELECT a."teamId" AS "teamAId",
           b."teamId" AS "teamBId",
           1 - (a.embedding <=> b.embedding) AS "readmeScore"
    FROM "ReadmeEmbedding" a
    JOIN "ReadmeEmbedding" b ON a."teamId" < b."teamId"
    WHERE a."courseId" = ${courseId}
      AND b."courseId" = ${courseId}
      AND a."teamId" IN (${Prisma.join(teams.map((team) => team.id))})
      AND b."teamId" IN (${Prisma.join(teams.map((team) => team.id))})
  `);
  const readmeByPair = new Map(
    readmePairs.map((pair) => [
      `${pair.teamAId}:${pair.teamBId}`,
      pair.readmeScore,
    ]),
  );
  const filesByTeam = new Map<string, RepositoryFile[]>();
  for (const team of teams) {
    if (team.githubRepoUrl) {
      filesByTeam.set(
        team.id,
        await fetchRepositoryFiles({
          teamId: team.id,
          courseId,
          repositoryUrl: team.githubRepoUrl,
          requesterUserId,
          signal,
        }),
      );
    }
  }

  const writes = [];
  for (let first = 0; first < teams.length; first += 1) {
    for (let second = first + 1; second < teams.length; second += 1) {
      signal.throwIfAborted();
      const teamA = teams[first];
      const teamB = teams[second];
      const key = `${teamA.id}:${teamB.id}`;
      const filesA = filesByTeam.get(teamA.id) ?? [];
      const filesB = filesByTeam.get(teamB.id) ?? [];
      const winnowing =
        filesA.length > 0 && filesB.length > 0
          ? await analyzerPost<WinnowingResult>("/similarity/winnowing", {
              filesA,
              filesB,
            }, signal)
          : {
              score: 0,
              matched_fingerprints: 0,
              details: { reason: "Source repositories are not linked" },
            };
      const readmeScore = readmeByPair.get(key);
      if (typeof readmeScore !== "number") {
        throw new Error(`README embedding pair was not returned for ${key}`);
      }
      const details: Prisma.InputJsonObject = {
        teamA: teamA.name,
        teamB: teamB.name,
        ...(isRecord(winnowing.details)
          ? (winnowing.details as Prisma.InputJsonObject)
          : {}),
      };
      writes.push(prisma.similarityReport.upsert({
        where: {
          courseId_teamAId_teamBId: {
            courseId,
            teamAId: teamA.id,
            teamBId: teamB.id,
          },
        },
        create: {
          courseId,
          teamAId: teamA.id,
          teamBId: teamB.id,
          readmeScore,
          winnowingScore: winnowing.score,
          matchedFingerprints: winnowing.matched_fingerprints,
          details,
        },
        update: {
          readmeScore,
          winnowingScore: winnowing.score,
          matchedFingerprints: winnowing.matched_fingerprints,
          details,
          createdAt: new Date(),
        },
        include: {
          teamA: { select: { id: true, name: true } },
          teamB: { select: { id: true, name: true } },
        },
      }));
    }
  }
  signal.throwIfAborted();
  const teamIds = teams.map((team) => team.id);
  const [, ...reports] = await prisma.$transaction([
    prisma.similarityReport.deleteMany({ where: { courseId, OR: [
      { teamAId: { notIn: teamIds } }, { teamBId: { notIn: teamIds } },
    ] } }),
    ...writes,
  ]);
  return reports.sort((a, b) => b.readmeScore - a.readmeScore);
}
