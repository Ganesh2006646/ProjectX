import type { Role } from "@prisma/client";

export type GitHubRepoErrorCode =
  | "INVALID_URL"
  | "GITHUB_REAUTH_REQUIRED"
  | "INSUFFICIENT_GITHUB_PERMISSIONS"
  | "REPO_NOT_FOUND"
  | "GITHUB_UPSTREAM_ERROR";

export class GitHubRepoError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: GitHubRepoErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "GitHubRepoError";
  }
}

export type ParsedGitHubRepo = {
  owner: string;
  repo: string;
  normalizedUrl: string;
};

export type VerifiedGitHubRepo = {
  canonicalUrl: string;
  owner: string;
  repo: string;
  defaultBranch: string;
  isPrivate: boolean;
};

type GitHubRepoPayload = {
  html_url?: unknown;
  full_name?: unknown;
  default_branch?: unknown;
  private?: unknown;
  permissions?: {
    admin?: unknown;
    maintain?: unknown;
    push?: unknown;
    triage?: unknown;
    pull?: unknown;
  };
};

const MAX_README_BYTES = 1024 * 1024;
const OWNER_SEGMENT = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,38})$/;
const REPO_SEGMENT = /^[a-zA-Z0-9._-]{1,100}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseAndNormalizeGitHubRepoUrl(
  rawInput: string,
): ParsedGitHubRepo {
  const trimmed = rawInput.trim();
  if (!trimmed || trimmed.length > 500) {
    throw new GitHubRepoError(
      400,
      "INVALID_URL",
      "Enter a valid GitHub repository URL such as https://github.com/owner/repo",
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new GitHubRepoError(
      400,
      "INVALID_URL",
      "Enter a valid GitHub repository URL such as https://github.com/owner/repo",
    );
  }

  if (
    parsed.protocol !== "https:" ||
    parsed.hostname.toLowerCase() !== "github.com" ||
    parsed.username ||
    parsed.password ||
    parsed.port ||
    parsed.search ||
    parsed.hash
  ) {
    throw new GitHubRepoError(
      400,
      "INVALID_URL",
      "Only https://github.com/<owner>/<repo> repository URLs are supported",
    );
  }

  const segments = parsed.pathname.split("/").filter(Boolean);
  if (segments.length !== 2) {
    throw new GitHubRepoError(
      400,
      "INVALID_URL",
      "Repository URL must point to https://github.com/<owner>/<repo>",
    );
  }

  let owner: string;
  let repo: string;
  try {
    owner = decodeURIComponent(segments[0]);
    repo = decodeURIComponent(segments[1]).replace(/\.git$/i, "");
  } catch {
    throw new GitHubRepoError(
      400,
      "INVALID_URL",
      "Repository URL contains invalid encoding",
    );
  }

  if (
    !OWNER_SEGMENT.test(owner) ||
    !REPO_SEGMENT.test(repo) ||
    repo === "." ||
    repo === ".."
  ) {
    throw new GitHubRepoError(
      400,
      "INVALID_URL",
      "Repository owner or name contains unsupported characters",
    );
  }

  return {
    owner,
    repo,
    normalizedUrl: `https://github.com/${owner}/${repo}`,
  };
}

export function hasRequiredRepoPermission(
  role: Role,
  permissions: GitHubRepoPayload["permissions"],
): boolean {
  if (!isRecord(permissions)) {
    return false;
  }
  const hasRead = Boolean(
    permissions.pull ||
    permissions.push ||
    permissions.maintain ||
    permissions.admin,
  );
  const hasWrite = Boolean(
    permissions.push || permissions.maintain || permissions.admin,
  );
  return role === "STUDENT" ? hasWrite : hasRead;
}

export function parseOAuthScopes(headerValue: string | null): string[] | null {
  if (headerValue === null) {
    return null;
  }
  return headerValue
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

export async function verifyGitHubRepositoryAccess(options: {
  owner: string;
  repo: string;
  accessToken: string;
  userRole: Role;
}): Promise<VerifiedGitHubRepo> {
  const { owner, repo, accessToken, userRole } = options;
  const response = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "ProjectX-Repo-Link",
      },
      signal: AbortSignal.timeout(15000),
    },
  );

  if (response.status === 401) {
    throw new GitHubRepoError(
      401,
      "GITHUB_REAUTH_REQUIRED",
      "Your GitHub authorization expired or was revoked. Please sign in with GitHub again.",
    );
  }

  const scopes = parseOAuthScopes(response.headers.get("x-oauth-scopes"));
  if (response.status === 403) {
    if (scopes !== null && !scopes.includes("repo")) {
      throw new GitHubRepoError(
        403,
        "GITHUB_REAUTH_REQUIRED",
        "Please reauthorize with GitHub to grant repository access permissions.",
      );
    }
    throw new GitHubRepoError(
      403,
      "INSUFFICIENT_GITHUB_PERMISSIONS",
      "GitHub denied access to this repository for your account.",
    );
  }

  if (response.status === 404) {
    if (scopes !== null && !scopes.includes("repo")) {
      throw new GitHubRepoError(
        403,
        "GITHUB_REAUTH_REQUIRED",
        "Repository not accessible with your current GitHub permissions. Reauthorize with GitHub to access private repositories.",
      );
    }
    throw new GitHubRepoError(
      404,
      "REPO_NOT_FOUND",
      "GitHub repository was not found, or your GitHub account does not have access to it.",
    );
  }

  if (!response.ok) {
    throw new GitHubRepoError(
      502,
      "GITHUB_UPSTREAM_ERROR",
      "Unable to verify the repository with GitHub right now.",
    );
  }

  if (scopes !== null && !scopes.includes("repo")) {
    throw new GitHubRepoError(
      403,
      "GITHUB_REAUTH_REQUIRED",
      "Your GitHub session is missing repository verification permissions. Please reconnect with GitHub.",
    );
  }

  const payload = (await response.json()) as GitHubRepoPayload;
  if (!isRecord(payload) || typeof payload.html_url !== "string") {
    throw new GitHubRepoError(
      502,
      "GITHUB_UPSTREAM_ERROR",
      "GitHub returned an unexpected repository response.",
    );
  }

  if (!hasRequiredRepoPermission(userRole, payload.permissions)) {
    throw new GitHubRepoError(
      403,
      "INSUFFICIENT_GITHUB_PERMISSIONS",
      userRole === "STUDENT"
        ? "You need write, maintain, or admin permission on this GitHub repository to link it."
        : "Your GitHub account needs at least read (pull) access to verify and link this repository.",
    );
  }

  const canonicalParsed = parseAndNormalizeGitHubRepoUrl(payload.html_url);
  const defaultBranch =
    typeof payload.default_branch === "string" && payload.default_branch.trim()
      ? payload.default_branch.trim()
      : "main";

  return {
    canonicalUrl: canonicalParsed.normalizedUrl,
    owner: canonicalParsed.owner,
    repo: canonicalParsed.repo,
    defaultBranch,
    isPrivate: Boolean(payload.private),
  };
}

export async function fetchGitHubRepositoryReadme(options: {
  owner: string;
  repo: string;
  accessToken: string;
}): Promise<string | null> {
  const { owner, repo, accessToken } = options;
  const response = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/readme`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/vnd.github.raw+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "ProjectX-Repo-Link",
      },
      signal: AbortSignal.timeout(15000),
    },
  );

  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new GitHubRepoError(
      502,
      "GITHUB_UPSTREAM_ERROR",
      `Unable to sync README from GitHub (status ${response.status}).`,
    );
  }

  const content = await response.text();
  if (Buffer.byteLength(content, "utf8") > MAX_README_BYTES) {
    throw new GitHubRepoError(
      400,
      "INVALID_URL",
      "Repository README exceeds the 1 MiB sync limit.",
    );
  }
  return content;
}
