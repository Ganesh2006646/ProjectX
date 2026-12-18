import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test, expect, type BrowserContext } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import jwt from "jsonwebtoken";
import { e2eEnvironment, secret, webOrigin } from "./environment";

const prisma = new PrismaClient({ datasourceUrl: e2eEnvironment.DATABASE_URL });
const prefix = `browser-${randomUUID().slice(0, 8)}`;
const courseId = `${prefix}-course`;
const studentId = `${prefix}-student`;
const facultyId = `${prefix}-faculty`;
const homeTeam = `${prefix}-team`;
const otherTeam = `${prefix}-other`;
const coursePath = `/courses/${courseId}`;

function signIn(context: BrowserContext, id: string) {
  return context.addCookies([{ name: "session", url: webOrigin, httpOnly: true,
    value: jwt.sign({ version: 0 }, secret, { subject: id, expiresIn: "1h" }),
  }]);
}

test.beforeAll(async () => {
  await prisma.user.createMany({ data: [
    { id: studentId, name: "Browser Student", githubId: studentId, email: `${studentId}@example.test` },
    { id: facultyId, name: "Browser Faculty", githubId: facultyId, email: `${facultyId}@example.test`, role: "FACULTY" },
  ] });
  await prisma.course.create({ data: { id: courseId, name: "Browser Testing Course", ownerId: facultyId, joinCode: prefix,
    memberships: { create: { userId: studentId } },
  } });
  await prisma.team.create({ data: { id: homeTeam, name: "Browser Team Atlas", courseId,
    members: { create: { course: { connect: { id: courseId } }, user: { connect: { id: studentId } } } },
    boardColumns: { create: { title: "To do", position: 0 } },
    isPublishedToShowcase: true, showcaseApprovedById: studentId, showcaseEndorsedById: facultyId,
    showcaseSummary: "A browser-tested public project.", showcaseTags: ["testing"],
  } });
  await prisma.team.create({ data: { id: otherTeam, name: "Private Browser Team", courseId } });
  await prisma.project.create({ data: { courseId, createdById: facultyId, title: "Browser capstone", description: "Submit a project revision.",
    status: "ACTIVE", assignments: { create: { teamId: homeTeam } },
  } });
});

test.afterAll(async () => {
  try {
    await prisma.submission.deleteMany({ where: { assignment: { project: { courseId } } } });
    await prisma.rubricEvaluation.deleteMany({ where: { courseId } });
    await prisma.course.deleteMany({ where: { id: courseId } });
    await prisma.user.deleteMany({ where: { id: { in: [studentId, facultyId] } } });
  } finally {
    await prisma.$disconnect();
  }
});

test("student submits versions and is denied access to another team's workspace on mobile", async ({ page, context }) => {
  await signIn(context, studentId);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${coursePath}/global`);
  await expect(page.getByRole("heading", { name: "Projects and submissions" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Faculty Evaluation Console" })).toHaveCount(0);
  await page.getByRole("textbox", { name: "Submission notes" }).fill("First version from the student workspace");
  await page.getByRole("button", { name: "Submit version" }).click();
  await expect(page.getByText("Version 1 · Submitted · Browser Student")).toBeVisible();
  await page.getByRole("textbox", { name: "Submission notes" }).fill("Updated student version");
  await page.getByRole("button", { name: "Submit version" }).click();
  await expect(page.getByText("Version 2 · Submitted · Browser Student")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.goto(`${coursePath}/teams/${otherTeam}`);
  await expect(page.getByText(/do not have access|access denied/i).first()).toBeVisible();
});

test("faculty rotates enrollment codes, polls similarity and opens the evaluation console", async ({ page, context }) => {
  await signIn(context, facultyId);
  await page.goto(`${coursePath}/global`);
  await page.getByRole("button", { name: "Rotate join code" }).click();
  await expect(page.getByText("Join code rotated.")).toBeVisible();
  await page.getByRole("button", { name: "Run similarity check" }).click();
  await expect(page.getByText("Similarity check complete.")).toBeVisible({ timeout: 15_000 });
  await page.getByRole("link", { name: "Faculty Evaluation Console" }).click();
  await page.getByRole("tab", { name: "Interactive Rubric" }).click();
  await page.getByRole("button", { name: "Save evaluation" }).click();
  await expect(page.getByText("Rubric evaluation saved.")).toBeVisible();
  await expect(page.getByText("Rubric criteria are locked because grading has started.")).toBeVisible();
  const [csv] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export Course CSV" }).click()]);
  expect(await readFile(await csv.path(), "utf8")).toContain("Browser Team Atlas");
  const [pdf] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export Team PDF" }).click()]);
  expect((await readFile(await pdf.path())).subarray(0, 5).toString("ascii")).toBe("%PDF-");
});

test("showcase exposes the public summary and protected work redirects to sign-in", async ({ page, context }) => {
  await page.goto(`/showcase/${homeTeam}`);
  await expect(page.getByText("A browser-tested public project.")).toBeVisible();
  await page.goto(`${coursePath}/global`);
  await expect(page).toHaveURL(/\/login\?returnTo=/);
  const signIn = page.getByRole("link", { name: "Continue with GitHub" });
  await expect(signIn).toHaveAttribute("href", /returnTo=/);
  const oauth = await page.request.get((await signIn.getAttribute("href"))!, { maxRedirects: 0 });
  expect(oauth.status()).toBe(302);
  const redirect = new URL(oauth.headers().location);
  expect(redirect.searchParams.get("redirect_uri")).toBe(`${webOrigin}/backend/auth/github/callback`);
  expect((await context.cookies()).find((entry) => entry.name === "github_oauth_state")).toMatchObject({
    value: redirect.searchParams.get("state"), httpOnly: true, sameSite: "Lax",
  });
});
