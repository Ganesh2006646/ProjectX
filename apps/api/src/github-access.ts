import { config } from "./config";
import { prisma } from "./db";
import { hasRequiredRepoPermission, parseOAuthScopes } from "./github-repo";
import { decryptGitHubToken } from "./token-crypto";

export type ResolvedRepositoryAccess = {
  token: string | null;
  defaultBranch?: string;
  isPrivate?: boolean;
  source: "user_oauth" | "global_token" | "public";
};

type TokenCandidate = {
  userId: string;
  encryptedToken: string;
};

type RepoPayload = {
  private?: unknown;
  default_branch?: unknown;
  permissions?: {
    admin?: unknown;
    maintain?: unknown;
    push?: unknown;
    triage?: unknown;
    pull?: unknown;
  };
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function collectAuthorizedTokenCandidates(options: {
  teamId?: string;
  courseId?: string;
  preferredUserIds?: Array<string | null | undefined>;
}): Promise<TokenCandidate[]> {
  const orderedUserIds: string[] = [];
  const tokenByUserId = new Map<string, string>();
  const authorizedUserIds = new Set<string>();

  if (options.teamId && typeof prisma.teamMember?.findMany === "function") {
    const members = await prisma.teamMember.findMany({
      where: { teamId: options.teamId },
      orderBy: { user: { updatedAt: "desc" } },
      select: {
        userId: true,
        user: { select: { id: true, githubAccessTokenEncrypted: true } },
      },
    });
    if (Array.isArray(members)) {
      for (const member of members) {
        authorizedUserIds.add(member.userId);
        if (member.user?.githubAccessTokenEncrypted) {
          tokenByUserId.set(
            member.userId,
            member.user.githubAccessTokenEncrypted,
          );
          orderedUserIds.push(member.userId);
        }
      }
    }
  }

  let resolvedCourseId = options.courseId;
  if (
    !resolvedCourseId &&
    options.teamId &&
    typeof prisma.team?.findUnique === "function"
  ) {
    const team = await prisma.team.findUnique({
      where: { id: options.teamId },
      select: { courseId: true },
    });
    resolvedCourseId = team?.courseId;
  }

  if (resolvedCourseId && typeof prisma.course?.findUnique === "function") {
    const course = await prisma.course.findUnique({
      where: { id: resolvedCourseId },
      select: {
        owner: { select: { id: true, githubAccessTokenEncrypted: true } },
        memberships: {
          where: { user: { role: { in: ["ADMIN", "FACULTY", "INSTRUCTOR"] } } },
          select: {
            userId: true,
            user: { select: { id: true, githubAccessTokenEncrypted: true } },
          },
        },
      },
    });
    if (course?.owner) {
      authorizedUserIds.add(course.owner.id);
      if (
        course.owner.githubAccessTokenEncrypted &&
        !tokenByUserId.has(course.owner.id)
      ) {
        tokenByUserId.set(
          course.owner.id,
          course.owner.githubAccessTokenEncrypted,
        );
        orderedUserIds.push(course.owner.id);
      }
    }
    if (Array.isArray(course?.memberships)) {
      for (const membership of course.memberships) {
        authorizedUserIds.add(membership.userId);
        if (
          membership.user?.githubAccessTokenEncrypted &&
          !tokenByUserId.has(membership.userId)
        ) {
          tokenByUserId.set(
            membership.userId,
            membership.user.githubAccessTokenEncrypted,
          );
          orderedUserIds.push(membership.userId);
        }
      }
    }
  }

  // Only prioritize preferred users who belong to the team/course (or are verified ADMINs).
  const prioritized: string[] = [];
  const seen = new Set<string>();
  for (const preferredId of options.preferredUserIds ?? []) {
    if (!preferredId || seen.has(preferredId)) continue;
    if (authorizedUserIds.has(preferredId)) {
      seen.add(preferredId);
      prioritized.push(preferredId);
      continue;
    }
    if (typeof prisma.user?.findUnique === "function") {
      const user = await prisma.user.findUnique({
        where: { id: preferredId },
        select: { id: true, role: true, githubAccessTokenEncrypted: true },
      });
      if (user?.role === "ADMIN" && user.githubAccessTokenEncrypted) {
        seen.add(user.id);
        tokenByUserId.set(user.id, user.githubAccessTokenEncrypted);
        prioritized.push(user.id);
      }
    }
  }

  for (const userId of orderedUserIds) {
    if (!seen.has(userId)) {
      seen.add(userId);
      prioritized.push(userId);
    }
  }

  return prioritized
    .map((userId) => {
      const encryptedToken = tokenByUserId.get(userId);
      return encryptedToken ? { userId, encryptedToken } : null;
    })
    .filter((entry): entry is TokenCandidate => entry !== null);
}

async function verifyReadAccessWithToken(
  owner: string,
  repo: string,
  token: string,
  signal?: AbortSignal,
): Promise<
  { ok: true; defaultBranch: string; isPrivate: boolean } | { ok: false }
> {
  let response: Response;
  try {
    response = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "ProjectX-Repo-Access",
        },
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
      },
    );
  } catch {
    return { ok: false };
  }

  if (!response.ok) {
    return { ok: false };
  }

  const payload = (await response.json()) as RepoPayload;
  if (!isRecord(payload)) {
    return { ok: false };
  }

  const isPrivate = Boolean(payload.private);
  const scopes = parseOAuthScopes(response.headers.get("x-oauth-scopes"));
  if (isPrivate && scopes !== null && !scopes.includes("repo")) {
    return { ok: false };
  }

  if (
    isRecord(payload.permissions) &&
    !hasRequiredRepoPermission("FACULTY", payload.permissions)
  ) {
    return { ok: false };
  }

  const defaultBranch =
    typeof payload.default_branch === "string" && payload.default_branch.trim()
      ? payload.default_branch.trim()
      : "main";
  return { ok: true, defaultBranch, isPrivate };
}

/**
 * Resolves an authorized GitHub access token for reading repository metadata, diffs, and READMEs.
 * Prefers authorized team members / course faculty OAuth tokens over the global fallback token,
 * falling back to unauthenticated public access when no token is configured.
 */
export async function resolveRepositoryAccess(options: {
  owner: string;
  repo: string;
  teamId?: string;
  courseId?: string;
  preferredUserIds?: Array<string | null | undefined>;
  signal?: AbortSignal;
}): Promise<ResolvedRepositoryAccess> {
  const candidates = await collectAuthorizedTokenCandidates({
    teamId: options.teamId,
    courseId: options.courseId,
    preferredUserIds: options.preferredUserIds,
  });

  for (const candidate of candidates) {
    options.signal?.throwIfAborted();
    let token: string;
    try {
      token = decryptGitHubToken(candidate.encryptedToken);
    } catch {
      continue;
    }

    const verified = await verifyReadAccessWithToken(
      options.owner,
      options.repo,
      token,
      options.signal,
    );
    if (verified.ok) {
      return {
        token,
        defaultBranch: verified.defaultBranch,
        isPrivate: verified.isPrivate,
        source: "user_oauth",
      };
    }
  }

  const globalToken = config.githubReadmeToken?.trim();
  if (globalToken) {
    return { token: globalToken, source: "global_token" };
  }

  return { token: null, source: "public" };
}
