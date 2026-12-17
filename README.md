# ProjectX

ProjectX monorepo: Next.js web app, Express/TypeScript API, FastAPI services, PostgreSQL with pgvector, Prisma, GitHub OAuth, JWT sessions, RBAC, courses, join codes, teams, webhook processing, object-storage helpers, Kanban data models, and contribution/similarity analysis.

## Requirements

- Node.js 22+
- Python 3.12+ (for the Python service)
- Docker Compose (optional, for the full containerized stack)
- A GitHub OAuth app configured with callback URL `http://localhost:4000/auth/github/callback`

## Local development

1. Copy `.env.example` to `.env` and set a unique URL-safe `POSTGRES_PASSWORD` plus a matching local `DATABASE_URL`; configure `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, a random `JWT_SECRET` of at least 32 characters, and a `GITHUB_WEBHOOK_SECRET`. Set `GITHUB_README_TOKEN` with repository contents read access for private-repository README sync; set the R2 credentials to enable attachment URL signing.
2. Start PostgreSQL 17 with pgvector and Redis, or run `docker compose up -d postgres redis`. Compose binds their development ports to localhost only and requires a strong, URL-safe `POSTGRES_PASSWORD`.
3. Run `npm install`.
4. Run `npm run db:generate --workspace @projectx/api` and `npx prisma migrate deploy --schema apps/api/prisma/schema.prisma`.
5. Start the API and web app with `npm run dev`; run the analyzer separately from `apps/analyzer` with `uvicorn analyzer.main:app --reload --port 8000`, or use Docker Compose for the full stack.

The initial PostgreSQL migration is checked in under `apps/api/prisma/migrations`. Docker applies committed migrations with `prisma migrate deploy`. For disposable local development only, `npx prisma db push --schema apps/api/prisma/schema.prisma` can sync the schema directly.

## Docker Compose

Copy `.env.example` to `.env`, set a unique URL-safe `POSTGRES_PASSWORD`, update `DATABASE_URL` to use the same password for local API development, and configure the GitHub OAuth and webhook values. Then run `docker compose up --build`. The web, API, PostgreSQL and Redis development ports bind to localhost; the analyzer is internal to the Compose network and is not published to the host.

This Compose setup is for local development, not production. Do not expose it directly to the internet; use a production deployment with managed secrets, private service networking, and explicit ingress controls.

Changing `POSTGRES_PASSWORD` does not rotate credentials inside an already initialized PostgreSQL volume. If you have an existing volume created with the former development password, back up the database and coordinate a role-password rotation before changing the Compose value. Do not delete the volume to resolve an authentication error.

## Foundation behavior

- GitHub OAuth uses a short-lived, HTTP-only state cookie and verifies a primary, verified GitHub email. JWT sessions are stored in HTTP-only cookies.
- New accounts receive the `STUDENT` role. Promote faculty/admin accounts out of band by updating `User.role` in PostgreSQL; public signup never accepts a role.
- The authenticated home dashboard uses `GET /courses` for role-scoped course, team, task-count, and recent GitHub contribution data. Students only receive their own team summaries and activity; course join codes are returned only to an admin or course owner. Board tasks do not currently have a completion status, so the dashboard reports total board items rather than a pending-task count.
- `/login` starts the existing GitHub OAuth flow. The root route displays the public landing page when signed out and the authenticated dashboard when a session is present.
- Public showcase pages use only opt-in project summaries, tags, demo URLs, and aggregate counts. The current public API does not expose repository URLs, technology stacks, or member names.
- `POST /courses` creates a course for faculty/admin; `POST /courses/join` accepts a join code for an authenticated account.
- `POST /courses/:courseId/teams/form` lets the course owner or an admin form balanced randomized teams from enrolled students only. It preserves any existing teams and returns `409` if the course already has teams. `teamSize` defaults to 4, must be 1–20, and a final smaller team is allowed.
- `POST /courses/:courseId/global/similarity/run` is limited to admin/faculty/instructor users with course access and one run per authenticated user/course every 15 minutes across API instances. Counters use the shared `REDIS_URL`; Redis errors or a two-second command timeout return `503` rather than bypassing the limit. Real Redis integration tests require `REDIS_TEST_URL` pointing to a loopback test Redis; they are skipped when it is unset.
- `POST /webhooks/github` verifies GitHub's raw-body HMAC signature, queues `push`, `pull_request`, and `issues` events in the `github-events` BullMQ queue, and acknowledges accepted deliveries with `200 OK`. The worker writes deduplicated contribution events and syncs `README.md` after pushes that change it.
- Team readme and contribution reads require authentication and team membership, course faculty access, or admin access. Contributions are limited to the latest 100 events.
- `/courses/:courseId/global/*` allows course members, course faculty, and admins. `/teams/:teamId/*` is restricted to that team's members, course faculty, and admins; students enrolled in the course but assigned to another team receive `403`.
- The private team Kanban API provides `GET /teams/:teamId/board`, `POST /teams/:teamId/tasks`, `PATCH /teams/:teamId/tasks/:taskId/move`, and `DELETE /teams/:teamId/tasks/:taskId`. Moves validate the target column and update position and column in one Prisma transaction.
- The course workspace UI separates `/courses/:courseId/global` from `/courses/:courseId/teams/:teamId`, with Overview, Kanban Board, and read-only Activity Log tabs in the private workspace. The board supports adding/reordering columns, creating/deleting tasks, dragging tasks between/reordering within columns, and attaching files.
- Team-scoped R2 presigning uses `POST /teams/:teamId/files/presign-upload` with `{ "fileName": "...", "contentType": "..." }` and `GET /teams/:teamId/files/presign-download?key=...`. Object keys are generated under `teams/<teamId>/`; download keys outside that prefix are rejected.
- Configure the R2 bucket's CORS policy to allow browser `PUT` requests from the web app origin for direct presigned uploads.
- `createAttachmentUploadUrl` and `createAttachmentDownloadUrl` in `apps/api/src/storage.ts` create short-lived Cloudflare R2 presigned URLs when all four `R2_*` values are configured.
- The Prisma schema includes team README/repository fields, immutable contribution events, board columns, and tasks with optional assignees and attachment object keys.
- The legacy `services/python` health service remains separate; Sprint 3 analysis runs in `apps/analyzer`.
- The analyzer FastAPI service filters generated/binary/low-signal changes, parses supported source languages with tree-sitter, stores AST scores and anomaly flags on the original immutable contribution event, creates 384-dimensional README embeddings, and compares repository source fingerprints with winnowing.
- `GET /teams/:teamId/heatmap` and `GET /teams/:teamId/anomalies` are private-team scoped. Heatmap scores are structural contribution signals; anomaly flags are automated review signals, not conclusions about intent.
- `GET /courses/:courseId/global/similarity` and `POST /courses/:courseId/global/similarity/run` are global-course scoped. The run endpoint embeds synced READMEs and compares linked GitHub repositories. Similarity scores are review signals only and are not plagiarism findings.
- Private repository analysis requires `GITHUB_README_TOKEN` with repository contents read access. Similarity runs require at least two teams with synced README content.

## API endpoints

- `GET /health`
- `GET /auth/github`, `GET /auth/github/callback`, `GET /auth/me`, `POST /auth/logout`
- `GET /courses` (authenticated, role-scoped dashboard data)
- `POST /courses`, `POST /courses/join`, `POST /courses/:courseId/teams/form`
- `GET /courses/:courseId/global/teams`
- `GET /courses/:courseId/global/similarity`, `POST /courses/:courseId/global/similarity/run`
- `POST /webhooks/github` (GitHub HMAC signature required; push, pull_request, issues)
- `GET /teams/:teamId` (private team workspace summary)
- `GET /teams/:teamId/readme`, `GET /teams/:teamId/contributions`
- `GET /teams/:teamId/heatmap`, `GET /teams/:teamId/anomalies`
- `GET /teams/:teamId/board`, `POST /teams/:teamId/columns`, `PATCH /teams/:teamId/columns/:columnId/move`
- `POST /teams/:teamId/tasks`
- `PATCH /teams/:teamId/tasks/:taskId/move`, `DELETE /teams/:teamId/tasks/:taskId`
- `POST /teams/:teamId/files/presign-upload`, `GET /teams/:teamId/files/presign-download`

## PAN validator (Java)

`PanValidator.java` reads PAN values separated by whitespace from an input file and prints whether each value matches the required format.

```text
javac PanValidator.java
java PanValidator path\to\pans.txt
```
