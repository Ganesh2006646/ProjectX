import { createApp } from "./app";
import { config } from "./config";
import { closeGitHubEventsQueue, startGitHubEventsWorker } from "./contribution-queue";
import { prisma } from "./db";
import { redisConnection } from "./redis-client";
import { closeSimilarityQueue, startSimilarityWorker } from "./similarity-queue";
import { cleanDeletedObjects, closeObjectStorage } from "./storage";

const app = createApp();
const server = app.listen(config.port, "0.0.0.0", () => console.log(`API listening on port ${config.port}`));
startGitHubEventsWorker();
let stopping = false;
let similarityRetry: ReturnType<typeof setTimeout> | undefined;
function startSimilarity() {
  void startSimilarityWorker().catch((error) => {
    console.error("Unable to start similarity worker", error);
    if (!stopping) similarityRetry = setTimeout(startSimilarity, 5000);
  });
}
startSimilarity();

let objectCleanup: Promise<void> | undefined;
const storageCleanup = setInterval(() => {
  objectCleanup ??= cleanDeletedObjects()
    .catch((error) => console.error("Object cleanup failed", error))
    .finally(() => { objectCleanup = undefined; });
}, 60_000);

function shutdown(): void {
  if (stopping) return;
  stopping = true;
  clearInterval(storageCleanup);
  clearTimeout(similarityRetry);
  server.close(() => {
    void Promise.all([closeGitHubEventsQueue(), closeSimilarityQueue(), objectCleanup])
      .then(async () => {
        redisConnection.disconnect();
        await prisma.$disconnect();
        closeObjectStorage();
      }).catch((error: unknown) => {
        console.error("Graceful shutdown failed", error);
        process.exitCode = 1;
      });
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
