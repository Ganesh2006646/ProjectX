import { RequestHandler } from "express";
import { rateLimit, type Options, type Store } from "express-rate-limit";
import type Redis from "ioredis";
import type { AuthUser } from "./auth";
import { redisConnection } from "./redis-client";

const WINDOW_MS = 15 * 60 * 1000;
const LIMIT = 1;
const REDIS_COMMAND_TIMEOUT_MS = 2000;
const KEY_PREFIX = "projectx:rate-limit:similarity:v1:";

const incrementScript = `
local hits = redis.call('INCR', KEYS[1])
local ttl = redis.call('PTTL', KEYS[1])
if hits == 1 or ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return { hits, ttl }
`;

const decrementScript = `
local hits = redis.call('DECR', KEYS[1])
if hits <= 0 then
  redis.call('DEL', KEYS[1])
  return 0
end
return hits
`;

class RedisRateLimitUnavailableError extends Error {
  constructor() {
    super("Redis rate-limit store is unavailable");
    this.name = "RedisRateLimitUnavailableError";
  }
}

async function withTimeout<T>(operation: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error("Redis command timed out")),
      REDIS_COMMAND_TIMEOUT_MS,
    );
  });

  try {
    return await Promise.race([operation(), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

class RedisRateLimitStore implements Store {
  readonly prefix = KEY_PREFIX;
  readonly localKeys = false;
  private windowMs = WINDOW_MS;

  constructor(private readonly redis: Redis) {}

  init(options: Options): void {
    this.windowMs = options.windowMs;
  }

  async increment(
    key: string,
  ): Promise<{ totalHits: number; resetTime: Date | undefined }> {
    try {
      const result = await this.run(() =>
        this.redis.eval(
          incrementScript,
          1,
          `${KEY_PREFIX}${key}`,
          this.windowMs,
        ),
      );
      if (!Array.isArray(result) || result.length !== 2) {
        throw new Error("Unexpected Redis rate-limit response");
      }

      const totalHits = Number(result[0]);
      const ttlMs = Number(result[1]);
      if (
        !Number.isSafeInteger(totalHits) ||
        totalHits < 1 ||
        !Number.isFinite(ttlMs) ||
        ttlMs < 0
      ) {
        throw new Error("Invalid Redis rate-limit response");
      }
      return { totalHits, resetTime: new Date(Date.now() + ttlMs) };
    } catch {
      throw new RedisRateLimitUnavailableError();
    }
  }

  async decrement(key: string): Promise<void> {
    try {
      await this.run(() =>
        this.redis.eval(decrementScript, 1, `${KEY_PREFIX}${key}`),
      );
    } catch {
      throw new RedisRateLimitUnavailableError();
    }
  }

  async resetKey(key: string): Promise<void> {
    try {
      await this.run(() => this.redis.del(`${KEY_PREFIX}${key}`));
    } catch {
      throw new RedisRateLimitUnavailableError();
    }
  }

  private async run<T>(operation: () => Promise<T>): Promise<T> {
    if (this.redis.status !== "ready") {
      throw new RedisRateLimitUnavailableError();
    }
    try {
      return await withTimeout(operation);
    } catch {
      throw new RedisRateLimitUnavailableError();
    }
  }
}

export function createSimilarityRunLimiter(redis: Redis): RequestHandler {
  const limiter = rateLimit({
    windowMs: WINDOW_MS,
    limit: LIMIT,
    store: new RedisRateLimitStore(redis),
    keyGenerator: (_req, res) => {
      const courseId = _req.params.courseId;
      const user = res.locals.user as AuthUser | undefined;
      if (!user?.id || typeof courseId !== "string" || !courseId) {
        throw new Error(
          "Authenticated user and course are required for similarity rate limiting",
        );
      }
      return `${encodeURIComponent(user.id)}:${encodeURIComponent(courseId)}`;
    },
    standardHeaders: "draft-8",
    legacyHeaders: false,
    passOnStoreError: false,
    handler: (_req, res) => {
      res
        .status(429)
        .json({
          error:
            "Similarity analysis is limited to one run per course every 15 minutes",
        });
    },
  });

  return (req, res, next) => {
    limiter(req, res, (error?: unknown) => {
      if (error instanceof RedisRateLimitUnavailableError) {
        console.error(
          "Similarity rate limiting unavailable; Redis operation failed",
        );
        res
          .status(503)
          .json({ error: "Similarity rate limiting service unavailable" });
        return;
      }
      next(error);
    });
  };
}

export const similarityRunLimiter = createSimilarityRunLimiter(redisConnection);
