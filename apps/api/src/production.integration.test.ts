import { createHash, createHmac, randomUUID } from "node:crypto";
import type { Role } from "@prisma/client";
import jwt from "jsonwebtoken";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const database = process.env.PROJECTX_INTEGRATION_DATABASE_URL;
const redis = process.env.PROJECTX_INTEGRATION_REDIS_URL;
const jwtSecret = "integration-jwt-secret-use-only-in-tests";
const webhookSecret = "integration-github-webhook-secret";

describe.runIf(Boolean(database && redis))("ProjectX with real PostgreSQL and Redis", () => {
  const prefix = `integration-${randomUUID().slice(0, 8)}`;
  const course = `${prefix}-course`;
  const otherCourse = `${prefix}-other-course`;
  const formation = `${prefix}-formation`;
  const faculty = `${prefix}-faculty`;
  const student = `${prefix}-student`;
  const peer = `${prefix}-peer`;
  const outsider = `${prefix}-outsider`;
  const ownTeam = `${prefix}-team-a`;
  const otherTeam = `${prefix}-team-b`;
  const repoName = `example/${prefix}`;
  let app: ReturnType<typeof import("./app").createApp>;
  let prisma: typeof import("./db").prisma;
  let queue: typeof import("./contribution-queue");
  let similarity: typeof import("./similarity-queue");
  let redisConnection: typeof import("./redis-client").redisConnection;

  function cookie(userId: string, version = 0) {
    return `session=${jwt.sign({ version }, jwtSecret, { subject: userId, expiresIn: "1h" })}`;
  }

  beforeAll(async () => {
    Object.assign(process.env, {
      DATABASE_URL: database, DIRECT_URL: database, REDIS_URL: redis,
      JWT_SECRET: jwtSecret, GITHUB_WEBHOOK_SECRET: webhookSecret, GITHUB_CLIENT_ID: "integration-client",
      GITHUB_CLIENT_SECRET: "integration-secret", GITHUB_TOKEN_ENCRYPTION_KEY: "ac".repeat(32),
      WEB_ORIGIN: "http://localhost:3000", GITHUB_CALLBACK_URL: "http://localhost:4000/auth/github/callback",
    });
    for (const url of [database!, redis!]) {
      if (!["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname)) {
        throw new Error("Integration tests require loopback PostgreSQL and Redis services");
      }
    }
    ({ prisma } = await import("./db.js"));
    ({ redisConnection } = await import("./redis-client.js"));
    queue = await import("./contribution-queue.js");
    similarity = await import("./similarity-queue.js");
    app = (await import("./app.js")).createApp();
    await queue.githubEventsQueue.waitUntilReady();
    queue.startGitHubEventsWorker();
    await similarity.startSimilarityWorker();
    await prisma.user.createMany({ data: [faculty, student, peer, outsider].map((id, index) => ({
      id, githubId: String(parseInt(createHash("sha256").update(id).digest("hex").slice(0, 10), 16)),
      email: `${id}@example.test`, name: id, role: (index === 0 ? "FACULTY" : "STUDENT") as Role,
    })) });
    await prisma.course.createMany({ data: [course, otherCourse, formation].map((id) => ({
      id, name: id, ownerId: faculty, joinCode: id.toUpperCase(),
    })) });
    await prisma.courseMembership.createMany({ data: [course, formation].flatMap((courseId) =>
      [student, peer].map((userId) => ({ courseId, userId })),
    ) });
    await prisma.team.createMany({ data: [
      { id: ownTeam, courseId: course, name: "Own team", githubRepoUrl: `https://github.com/${repoName}` },
      { id: otherTeam, courseId: course, name: "Other team" },
    ] });
    await prisma.teamMember.createMany({ data: [
      { teamId: ownTeam, userId: student, courseId: course },
      { teamId: otherTeam, userId: peer, courseId: course },
    ] });
  }, 30000);

  afterAll(async () => {
    if (!prisma) return;
    await queue?.closeGitHubEventsQueue();
    await similarity?.closeSimilarityQueue();
    redisConnection?.disconnect();
    const courseIds = [course, otherCourse, formation];
    await prisma.$transaction(async (tx) => {
      // The audit table is append-only. Scope fixture cleanup to this disposable transaction.
      await tx.$executeRaw`SET LOCAL session_replication_role = 'replica'`;
      await tx.contributionEvent.deleteMany({ where: { teamId: ownTeam } });
    });
    await prisma.rubricEvaluation.deleteMany({ where: { courseId: { in: courseIds } } });
    await prisma.submission.deleteMany({ where: { assignment: { project: { courseId: { in: courseIds } } } } });
    await prisma.course.deleteMany({ where: { id: { in: courseIds } } });
    await prisma.objectDeletion.deleteMany({ where: { objectKey: { startsWith: prefix } } });
    await prisma.user.deleteMany({ where: { id: { in: [faculty, student, peer, outsider] } } });
    await prisma.$disconnect();
  }, 15000);

  it("denies cross-team access while preserving student and faculty scope", async () => {
    const api = request(app);
    await api.get("/health/ready").expect(200, { status: "ready" });
    await api.get(`/teams/${ownTeam}/board`).set("Cookie", cookie(student)).expect(200);
    await api.get(`/teams/${otherTeam}/board`).set("Cookie", cookie(student)).expect(403);
    await api.get(`/teams/${otherTeam}/board`).set("Cookie", cookie(faculty)).expect(200);
    await api.get(`/courses/${course}/projects`).set("Cookie", cookie(outsider)).expect(403);
    await api.get("/auth/me").set("Origin", "https://untrusted.example").set("Cookie", cookie(student)).expect(403);
  });

  it("enforces actual enrollment, student role, and course-consistent team membership", async () => {
    await expect(prisma.teamMember.create({ data: { userId: outsider, courseId: course, teamId: ownTeam } })).rejects.toMatchObject({ code: "P2003" });
    await prisma.courseMembership.create({ data: { courseId: course, userId: faculty } });
    await expect(prisma.teamMember.create({ data: { userId: faculty, courseId: course, teamId: ownTeam } })).rejects.toMatchObject({ code: "P2003" });
    await expect(prisma.teamMember.create({ data: { userId: peer, courseId: formation, teamId: ownTeam } })).rejects.toMatchObject({ code: "P2003" });
  });

  it("forms teams atomically under concurrent requests", async () => {
    const form = () => request(app).post(`/courses/${formation}/teams/form`).set("Cookie", cookie(faculty)).send({ teamSize: 1 });
    const responses = await Promise.all([form(), form()]);
    expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(await prisma.team.count({ where: { courseId: formation } })).toBe(2);
    expect(await prisma.teamMember.count({ where: { courseId: formation } })).toBe(2);
  });

  it("locks graded rubric criteria and preserves scores in exports", async () => {
    const api = request(app);
    const path = `/courses/${course}/rubric`;
    const { body: { criteria } } = await api.get(path).set("Cookie", cookie(faculty)).expect(200);
    const saved = await api.put(`/teams/${ownTeam}/evaluations`).set("Cookie", cookie(faculty))
      .send({ studentId: student, scores: { [criteria[0].id]: 8 } }).expect(200);
    await api.put(path).set("Cookie", cookie(faculty)).send({ criteria: [criteria[1]] }).expect(409);
    await api.post(path).set("Cookie", cookie(faculty)).send({ criteria: [criteria[1]] }).expect(409);
    await expect(prisma.rubricCriterion.delete({ where: { id: criteria[0].id } })).rejects.toThrow("graded rubric");
    const csv = await api.get(`/courses/${course}/export/csv`).set("Cookie", cookie(faculty)).expect(200);
    expect(csv.text).toContain(criteria[0].title);
    expect((await prisma.rubricEvaluation.findUniqueOrThrow({ where: { id: saved.body.id } })).scores).toEqual({ [criteria[0].id]: 8 });
  });

  it("deduplicates signed webhook deliveries and flags external contributions", async () => {
    const member = await prisma.user.findUniqueOrThrow({ where: { id: student } });
    const nonMember = await prisma.user.findUniqueOrThrow({ where: { id: peer } });
    async function deliver(deliveryId: string, githubId: string) {
      const payload = JSON.stringify({ action: "opened", sender: { id: Number(githubId) },
        repository: { html_url: `https://github.com/${repoName}`, full_name: repoName }, issue: { number: 1 } });
      const digest = createHmac("sha256", webhookSecret).update(payload).digest("hex");
      await request(app).post("/webhooks/github").set("Content-Type", "application/json")
        .set("X-GitHub-Event", "issues").set("X-GitHub-Delivery", deliveryId)
        .set("X-Hub-Signature-256", `sha256=${digest}`).send(payload).expect(200);
    }
    const deliveryId = `${prefix}-external`;
    await deliver(deliveryId, nonMember.githubId);
    const hash = createHash("sha256").update(deliveryId).digest("hex");
    await vi.waitFor(async () => expect(await (await queue.githubEventsQueue.getJob(hash))?.getState()).toBe("completed"), { timeout: 7000 });
    await (await queue.githubEventsQueue.getJob(hash))?.remove();
    await deliver(deliveryId, nonMember.githubId);
    await deliver(`${prefix}-member`, member.githubId);
    await vi.waitFor(async () => {
      const events = await prisma.contributionEvent.findMany({ where: { teamId: ownTeam } });
      expect(events).toHaveLength(2);
      expect(events.find((event) => event.externalId === deliveryId)).toMatchObject({ userId: null, anomalyFlags: ["EXTERNAL_CONTRIBUTION"] });
      expect(events.find((event) => event.externalId.endsWith("-member"))?.userId).toBe(student);
    }, { timeout: 7000 });
  }, 15000);

  it("polls background jobs within the requesting course", async () => {
    const route = `/courses/${course}/global/similarity`;
    const api = request(app);
    const result = await api.post(`${route}/run`).set("Cookie", cookie(faculty)).expect(202);
    await api.get(`/courses/${otherCourse}/global/similarity/runs/${result.body.jobId}`).set("Cookie", cookie(faculty)).expect(404);
    await api.get(`${route}/runs/${result.body.jobId}`).set("Cookie", cookie(student)).expect(403);
    await vi.waitFor(async () => {
      const { body } = await api.get(`${route}/runs/${result.body.jobId}`).set("Cookie", cookie(faculty)).expect(200);
      expect(body.status).toBe("completed");
    }, { timeout: 5000 });
  });

  it("rotates, disables, and expires join codes", async () => {
    const api = request(app);
    const endpoint = `/courses/${otherCourse}/join-code`;
    const join = (joinCode: string) => api.post("/courses/join").set("Cookie", cookie(outsider)).send({ joinCode });
    const { body } = await api.patch(endpoint).set("Cookie", cookie(faculty)).send({ rotate: true, enabled: false, expiresInDays: 2 }).expect(200);
    await join(body.joinCode).expect(404);
    await api.patch(endpoint).set("Cookie", cookie(faculty)).send({ enabled: true }).expect(200);
    await join(otherCourse).expect(404);
    await prisma.course.update({ where: { id: otherCourse }, data: { joinCodeExpiresAt: new Date(0) } });
    await join(body.joinCode).expect(404);
    await api.patch(endpoint).set("Cookie", cookie(faculty)).send({ expiresInDays: 2 }).expect(200);
    await join(body.joinCode).expect(200);
  });

  it("requires both showcase approvals and resets them when published content changes", async () => {
    const api = request(app);
    const route = `/teams/${ownTeam}/showcase`;
    const get = () => api.get(route).set("Cookie", cookie(student)).expect(200);
    const { body: initial } = await get();
    const { body: draft } = await api.patch(route).set("Cookie", cookie(student)).send({ action: "save", revision: initial.revision, showcaseSummary: "A team project" }).expect(200);
    await api.patch(route).set("Cookie", cookie(faculty)).send({ action: "approve", revision: draft.revision }).expect(200);
    await api.get(`/public/showcase/${ownTeam}`).expect(404);
    await api.patch(route).set("Cookie", cookie(student)).send({ action: "approve", revision: draft.revision }).expect(200);
    await api.get(`/public/showcase/${ownTeam}`).expect(200);
    await prisma.team.update({ where: { id: ownTeam }, data: { readmeContent: "Example private key header: -----BEGIN PRIVATE KEY-----" } });
    await api.get(`/public/showcase/${ownTeam}`).expect(404);
    await api.patch(route).set("Cookie", cookie(student)).send({ action: "approve", revision: (await get()).body.revision }).expect(422);
  });

  it("serializes submissions and queues objects for deletion", async () => {
    const api = request(app);
    const path = `/courses/${course}/projects`;
    const { body: { project } } = await api.post(path).set("Cookie", cookie(faculty))
      .send({ title: "Versioned project", description: "Submit work in versions" }).expect(201);
    const { body: { assignment } } = await api.post(`${path}/${project.id}/assignments`).set("Cookie", cookie(faculty))
      .send({ teamId: ownTeam }).expect(201);
    const submit = (userId: string) => api.post(`${path}/assignments/${assignment.id}/submissions`).set("Cookie", cookie(userId)).send({ description: "My work" });
    await submit(peer).expect(404);
    const results = await Promise.all([submit(student).expect(201), submit(student).expect(201)]);
    expect(results.map(({ body }) => body.submission.version).sort()).toEqual([1, 2]);
    const submissionId = results[0].body.submission.id;
    const objectKey = `${prefix}/fake-submission.pdf`;
    await prisma.submissionFile.create({ data: { submissionId, objectKey, fileName: "report.pdf", contentType: "application/pdf", sizeBytes: 25 } });
    await api.delete(`${path}/assignments/${assignment.id}/submissions/${submissionId}`).set("Cookie", cookie(student)).expect(204);
    expect(await prisma.objectDeletion.findUnique({ where: { objectKey } })).toBeTruthy();
    expect((await submit(student).expect(201)).body.submission.version).toBe(3);
  });

  it("rejects replayed cookies after logout and accepts a freshly versioned session", async () => {
    const api = request(app);
    await api.get("/auth/me").set("Cookie", cookie(outsider)).expect(200);
    await api.post("/auth/logout").set("Cookie", cookie(outsider)).expect(204);
    await api.get("/auth/me").set("Cookie", cookie(outsider)).expect(401);
    await api.post("/auth/logout").set("Cookie", cookie(outsider)).expect(204);
    await api.get("/auth/me").set("Cookie", cookie(outsider, 1)).expect(200);
  });
});
