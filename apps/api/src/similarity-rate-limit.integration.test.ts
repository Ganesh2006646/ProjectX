import { randomUUID } from "node:crypto";
import express from "express";
import Redis from "ioredis";
import request from "supertest";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { createSimilarityRunLimiter } from "./similarity-rate-limit";

vi.mock("./redis-client", () => ({
  redisConnection: { status: "end" },
}));

const redisTestUrl = process.env.REDIS_TEST_URL;
const describeRedis = redisTestUrl ? describe : describe.skip;
const keyPrefix = "projectx:rate-limit:similarity:v1:";

function createTestApp(redis: Redis, userId: string): express.Express {
  const app = express();
  app.post(
    "/courses/:courseId/global/similarity/run",
    (_req, res, next) => {
      res.locals.user = { id: userId, role: "FACULTY" };
      next();
    },
    createSimilarityRunLimiter(redis),
    (req, res) =>
      res.status(200).json({ courseId: req.params.courseId, reports: [] }),
  );
  return app;
}

function rateLimitKey(userId: string, courseId: string): string {
  return `${keyPrefix}${encodeURIComponent(userId)}:${encodeURIComponent(courseId)}`;
}

function testTarget(): { userId: string; courseId: string; key: string } {
  const id = randomUUID();
  const userId = `redis-test-user-${id}`;
  const courseId = `redis-test-course-${id}`;
  return { userId, courseId, key: rateLimitKey(userId, courseId) };
}

describeRedis("similarity rate limit with real Redis", () => {
  let redisA: Redis | undefined;
  let redisB: Redis | undefined;
  const testKeys = new Set<string>();

  beforeAll(async () => {
    if (!redisTestUrl) return;
    const { hostname } = new URL(redisTestUrl);
    if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(hostname)) {
      throw new Error(
        "REDIS_TEST_URL must use a loopback host to protect non-test Redis data",
      );
    }

    const options = {
      connectTimeout: 1000,
      maxRetriesPerRequest: 1,
      retryStrategy: () => null,
    };
    redisA = new Redis(redisTestUrl, options);
    redisB = new Redis(redisTestUrl, options);
    await Promise.all([redisA.ping(), redisB.ping()]);
  });

  afterEach(async () => {
    if (redisA?.status === "ready" && testKeys.size > 0) {
      await redisA.del(...testKeys);
    }
    testKeys.clear();
  });

  afterAll(() => {
    redisA?.disconnect();
    redisB?.disconnect();
  });

  it("shares a user's course counter across independent limiter instances", async () => {
    if (!redisA || !redisB)
      throw new Error("Redis clients were not initialized");
    const { userId, courseId, key } = testTarget();
    testKeys.add(key);
    testKeys.add(rateLimitKey(`${userId}-other`, courseId));
    const appA = createTestApp(redisA, userId);
    const appB = createTestApp(redisB, userId);
    const otherUserApp = createTestApp(redisB, `${userId}-other`);

    const first = await request(appA).post(
      `/courses/${courseId}/global/similarity/run`,
    );
    const second = await request(appB).post(
      `/courses/${courseId}/global/similarity/run`,
    );
    const otherUser = await request(otherUserApp).post(
      `/courses/${courseId}/global/similarity/run`,
    );

    expect(first.status).toBe(200);
    expect(second.status).toBe(429);
    expect(otherUser.status).toBe(200);
  });

  it("allows only one of concurrent requests across independent API instances", async () => {
    if (!redisA || !redisB)
      throw new Error("Redis clients were not initialized");
    const { userId, courseId, key } = testTarget();
    testKeys.add(key);
    const appA = createTestApp(redisA, userId);
    const appB = createTestApp(redisB, userId);

    const responses = await Promise.all(
      Array.from({ length: 20 }, (_value, index) =>
        request(index % 2 === 0 ? appA : appB).post(
          `/courses/${courseId}/global/similarity/run`,
        ),
      ),
    );

    expect(responses.filter(({ status }) => status === 200)).toHaveLength(1);
    expect(responses.filter(({ status }) => status === 429)).toHaveLength(19);
  });

  it("sets a Redis expiry and allows a new request after the key expires", async () => {
    if (!redisA || !redisB)
      throw new Error("Redis clients were not initialized");
    const { userId, courseId, key } = testTarget();
    testKeys.add(key);
    const appA = createTestApp(redisA, userId);
    const appB = createTestApp(redisB, userId);

    const first = await request(appA).post(
      `/courses/${courseId}/global/similarity/run`,
    );
    const initialTtl = await redisA.pttl(key);
    expect(first.status).toBe(200);
    expect(initialTtl).toBeGreaterThan(0);
    expect(initialTtl).toBeLessThanOrEqual(15 * 60 * 1000);

    await redisA.pexpire(key, 40);
    await new Promise((resolve) => setTimeout(resolve, 80));
    const afterExpiry = await request(appB).post(
      `/courses/${courseId}/global/similarity/run`,
    );
    expect(afterExpiry.status).toBe(200);
  });

  it("fails closed while the Redis client is disconnected and recovers after connecting", async () => {
    if (!redisTestUrl) throw new Error("REDIS_TEST_URL is required");
    const { userId, courseId, key } = testTarget();
    testKeys.add(key);
    const disconnectedClient = new Redis(redisTestUrl, {
      lazyConnect: true,
      connectTimeout: 1000,
      maxRetriesPerRequest: 1,
      retryStrategy: () => null,
    });
    try {
      const app = createTestApp(disconnectedClient, userId);
      const unavailable = await request(app).post(
        `/courses/${courseId}/global/similarity/run`,
      );
      expect(unavailable.status).toBe(503);

      await disconnectedClient.connect();
      const recovered = await request(app).post(
        `/courses/${courseId}/global/similarity/run`,
      );
      expect(recovered.status).toBe(200);
    } finally {
      disconnectedClient.disconnect();
    }
  });
});
