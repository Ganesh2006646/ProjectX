import { Queue, Worker } from "bullmq";
import IORedis from "ioredis";
import { config } from "./config";
import { prisma } from "./db";
import { redisConnection } from "./redis-client";
import { runCourseSimilarity } from "./similarity";
import { canAccessGlobalCourse } from "./scope-auth";

type SimilarityJob = { courseId: string; userId: string };
const name = "course-similarity";
const producerConnection = new IORedis(config.redisUrl, {
  lazyConnect: true,
  maxRetriesPerRequest: 1,
  commandTimeout: 3000,
});
producerConnection.on("error", (error) => console.error("Similarity Redis error", error.message));

const queue = new Queue<SimilarityJob>(name, {
  connection: producerConnection,
  defaultJobOptions: {
    removeOnComplete: { age: 86400, count: 500 },
    removeOnFail: { age: 86400, count: 500 },
  },
});
queue.on("error", (error) => console.error("Similarity queue error", error.message));

let worker: Worker<SimilarityJob> | undefined;

export async function startSimilarityWorker() {
  await queue.setGlobalConcurrency(1);
  worker = new Worker<SimilarityJob>(name, async (job) => {
    const { courseId, userId } = job.data;
    const [user, course] = await Promise.all([
      prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true } }),
      prisma.course.findUnique({ where: { id: courseId }, select: {
        ownerId: true,
        memberships: { where: { userId }, select: { userId: true } },
      } }),
    ]);
    if (!user || user.role === "STUDENT" || !course || !canAccessGlobalCourse(user, course)) {
      throw new Error("Similarity run no longer has course access");
    }
    await runCourseSimilarity(courseId, userId, AbortSignal.timeout(10 * 60_000));
  }, { connection: redisConnection, concurrency: 1 });
  worker.on("error", (error) => console.error("Similarity worker error", error));
  worker.on("failed", (job, error) => console.error(`Similarity job ${job?.id} failed`, error));
}

export async function enqueueSimilarityRun(courseId: string, userId: string): Promise<string> {
  if (producerConnection.status !== "ready") throw new SimilarityUnavailableError();
  try {
    const job = await queue.add("run", { courseId, userId }, { deduplication: { id: courseId } });
    return job.id!;
  } catch {
    throw new SimilarityUnavailableError();
  }
}

export class SimilarityUnavailableError extends Error {
  readonly status = 503;
  constructor() { super("Similarity queue is temporarily unavailable"); }
}

export async function getSimilarityRun(courseId: string, jobId: string) {
  if (!/^\d{1,24}$/.test(jobId)) return null;
  if (producerConnection.status !== "ready") throw new SimilarityUnavailableError();
  try {
    const job = await queue.getJob(jobId);
    if (!job || job.data.courseId !== courseId) return null;
    const state = await job.getState();
    if (state === "unknown") return null;
    const status = state === "active" || state === "completed" || state === "failed" ? state : "queued";
    return { courseId, jobId, status,
      ...(status === "failed" ? { error: "Similarity analysis failed. Check repository access and try again." } : {}),
    };
  } catch {
    throw new SimilarityUnavailableError();
  }
}

export async function closeSimilarityQueue() {
  await worker?.close();
  await queue.close();
  producerConnection.disconnect();
}
