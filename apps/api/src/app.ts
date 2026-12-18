import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import { authRouter } from "./auth";
import { config } from "./config";
import { coursesRouter } from "./courses";
import { prisma } from "./db";
import { courseEvaluationRouter, publicShowcaseRouter, teamEvaluationRouter } from "./evaluations";
import { githubWebhookRouter } from "./github-webhook";
import { projectsRouter } from "./projects";
import { redisConnection } from "./redis-client";
import { teamsRouter } from "./team-routes";

function isHttpError(error: unknown): error is { status: number; message: string } {
  return typeof error === "object" && error !== null && "status" in error &&
    typeof error.status === "number" && [400, 413, 503].includes(error.status) &&
    "message" in error && typeof error.message === "string";
}

async function isReady() {
  if (redisConnection.status !== "ready") return false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.all([prisma.$queryRaw`SELECT 1`, redisConnection.ping()]).then(([, pong]) => pong === "PONG"),
      new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), 2500); }),
    ]);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export function createApp() {
  const app = express();
  app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.use("/webhooks/github", githubWebhookRouter);
  app.use((req, res, next) => {
    res.vary("Origin");
    const origin = req.get("Origin");
    if ((origin && origin !== config.webOrigin) ||
        (!origin && req.get("Sec-Fetch-Site") === "cross-site" && !["GET", "HEAD", "OPTIONS"].includes(req.method))) {
      res.status(403).json({ error: "Request origin is not allowed" });
      return;
    }
    next();
  });
  app.use(cors({ origin: config.webOrigin, credentials: true, methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type"], exposedHeaders: ["Content-Disposition", "Retry-After"],
  }));
  app.use(express.json({ limit: "32kb" }));
  app.use(cookieParser());
  app.get("/health", (_req, res) => res.json({ status: "ok" }));
  app.get("/health/ready", async (_req, res) => {
    const ready = await isReady();
    res.setHeader("Cache-Control", "no-store");
    res.status(ready ? 200 : 503).json({ status: ready ? "ready" : "degraded" });
  });
  app.use("/auth", (_req, res, next) => { res.setHeader("Cache-Control", "no-store"); next(); }, authRouter);
  app.use("/public/showcase", publicShowcaseRouter);
  app.use("/courses", projectsRouter, coursesRouter, courseEvaluationRouter);
  app.use("/teams", teamsRouter, teamEvaluationRouter);
  app.use((_req, res) => res.status(404).json({ error: "Endpoint not found" }));
  app.use((error: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) { next(error); return; }
    if (isHttpError(error)) {
      res.status(error.status).json({ error: error.status === 400 ? "Invalid request body" : error.message });
      return;
    }
    console.error(error);
    res.status(500).json({ error: "Internal server error" });
  });
  return app;
}
