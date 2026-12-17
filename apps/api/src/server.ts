import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import { authRouter } from "./auth";
import { config } from "./config";
import { closeGitHubEventsQueue } from "./contribution-queue";
import { coursesRouter } from "./courses";
import { prisma } from "./db";
import {
  courseEvaluationRouter,
  publicShowcaseRouter,
  teamEvaluationRouter
} from "./evaluations";
import { githubWebhookRouter } from "./github-webhook";
import { closeObjectStorage } from "./storage";
import { teamsRouter } from "./team-routes";

const app = express();
app.use(cors({ origin: config.webOrigin, credentials: true }));
app.use("/webhooks/github", githubWebhookRouter);
app.use(express.json({ limit: "32kb" }));
app.use(cookieParser());
app.get("/health", (_req, res) => res.json({ status: "ok" }));
app.use("/auth", authRouter);
app.use("/public/showcase", publicShowcaseRouter);
app.use("/courses", coursesRouter);
app.use("/courses", courseEvaluationRouter);
app.use("/teams", teamsRouter);
app.use("/teams", teamEvaluationRouter);
app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(error);
  res.status(500).json({ error: "Internal server error" });
});

const server = app.listen(config.port, () => {
  console.log(`API listening on port ${config.port}`);
});

function shutdown(): void {
  server.close(() => {
    void closeGitHubEventsQueue()
      .then(() => prisma.$disconnect())
      .then(() => {
        closeObjectStorage();
        process.exit(0);
      })
      .catch((error: unknown) => {
        console.error("Graceful shutdown failed", error);
        process.exitCode = 1;
      });
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
