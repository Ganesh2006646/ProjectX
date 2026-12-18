import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import type { AuthUser } from "./auth";

export const showcaseSelect = {
  id: true,
  courseId: true,
  name: true,
  description: true,
  githubRepoUrl: true,
  readmeContent: true,
  isPublishedToShowcase: true,
  showcaseEndorsedById: true,
  showcaseApprovedById: true,
  showcaseSummary: true,
  showcaseTags: true,
  demoUrl: true,
  members: { orderBy: [{ joinedAt: "asc" }, { userId: "asc" }], take: 1, select: { userId: true } },
} satisfies Prisma.TeamSelect;

type Showcase = Prisma.TeamGetPayload<{ select: typeof showcaseSelect }>;

const secretPatterns = [
  /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/i,
  /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[A-Za-z0-9_-]{35}|xox[baprs]-[A-Za-z0-9-]{10,}|sk_(?:live|test)_[A-Za-z0-9]{16,})\b/,
  /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{12,}\b/,
  /\b(?:api[_ -]?key|(?:access[_ -]?)?token|secret|password|authorization)\s*[:=]\s*["']?(?:bearer\s+)?[A-Za-z0-9_+/.-]{12,}/i,
  /\b(?:postgres(?:ql)?|rediss?|https?):\/\/[^\s/:]+:[^\s/@]+@/i,
];

export function containsShowcaseSecret(text: string) {
  return secretPatterns.some((pattern) => pattern.test(text));
}

export function showcaseContent(team: Showcase) {
  return [team.name, team.description, team.githubRepoUrl, team.readmeContent,
    team.showcaseSummary, ...team.showcaseTags, team.demoUrl].join("\n");
}

export function presentShowcase(team: Showcase, user: AuthUser) {
  return {
    id: team.id,
    isPublishedToShowcase: team.isPublishedToShowcase,
    facultyEndorsed: Boolean(team.showcaseEndorsedById),
    leadApproved: Boolean(team.showcaseApprovedById),
    canEndorse: user.role !== "STUDENT",
    canApprove: team.members[0]?.userId === user.id && user.role === "STUDENT",
    revision: createHash("sha256").update(JSON.stringify([
      team.name, team.description, team.githubRepoUrl, team.readmeContent,
      team.showcaseSummary, team.showcaseTags, team.demoUrl,
    ])).digest("hex"),
    showcaseSummary: team.showcaseSummary,
    showcaseTags: team.showcaseTags,
    demoUrl: team.demoUrl,
  };
}
