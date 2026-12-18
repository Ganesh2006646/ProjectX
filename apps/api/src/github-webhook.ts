import express, { Router } from "express";
import { Prisma } from "@prisma/client";
import { createHash } from "node:crypto";
import {
  GitHubEventJob,
  GitHubEventType,
  githubEventsQueue,
} from "./contribution-queue";
import { config } from "./config";
import { verifyGitHubSignature } from "./github-signature";
import {
  getReadmeChanges,
  getReadmeFilePath,
  stringArray,
} from "./github-readme";

type GitHubPayload = {
  repository?: {
    html_url?: unknown;
    default_branch?: unknown;
  };
  sender?: {
    id?: unknown;
  };
  action?: unknown;
  number?: unknown;
  issue?: unknown;
  pull_request?: unknown;
  ref?: unknown;
  before?: unknown;
  after?: unknown;
  commits?: unknown;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function makeMetadata(
  eventType: GitHubEventType,
  payload: GitHubPayload,
  repositoryUrl: string,
  senderGithubId: string | null,
): Prisma.InputJsonObject {
  const common = {
    repositoryUrl,
    senderGithubId,
    action: stringValue(payload.action),
  };

  if (eventType === "push") {
    const paths = (value: unknown) => stringArray(value).slice(0, 15).map((item) => item.slice(0, 512));
    const commits = Array.isArray(payload.commits)
      ? payload.commits.slice(-75).flatMap((commit) => {
          if (!isRecord(commit)) {
            return [];
          }
          return [
            {
              id: stringValue(commit.id),
              message: stringValue(commit.message)?.slice(0, 1024) ?? null,
              added: paths(commit.added),
              modified: paths(commit.modified),
              removed: paths(commit.removed),
            },
          ];
        })
      : [];
    return {
      ...common,
      ref: stringValue(payload.ref),
      before: stringValue(payload.before),
      after: stringValue(payload.after),
      commitCount: Array.isArray(payload.commits) ? payload.commits.length : 0,
      commits,
    };
  }

  const subject = isRecord(
    payload[eventType === "issues" ? "issue" : "pull_request"],
  )
    ? (payload[eventType === "issues" ? "issue" : "pull_request"] as Record<
        string,
        unknown
      >)
    : {};
  return {
    ...common,
    number:
      typeof payload.number === "number"
        ? payload.number
        : typeof subject.number === "number"
          ? subject.number
          : null,
    title: stringValue(subject.title),
    body: stringValue(subject.body)?.slice(0, 16000) ?? null,
    url: stringValue(subject.html_url),
    state: stringValue(subject.state),
    ...(eventType === "pull_request"
      ? { merged: typeof subject.merged === "boolean" ? subject.merged : null }
      : {}),
  };
}

export const githubWebhookRouter = Router();

githubWebhookRouter.post(
  "/",
  express.raw({ type: "application/json", limit: "4mb" }),
  async (req, res, next) => {
    try {
      if (!Buffer.isBuffer(req.body)) {
        res
          .status(415)
          .json({ error: "Expected an application/json webhook body" });
        return;
      }
      if (
        !verifyGitHubSignature(
          req.body,
          req.header("x-hub-signature-256"),
          config.githubWebhookSecret,
        )
      ) {
        res.status(401).json({ error: "Invalid webhook signature" });
        return;
      }

      const deliveryId = req.header("x-github-delivery");
      const event = req.header("x-github-event");
      if (!deliveryId || deliveryId.length > 100 || !event) {
        res
          .status(400)
          .json({ error: "Missing or invalid GitHub delivery headers" });
        return;
      }
      if (event !== "push" && event !== "pull_request" && event !== "issues") {
        res.sendStatus(200);
        return;
      }

      let rawPayload: unknown;
      try {
        rawPayload = JSON.parse(req.body.toString("utf8")) as unknown;
      } catch {
        res.status(400).json({ error: "Invalid JSON payload" });
        return;
      }
      if (!isRecord(rawPayload)) {
        res.status(400).json({ error: "Invalid GitHub payload" });
        return;
      }
      const payload = rawPayload as GitHubPayload;

      const repositoryUrl = payload.repository?.html_url;
      let repository: URL | undefined;
      if (typeof repositoryUrl === "string") {
        try {
          repository = new URL(repositoryUrl);
        } catch {
          repository = undefined;
        }
      }
      const repositoryParts =
        repository?.pathname.split("/").filter(Boolean) ?? [];
      if (
        !repository ||
        repository.protocol !== "https:" ||
        repository.hostname !== "github.com" ||
        repository.username ||
        repository.password ||
        repositoryParts.length !== 2
      ) {
        res
          .status(400)
          .json({
            error: "Webhook payload is missing a GitHub repository URL",
          });
        return;
      }

      const senderGithubId =
        typeof payload.sender?.id === "number"
          ? String(payload.sender.id)
          : null;
      const eventType = event as GitHubEventType;
      const normalizedRepositoryUrl = `${repository.origin}${repository.pathname.replace(/\/+$/, "")}`;
      const changes =
        eventType === "push"
          ? getReadmeChanges(payload.commits)
          : { changed: false, removed: false };
      const job: GitHubEventJob = {
        deliveryId,
        eventType,
        repositoryUrl: normalizedRepositoryUrl,
        repositoryFullName: repositoryParts.map(decodeURIComponent).join("/"),
        defaultBranch: stringValue(payload.repository?.default_branch),
        ref: stringValue(payload.ref),
        senderGithubId,
        metadata: makeMetadata(
          eventType,
          payload,
          normalizedRepositoryUrl,
          senderGithubId,
        ),
        readmeChanged: changes.changed,
        readmeRemoved: changes.removed,
        readmePath:
          eventType === "push" ? getReadmeFilePath(payload.commits) : null,
        beforeSha: stringValue(payload.before),
        afterSha: stringValue(payload.after),
        commitCount: Array.isArray(payload.commits)
          ? payload.commits.length
          : 0,
      };

      const jobId = createHash("sha256").update(deliveryId).digest("hex");
      await githubEventsQueue.add(eventType, job, { jobId });
      res.sendStatus(200);
    } catch (error) {
      next(error);
    }
  },
);
