# ProjectX / Pramana — Edge-Case, Security & Reliability Audit

**Audit date:** 2026-12-06 (updated after Phase 5 live verification)  
**Initial audit mode:** Read-only application/data review; at that stage, this report was the only file created. Phase 2 remediation changes are recorded in §5.1.  
**Scope basis:** User-provided audit checklist and the repository README. A separate Pramana Master Project Source Document was not found in the workspace, so blueprint comparison beyond those materials is unavailable.

## 1. Executive summary

ProjectX has a functioning foundation: Next.js frontend, Express/Prisma API, FastAPI analyzer, PostgreSQL/pgvector, Redis/BullMQ, GitHub OAuth/webhooks, team-scoped endpoints, evaluation routes, and public showcase routes. The code includes several valuable safeguards: OAuth state validation, signed webhook verification, role/scope middleware, composite membership keys, bounded analyzer input, and explicit public-showcase response fields.

This audit does **not** establish readiness for a real university pilot. Static review found a destructive team-formation operation, an expensive similarity operation callable by any enrolled student, exposed development infrastructure defaults, and gaps in evaluation/data integrity and upload controls. Docker services were recovered and live Redis/Newman smoke verification passed in Phase 5. However, team-formation integration tests remain blocked because no isolated PostgreSQL test database exists, and the running API recovery image predates the Redis limiter now present in source. No application rows were modified.

### Readiness

**Assessment: NOT READY for an internet-accessible university pilot.** Runtime health, browser-to-API connectivity, four real-Redis integration tests, a separate-process limiter check, and the complete Newman smoke collection passed. Database-backed team-formation/concurrency behavior is still unverified, the running API image does not contain the current Redis limiter, and other high-priority audit risks remain.

## 2. Architecture discovered

- **Web:** Next.js 15 App Router, React, TypeScript, hand-built UI components and CSS in `apps/web`.
- **API:** Express/TypeScript with Prisma, GitHub OAuth/JWT cookie sessions, course/team/evaluation routes, and webhook ingestion in `apps/api`.
- **Data:** PostgreSQL 17 with pgvector. Prisma defines users, courses, course memberships, teams, team memberships, contribution events, tasks, evaluation data, and embeddings.
- **Async work:** Redis and BullMQ queue GitHub webhook events. One worker processes events with concurrency 1.
- **Analyzer:** FastAPI service uses Tree-sitter for contribution analysis, winnowing for source similarity, PostgreSQL for README embeddings, and Gemini for audit/viva generation with deterministic mock fallback.
- **Files:** Cloudflare R2 is accessed through team-scoped presigned URLs.
- **Tests:** Vitest API tests, Pytest analyzer tests, and a Newman collection. No frontend test script or browser E2E framework is configured in the inspected package manifests.
- **Other files:** `services/python` is a separate legacy service; `PanValidator.java` is a standalone utility and is not part of the application request flow.
- **Secrets:** `.env` exists and is git-ignored; its contents were not inspected or emitted. Only variable names in `.env.example` were inspected.

## 3. Initial audit test results (before Phase 2)

The supplied checklist contains **317 bullet criteria** in total; **304** are under the 16 audit-area headings. These bullets include non-executable requirements and are not equivalent to 317 executed automated test cases.

| Check | Result |
|---|---|
| API Vitest suite | **PASS — 30 tests** across 7 files |
| Analyzer Pytest suite | **PASS — 13 tests** when run from `apps/analyzer` |
| API TypeScript build | **PASS** |
| Web production build/type check | **PASS** |
| Prisma schema validation | **PASS** with a harmless placeholder `DATABASE_URL`; no database connection was made |
| Newman | **BLOCKED/FAIL — 12 requests attempted, all connection-refused; 13 assertions failed because API/analyzer were unavailable** |
| Live database/migrations | **BLOCKED** — Docker daemon unavailable; no database was queried or changed |
| Browser, mobile, OAuth, R2, Gemini, webhook delivery, Redis failure/recovery | **NOT TESTED** |
| Dependency vulnerability scan and performance/load benchmarks | **NOT TESTED** |

The first Pytest invocation from the monorepo root failed test collection because the `analyzer` package was not on that working directory's import path. Rerunning from `apps/analyzer` passed. The first Prisma validation attempt lacked `DATABASE_URL`; validation then passed with a nonconnecting placeholder URL.

## 4. Area-by-area implementation status

Statuses describe code evidence and executed checks, not a claim that every edge case in that area was exercised.

| Audit area | Status | Evidence / limitation |
|---|---|---|
| Authentication and authorization | PARTIAL | OAuth state and JWT verification exist; scope helper tests pass. No OAuth-provider, expiry, logout-replay, or real cookie/browser tests. |
| Course management | PARTIAL | Join route normalizes codes and uses membership upsert; no expiry/revocation model or live DB concurrency test. |
| Team formation and management | PARTIAL — critical formation behavior fixed | Team formation now preserves existing teams and includes only course-enrolled students; real database concurrency/persistence was not tested. |
| Global/private workspace isolation | PARTIAL | Scope helper denies unrelated students; integration/IDOR tests against a real API/database were not run. |
| GitHub integration | PARTIAL | HMAC verification, deterministic queue job IDs, retries and event uniqueness exist; real webhook ordering/rate-limit/repository-permission cases not tested. |
| Contribution analysis and AST engine | PARTIAL | Tree-sitter scoring, ignored-path filtering and anomaly tests pass; correctness, parser failure, abuse and attribution edge cases are incomplete. |
| Similarity detection | PARTIAL — authorization and shared Redis rate limit added | The route requires evaluator role and course access, and uses an atomic Redis counter per authenticated user/course. The service remains synchronous; real Redis behavior was not verified in this environment. |
| Kanban/task management | PARTIAL | Team scope and create/move/delete routes exist; no DB-backed concurrency or full update/column/file lifecycle coverage. |
| R2 uploads | PARTIAL | Team-prefixed, expiring presigned URLs exist; size/type/content scanning and object cleanup controls are not evident. |
| Faculty evaluation | PARTIAL | Role guard, weighted math, CSV/PDF and AI orchestration have mocked tests; rubric replacement and concurrent-save integrity gaps remain. |
| Gemini integration | PARTIAL | Structured schemas, input bounds, mock fallback and invalid-output tests exist; real quota/timeout/retry behavior not exercised. |
| Viva generator | PARTIAL | Requires team membership and submits authored context; real GitHub contribution evidence and model relevance not verified. |
| Public showcase | PARTIAL | API selects published teams and a constrained public field set; tests confirm private fields are omitted. Approval/secret checks are absent. |
| Database integrity | PARTIAL | Composite IDs and foreign keys exist; important cross-table invariants and evaluation uniqueness are not represented in constraints. |
| Docker/Redis/infrastructure | PARTIAL — local exposure reduced | Compose now requires a non-empty PostgreSQL password, binds published ports to localhost, and does not publish the analyzer; production configuration and runtime behavior remain unverified. |
| Frontend/UX | PARTIAL | Production build passes and loading/error patterns exist; no automated frontend/browser suite or responsive/accessibility run. |

## 5. Findings

### PX-01 — Team formation can replace and delete existing teams

- **Severity:** HIGH — data loss
- **Affected:** `apps/api/src/courses.ts`, `POST /:courseId/teams/form`
- **Reproduction:** As course owner/admin, create teams with tasks or evaluation data, then call team formation for that course.
- **Expected:** Existing teams and their work remain intact unless an explicit, confirmed replacement operation is chosen.
- **Actual:** The route deletes every team in the course in a transaction before creating newly named teams. Team relationships cascade to board columns/tasks and other team-owned records; contribution-event `Restrict` relations may instead cause the transaction to fail. R2 objects are not deleted by these relational cascades.
- **Recommendation:** Replace destructive formation with an additive/preview-and-confirm workflow, or require an explicit destructive mode with an impact summary and archival strategy. Never silently replace existing teams.
- **Verification required:** Integration test with an existing team, task, evaluation, contribution and attachment; assert default formation preserves all existing records. Destructive mode, if retained, needs explicit authorization/confirmation and tested rollback.
- **Execution:** Not invoked; no live data was touched.

### PX-02 — Development infrastructure is exposed with weak/default access controls

- **Severity:** HIGH if host ports are reachable beyond a trusted development machine
- **Affected:** `docker-compose.yml` services `postgres`, `redis`, `analyzer`; `apps/analyzer/analyzer/main.py`
- **Reproduction:** Deploy the current Compose port mappings on a host reachable by untrusted clients. PostgreSQL uses a fixed development password, Redis has no configured password, and the analyzer is unauthenticated.
- **Expected:** Production/pilot deployments expose only required ingress and protect internal services with network isolation and authentication.
- **Actual:** PostgreSQL, Redis, API, web, and analyzer ports are published on host interfaces. The analyzer provides unauthenticated CPU-intensive endpoints and `/embed/readme` can write embeddings through its database connection. The endpoint does not verify that a team belongs to the submitted course ID.
- **Recommendation:** Separate development and pilot Compose profiles; bind internal services to private networks; remove host ports for PostgreSQL/Redis/analyzer; require unique secret-managed credentials and analyzer service authentication; validate team/course ownership in embedding writes.
- **Verification required:** Deployment configuration test for exposed ports, unauthenticated analyzer tests, and a negative test for mismatched team/course IDs.
- **Execution:** Static configuration review only; network reachability was not tested.

### PX-03 — Students can trigger the expensive similarity run

- **Severity:** HIGH — authorization/resource-abuse risk
- **Affected:** `apps/api/src/courses.ts`, `POST /:courseId/global/similarity/run`; `apps/api/src/scope-auth.ts`
- **Reproduction:** Authenticate as any enrolled student and call the global similarity run route.
- **Expected:** Only authorized faculty/admin should start a course-wide analysis that calls GitHub, embeddings, and analyzer services and writes reports.
- **Actual:** The route inherits `requireGlobalCourseScope`, which grants access to enrolled students, and has no evaluator-role guard. It runs synchronously and may fetch repositories and process every team pair.
- **Recommendation:** Add an explicit faculty/course-owner/admin authorization guard and enqueue the work with concurrency, rate and course-size limits.
- **Verification required:** Route tests: student receives 403 without analyzer/GitHub calls; authorized faculty receives accepted status and queued job.
- **Execution:** Not sent to a live API because services were unavailable.

### PX-04 — Random team formation includes non-student course memberships

- **Severity:** MEDIUM — team/data integrity
- **Affected:** `apps/api/src/courses.ts`, `POST /:courseId/teams/form` and `POST /join`
- **Reproduction:** Enroll a faculty/instructor account using a course join code, then form teams as the course owner.
- **Expected:** Generated student teams contain only enrolled students.
- **Actual:** The join route allows all roles, while team formation passes every `course.memberships.userId` to `formTeams` without checking `user.role`.
- **Recommendation:** Fetch/filter memberships to `STUDENT` when forming teams, and explicitly decide whether faculty accounts may join student courses.
- **Verification required:** Unit/integration test with both student and faculty memberships; assert only students appear in generated teams.
- **Execution:** Source review only.

### PX-05 — Rubric edits orphan prior criterion scores; concurrent saves can duplicate evaluations

- **Severity:** MEDIUM — grading/data integrity
- **Affected:** `apps/api/src/evaluations.ts`, rubric `PUT` and `PUT /:teamId/evaluations`; `apps/api/prisma/schema.prisma`, `RubricEvaluation`
- **Reproduction A:** Save an evaluation, replace rubric criteria, then export CSV.  
  **Reproduction B:** Submit two first-time saves concurrently for the same course/team/student.
- **Expected:** Historical scores remain attributable to their rubric version, and one logical evaluation exists per team/student (or per intended evaluation target).
- **Actual:** Rubric replacement deletes and recreates criteria, changing criterion IDs used as keys in `scores` JSON. Prior totals remain, but current CSV criteria may not match old keys. Evaluation save uses `findFirst` followed by create/update, while the schema has only a non-unique index, so concurrent first saves can create duplicates.
- **Recommendation:** Version or snapshot rubric criteria with evaluations (or prevent replacement after grading); define the intended uniqueness rule and enforce it transactionally/database-side.
- **Verification required:** Regression test for rubric edit/export with existing grades and a concurrent duplicate-save integration test against a disposable database.
- **Execution:** Not run against a database.

### PX-06 — Logout clears the cookie but does not revoke a copied JWT

- **Severity:** MEDIUM — session security
- **Affected:** `apps/api/src/auth.ts`, `/logout` and JWT issuance
- **Reproduction:** Copy a valid session JWT, log out, then replay the copied token before its eight-hour expiry.
- **Expected:** A logged-out session is rejected, including a previously copied credential.
- **Actual:** Logout only clears the browser cookie; `requireAuth` continues to accept the JWT until expiry because there is no revocation/session-version check.
- **Recommendation:** Use server-side sessions, a token-version/revocation store, or explicitly document logout as local-cookie removal and shorten the exposure window.
- **Verification required:** Auth test proving a logged-out/revoked session cannot access a protected route.
- **Execution:** Static review only.

### PX-07 — Upload controls do not enforce size/type safety or object lifecycle

- **Severity:** MEDIUM — storage/abuse risk
- **Affected:** `apps/api/src/team-routes.ts`, presign upload/download; `apps/api/src/storage.ts`; `apps/web/components/kanban-board.tsx`
- **Reproduction:** Request a presigned URL with an arbitrary syntactically valid MIME type, upload a very large or active file, then delete its task.
- **Expected:** Upload size and allowed type are enforced; active content is handled safely; abandoned/deleted attachments are cleaned up or accounted for.
- **Actual:** The API validates a MIME string’s syntax and sanitizes the filename, but no size limit, allowlist, malware/content scan, or R2 deletion lifecycle is evident. Deleting a task does not delete its R2 object.
- **Recommendation:** Enforce a size cap in the signed policy or upload proxy, allowlist types, set safe download disposition, scan where required, and implement orphan cleanup.
- **Verification required:** Tests for zero/oversized/disallowed files, upload failure, unauthorized download and task/object cleanup.
- **Execution:** No R2 credentials or live upload test used.

### PX-08 — GitHub author attribution does not verify team membership

- **Severity:** MEDIUM — contribution accuracy
- **Affected:** `apps/api/src/contribution-queue.ts`, `processGitHubEvent`
- **Reproduction:** A GitHub user who is not a ProjectX team member pushes to a linked repository using an account whose GitHub ID maps to a ProjectX user.
- **Expected:** Contribution attribution should distinguish enrolled team members from external contributors.
- **Actual:** The worker maps `senderGithubId` to any user and stores that user ID on the contribution event without checking `TeamMember`. Team-level totals may include external work attributed to a non-member.
- **Recommendation:** Verify team membership at processing time; retain unknown/non-member authors as explicitly external/unattributed instead of treating them as enrolled contributors.
- **Verification required:** Worker integration test for member, known non-member, unknown sender and late membership changes.
- **Execution:** Static review only.

### PX-09 — Enrollment/team membership consistency is application-enforced only

- **Severity:** MEDIUM — data integrity
- **Affected:** `apps/api/prisma/schema.prisma`, `CourseMembership` and `TeamMember`; team/member write routes
- **Reproduction:** Insert a `TeamMember` record for a user not enrolled in the team’s course using a future admin/import path or direct database maintenance.
- **Expected:** Every team member must be a student enrolled in the same course, or an explicit policy exception must be represented.
- **Actual:** The schema has independent user/team foreign keys and a composite team-membership key, but no relation/constraint tying a team member to course enrollment. Current application routes validate enrollment when adding members, but this invariant is not database-enforced.
- **Recommendation:** Centralize membership writes and add a database-safe integrity strategy (for example a normalized relation or trigger/transaction policy); audit existing rows before rollout.
- **Verification required:** Database integration test rejecting cross-course/non-student team membership and checking concurrent enrollment changes.
- **Execution:** Live database inspection blocked.

### PX-10 — Course join codes have no expiry or revocation mechanism

- **Severity:** MEDIUM — access lifecycle
- **Affected:** `apps/api/prisma/schema.prisma`, `Course.joinCode`; `apps/api/src/courses.ts`, course creation/join
- **Reproduction:** Share a course code, then attempt to revoke or expire it after accidental disclosure.
- **Expected:** If the course policy requires revocation/expiry, the owner can invalidate a leaked code without deleting/recreating the course.
- **Actual:** A unique join code is generated once and accepted indefinitely; no expiry, disabled state, or regenerate endpoint is present.
- **Recommendation:** Decide the policy for the pilot; add expiry/revocation controls if required and audit membership before code rotation.
- **Verification required:** Tests for valid, expired, revoked and rotated codes plus duplicate-join idempotency.
- **Execution:** Source/schema review only.

### PX-11 — Liveness endpoint does not indicate API dependency readiness

- **Severity:** LOW/MEDIUM — operational reliability
- **Affected:** `apps/api/src/server.ts`, `/health`; `docker-compose.yml`, API service
- **Reproduction:** Start the API while PostgreSQL or Redis is unavailable and query `/health`.
- **Expected:** Orchestrators distinguish process liveness from database/queue readiness.
- **Actual:** `/health` always returns `{status:"ok"}`; Compose defines no API healthcheck and web uses start-order dependency rather than API readiness.
- **Recommendation:** Keep a lightweight liveness check and add a separate readiness check for database/queue; configure Compose healthcheck and dependency conditions.
- **Verification required:** Integration tests with DB/Redis unavailable and recovery.
- **Execution:** Blocked by unavailable Docker daemon.

### PX-12 — E2E collection is currently not a reliable gate in this environment

- **Severity:** MEDIUM — test reliability
- **Affected:** `tests/postman/projectx.postman_collection.json`, root `package.json`
- **Reproduction:** Run `pnpm test:e2e` while API/analyzer are stopped.
- **Expected:** The E2E suite runs against an isolated, provisioned test stack and fails with clear setup diagnostics when prerequisites are absent.
- **Actual:** All 12 requests failed with `ECONNREFUSED`; 13 assertions then failed due to absent responses. Collection uses fixed sample IDs and does not provision/reset an isolated DB. No running stack was available in this audit.
- **Recommendation:** Add a dedicated disposable E2E environment/database setup and teardown; ensure requests assert response status/body and report infrastructure prerequisites before execution.
- **Verification required:** Clean-stack E2E run that proves health, public response allowlist and 401/403 guards without touching persisted user data.
- **Execution:** Attempted; no service requests reached the application.

## 5.1 Phase 2 remediation update — 2026-12-05

The following changes address the highest-priority findings without changing the Prisma schema or touching database records.

### PX-01 — Existing teams are preserved

- **Root cause:** `POST /:courseId/teams/form` called `team.deleteMany` inside its transaction before creating newly formed teams.
- **Files modified:** `apps/api/src/courses.ts`, `apps/api/src/courses.test.ts`.
- **Fix implemented:** Removed deletion behavior. Formation checks for existing teams inside the transaction and returns `409` without creating replacements. A concurrent unique-name `P2002` conflict is also returned as `409`; Prisma rolls back the losing transaction. Candidate memberships are filtered to `STUDENT`.
- **Regression tests:** Existing-team preservation; student-only team formation; simultaneous competing requests and unique-constraint conflict.
- **Execution result:** API suite passed (**35 tests across 7 files**).
- **Remaining risks:** Concurrency and rollback were exercised with mocked Prisma behavior, not a live PostgreSQL instance. The course/name unique constraint is present in the Prisma schema, but real database locking and task/contribution preservation still need disposable-database integration coverage.

### PX-03 — Similarity analysis authorization and throttling

- **Root cause:** The global-course scope admitted enrolled students, while the similarity-run route had no evaluator-role guard or rate limit.
- **Files modified:** `apps/api/src/courses.ts`, `apps/api/src/courses.test.ts`, `apps/api/src/scope-auth.test.ts`, `apps/api/package.json`, `package-lock.json`, `pnpm-lock.yaml`.
- **Fix implemented:** The route requires `ADMIN`, `FACULTY`, or `INSTRUCTOR`; the existing global-course middleware still verifies course access before the route. An in-memory limiter allows one run per course per 15 minutes. The dependency is `express-rate-limit`.
- **Regression tests:** Student receives `403` without invoking the similarity service; unrelated faculty are denied by global-scope authorization; faculty can run once and the next request receives `429`.
- **Execution result:** Included in the passing 35-test API suite and API build.
- **Remaining risks:** Analysis is still synchronous. The limiter is process-local, so multiple API replicas or restarts do not share counters. Queueing, shared-store throttling, real service calls and database writes remain unverified.

### PX-02 — Development Compose exposure reduced

- **Root cause:** Compose used a fixed PostgreSQL password and published all service ports on all host interfaces, including the unauthenticated analyzer.
- **Files modified:** `docker-compose.yml`, `.env.example`, `README.md`.
- **Fix implemented:** PostgreSQL now requires `POSTGRES_PASSWORD`; the API and analyzer use it for the internal database URL. Web, API, PostgreSQL and Redis host ports bind to `127.0.0.1`; the analyzer port is no longer published. Documentation marks this Compose stack as development-only.
- **Regression/validation:** `docker compose config --quiet` passed with a process-scoped validation value; no resolved configuration or `.env` contents were printed.
- **Execution result:** Compose syntax/interpolation validation passed.
- **Remaining risks:** Docker daemon/runtime and production deployment configuration were unavailable, so production hardening is not certified. The analyzer remains unauthenticated to peers on the internal Compose network. No actual credential exposure was confirmed, so no credential rotation was performed.
- **Existing volume note:** Updating the Compose variable does not change a password inside an already initialized PostgreSQL volume. The README warns to back up and coordinate a role-password rotation if such a volume exists; no volume was changed or removed.

### PX-04 and data integrity

- **Root cause:** Formation used every course membership without selecting the associated user role.
- **Files modified:** `apps/api/src/courses.ts`, `apps/api/src/courses.test.ts`.
- **Fix implemented:** Membership queries include the user role; only `STUDENT` memberships are passed to team formation. Creation remains transactional and existing teams, contribution history, tasks, and memberships are not deleted.
- **Regression test/result:** Team formation test proves generated memberships exclude faculty; included in the passing API suite.
- **Database changes:** None. No migration, live database query, or persistent data modification was performed. Existing composite membership keys, foreign keys, and `@@unique([courseId, name])` were reviewed.
- **Remaining risks:** The schema still does not enforce that every `TeamMember` is enrolled in that team's course (PX-09). Live transaction rollback and enrollment/team cross-table integrity require a disposable database test.

### Verification summary

| Check | Result |
|---|---|
| `npm test --workspace @projectx/api` | **PASS — 35 tests, 7 files** |
| `npm run build` | **PASS — API and web production builds** |
| `Set-Location apps\analyzer; python -m pytest -q` | **PASS — 13 tests** |
| `npx prisma validate --schema apps/api/prisma/schema.prisma` | **PASS — schema valid; no DB connection** |
| `docker compose config --quiet` | **PASS — configuration validation only** |
| Newman / live PostgreSQL concurrency | **NOT RUN — Docker daemon unavailable** |
| `npm audit` after targeted overrides | **13 advisories: 0 critical, 8 high, 5 moderate** |
| `npm audit --omit=dev` after targeted overrides | **3 high, 0 moderate/critical** (Prisma workspace dependency chain) |
| Web workspace audit (`npm audit --workspace @projectx/web --omit=dev`) | **0 advisories** |
| Newman empty-collection smoke | **PASS**; live API collection still not run |
| pnpm lock-only sync / install | **LOCK-ONLY PASS** during dependency update; full frozen install is **BLOCKED** by the configured ignored-build-script approval policy. `npm install --ignore-scripts` succeeded. |

### Dependency remediation

- **Original finding:** The initial full audit reported 25 advisories, including one critical Handlebars and high findings in PostCSS, lodash, node-forge, flatted, underscore, Effect, and the Prisma configuration chain.
- **Root cause:** The lockfiles contained older transitive versions pinned by the current Next.js, Prisma and Newman dependency trees. `npm audit fix --force` proposed a breaking Newman downgrade and a Next.js major upgrade.
- **Files modified:** `package.json`, `package-lock.json`, `pnpm-workspace.yaml`, and `pnpm-lock.yaml`.
- **Fix implemented:** Added matching npm/pnpm overrides for `effect@3.22.1`, `flatted@3.4.4`, `handlebars@4.7.10`, `lodash@4.18.1`, `node-forge@1.4.4`, `postcss@8.5.34`, `qs@6.17.1`, and `underscore@1.13.8`. This removes the critical Handlebars advisory and applicable same-major transitive findings without forcing a Next.js or Newman major change.
- **Regression/validation:** API tests, API/web builds, Prisma client generation/validation, and a Newman empty-collection smoke test passed after the overrides.
- **Remaining risks:** Full audit is now **13 advisories (8 high, 5 moderate, 0 critical)**. The API workspace audit still reports three high findings (`prisma`, `@prisma/config`, `deepmerge-ts`); clearing these requires a coordinated Prisma/deepmerge major upgrade. Newman’s remaining transitive findings require changes outside the current compatible dependency ranges. No forced major upgrade was applied.

No `.env` values were inspected or emitted.

The non-forced `npm audit fix --package-lock-only` produced no compatible updates; targeted overrides were then applied and tested. After remediation, the workspace-scoped API audit (`--omit=dev`) reports three high advisories in the Prisma configuration chain (`prisma`, `@prisma/config`, and `deepmerge-ts`), while the web workspace audit reports zero. The full audit reports 13 advisories (8 high, 5 moderate, 0 critical), mostly in Newman's development dependency tree. Further reduction requires major-version dependency changes and dedicated compatibility work. The analyzer's Python requirements were not audited by `npm audit`.

## 5.2 Separate reviewable change sets

The dependency remediation and the similarity rate limiter are kept as distinct file groups:

1. **Dependency remediation:** `package.json`, `package-lock.json`, `pnpm-workspace.yaml`, and `pnpm-lock.yaml`.
2. **Rate limiting:** `apps/api/src/similarity-rate-limit.ts` contains the limiter; `apps/api/src/courses.ts` attaches it after course-scope and evaluator-role authorization. The route-level regression remains in `apps/api/src/courses.test.ts`.

At Phase 2, the limiter was one request per course per 15 minutes in process memory. Phase 3 replaces that implementation with a shared Redis-backed limiter; results are recorded below. The workspace is not a Git repository, so these changes cannot be delivered as separate Git commits here; the file groups above are separated for review.

## 5.3 Phase 3 live integration and Redis rate limiting — 2026-12-05

### Package installation and build-script approval

- **Package-manager evidence:** pnpm 12.21.0 and `pnpm-lock.yaml` are present, and pnpm had reported the ignored-build issue. The repository does not declare a `packageManager`; it also tracks `package-lock.json`, while the README and Dockerfiles use npm. The canonical package manager is therefore ambiguous. pnpm was used to resolve the requested pnpm approval issue.
- **Scripts approved:** `@prisma/client` and `@prisma/engines` (Prisma Client generation and engine setup), `prisma` (Prisma CLI preinstall check), and `esbuild` (install its platform binary).
- **Script explicitly denied:** `msgpackr-extract` uses an optional native extractor; its script was not approved because the package is an optional performance optimization.
- **Installation result:** `pnpm install --frozen-lockfile --force` passed after adding the narrow `allowBuilds` policy. The approved scripts completed. The lockfile resolution was skipped as already up to date; both `package-lock.json` and `pnpm-lock.yaml` SHA-256 hashes matched their pre-install values. No package versions or lockfiles changed.
- **Remaining installation warning:** `msgpackr-extract` remains explicitly ignored. The final frozen installation completed successfully with that denial in place.
- **Files modified:** `pnpm-workspace.yaml` only for this phase; no `.env` file was modified. `.env` variable names were checked without printing values; `POSTGRES_PASSWORD` is missing.

### Docker services and Newman

- **Compose static validation:** `docker compose config --quiet` passed using a temporary process-only password placeholder; no resolved configuration or secret value was printed.
- **Docker runtime:** Docker CLI 29.9.3 and Compose v5.7.0 are installed, but `docker info` failed because the Docker Desktop Linux engine named pipe is unavailable. No container was started, no volume inspected or changed, and no migration was run. Compose service health, DB connectivity, Redis connectivity, analyzer health, web availability, and worker startup are **NOT VERIFIED**.
- **Local listeners:** Ports 4000, 8000, 5432, and 6379 were not listening; `redis-server` and `redis-cli` were unavailable.
- **Newman environment:** The collection targets `http://localhost:4000` and `http://localhost:8000`; its configured course/team/student IDs are sample identifiers and it has no authentication token. Its protected POST/PUT requests are unauthenticated and would be rejected before writes if the API were running.
- **Full Newman execution:** **12 requests attempted, 0 delivered, 13 assertions failed**. Every request failed with `ECONNREFUSED` at API port 4000 or analyzer port 8000; the public showcase assertion also could not parse a response. These are service-availability failures, not observed API authorization or business-logic failures.

### Live PostgreSQL concurrency testing

- **Result:** **BLOCKED**. Docker is unavailable and there is no verified disposable PostgreSQL test database. The `.env` `DATABASE_URL` was not used because its target cannot safely be assumed to be test-only.
- **Safety:** No test course/team was created, no team-formation request was issued against a database, no existing records were read or changed, and no migrations were run.

### Redis-backed similarity rate limiting

- **Original behavior:** Phase 2 allowed one run per course per 15 minutes in process-local memory.
- **Fix implemented:** The numerical limit and window remain one request per 15 minutes. The key is now `projectx:rate-limit:similarity:v1:<userId>:<courseId>`, as required, so the quota is shared across API instances for each authenticated user/course pair.
- **Atomicity/expiry:** The custom `express-rate-limit` store uses a Lua script with atomic `INCR`/`PTTL`/`PEXPIRE`; keys receive a fixed 15-minute expiry. Existing `RateLimit-*` headers and the 429 message/body are retained.
- **Authorization and failure handling:** Course-scope middleware and `ADMIN`/`FACULTY`/`INSTRUCTOR` role checks remain ahead of rate-limit consumption. Redis not-ready, command errors, or command timeouts (2 seconds) fail closed with HTTP 503; there is no memory or unlimited fallback.
- **Shared connection:** Added `apps/api/src/redis-client.ts`; both `contribution-queue.ts` and the limiter reuse this single per-process ioredis client. No second application Redis client is created.
- **Files modified:** `apps/api/src/redis-client.ts`, `apps/api/src/contribution-queue.ts`, `apps/api/src/similarity-rate-limit.ts`, `apps/api/src/courses.test.ts`, `apps/api/src/scope-auth.test.ts`, `apps/api/src/similarity-rate-limit.integration.test.ts`, and `README.md`.
- **Tests added:** Unit regressions cover authorized faculty within/over the limit, student denial before Redis consumption, unrelated evaluator 403 before downstream rate limiting, Redis not-ready, command-failure and timeout 503s, and the unchanged 429 response. Four real-Redis integration tests cover independent limiter instances backed by separate clients, concurrent requests, key expiry, and client connection recovery.
- **Executed results:** API suite **39 passed**; four real-Redis tests were **skipped** because `REDIS_TEST_URL` was unset and no Redis service was available. API TypeScript build **passed**. Therefore shared counters, true concurrent Redis behavior, live key expiry, and recovery have **not been verified against a running Redis service**. The tests use separately instantiated middleware/client pairs, not separate OS processes; multi-process runtime remains unverified.
- **Operational configuration:** The API uses the existing `REDIS_URL` (Compose sets `redis://redis:6379`). Integration tests require `REDIS_TEST_URL` pointing to a loopback test Redis and only delete their unique test keys. No production Redis URL is used as a test fallback.

### Dependency audit — current lockfile findings

- **No dependency changes:** Prisma major upgrades remain deferred, Newman remains at 6.2.3, and no new dependency overrides were added.
- **npm lockfile audit:** 13 vulnerable package nodes: 0 critical, 8 high, 5 moderate. API production audit: 3 high; web production audit: 0.
- **pnpm lockfile audit:** Five advisory IDs: two high and three moderate. Pnpm paths identify the affected chains:
  - Prisma: `apps__api > @prisma/client > prisma > @prisma/config > deepmerge-ts@7.1.5` and `apps__api > prisma > @prisma/config > deepmerge-ts@7.1.5`.
  - Newman CSV parser: `newman > csv-parse@4.16.3`.
  - Newman runtime/Jose: `newman > postman-runtime > jose@4.14.4`.
  - Newman UUID `3.4.0`: `. > newman > postman-runtime > serialised-error > uuid` and `. > newman > serialised-error > uuid`.
  - Newman UUID `8.3.2`: `. > newman > postman-collection > uuid`; `. > newman > postman-request > uuid`; `. > newman > postman-runtime > postman-sandbox > postman-collection > uuid`; `. > newman > postman-runtime > uuid`; `. > newman > postman-runtime > postman-collection > uuid`; `. > newman > postman-runtime > postman-request > uuid`.
  - Newman Faker `5.5.3`: `. > newman > postman-collection > @faker-js/faker`; `. > newman > postman-runtime > postman-sandbox > postman-collection > @faker-js/faker`; `. > newman > postman-runtime > postman-collection > @faker-js/faker`.
- **Limitations:** npm counts vulnerable package nodes while pnpm reports distinct advisory IDs, so the totals are not directly comparable. Python analyzer requirements were not included in npm/pnpm audits. Existing high findings require coordinated Prisma/deepmerge work or Newman dependency-tree changes; no forced upgrade was applied.

## 5.4 Phase 4 Docker recovery and live verification — 2026-12-05

### Docker diagnosis

- **Observed state:** Docker CLI 29.9.3 and Compose v5.7.0 are installed. No `Docker Desktop`, `com.docker.backend`, or `dockerd` process was running. The selected context is `desktop-linux`, but its `dockerDesktopLinuxEngine` named pipe does not exist; `docker info` fails to connect. The Docker context itself is configured.
- **WSL state:** `WslService` and `vmcompute` are running; WSL default version is 2. Ubuntu and `docker-desktop` distributions are present but stopped. The evidence most strongly indicates Docker Desktop/the Linux engine is not started. It does not show that WSL2 is missing; if starting Docker Desktop does not resolve the pipe, its WSL backend/integration needs inspection. Docker was not reinstalled, restarted, reset, or otherwise modified.
- **Recovery steps for the operator:**
  1. Launch Docker Desktop from the Start menu and wait for its status to report that the engine is running. The selected `desktop-linux` context is already appropriate; do not switch contexts unless the Desktop UI shows a different configured engine.
  2. Verify with `docker context show` and `docker info`. If the UI is open but the engine remains stopped, use Docker Desktop’s ordinary Restart action (not Troubleshoot > Reset to factory defaults).
  3. If the named pipe is still missing, check Docker Desktop Settings for the WSL 2 based engine and Ubuntu WSL integration, then inspect Docker Desktop diagnostics. WSL2 and its host services are already present/running.
  4. Do not delete containers, images, volumes, or networks to recover the engine. Do not use `docker compose down -v`.

### Environment and credentials

- **Required names:** `.env.example` lists `POSTGRES_PASSWORD`, `DATABASE_URL`, `JWT_SECRET`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, and `GITHUB_WEBHOOK_SECRET`; Compose requires a non-empty `POSTGRES_PASSWORD`. `REDIS_URL` and `ANALYZER_URL` configure service endpoints. Gemini and R2 values are optional for the requested health checks.
- **Presence check:** `.env` was inspected only for variable names and empty/non-empty status. `POSTGRES_PASSWORD` is missing; other API-required names were present. No values were printed, changed, or copied into this report.
- **Local generation guidance:** For a new disposable local database only, generate a URL-safe 32-byte random password locally:
  ```powershell
  $bytes = New-Object byte[] 32
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($bytes)
  $password = [Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_')
  ```
  Put that value in the local `.env` as `POSTGRES_PASSWORD` and use the same URL-safe value in `DATABASE_URL`. Do not send it in chat or commit it. Do not replace a credential for an initialized volume; first confirm the existing database and use its current credential or a coordinated, backed-up rotation.
- **Existing volume handling:** Whether a PostgreSQL volume exists could not be checked because the daemon is unavailable. Changing `POSTGRES_PASSWORD` in Compose does not rotate the role password in an initialized volume. Before using an existing volume, locate its current credential in the local secret store and coordinate any database role/password rotation only after a backup and confirmation that the database is disposable; never delete the volume or silently replace its credential.

### Package-manager workflow

- **Repository intent:** There is no root `packageManager` field or pinned package-manager version. The strongest checked-in workflow is npm: root `package.json` defines npm workspaces, README instructs `npm install`, and both API/web Dockerfiles copy `package-lock.json` and run `npm ci`. The npm lockfile is lockfile version 3.
- **Current tools:** Node `v22.14.0`, npm `10.9.2`, and pnpm `12.21.0` were present. The repository also has a pnpm workspace file and lockfile version 9, including pnpm-only `allowBuilds` settings. Thus pnpm is configured, but not declared as the canonical manager/version.
- **Consequences:** npm and pnpm can resolve different dependency graphs; editing/installing with one may leave the other lockfile stale. Docker builds use only `package-lock.json`, while pnpm build-script approvals do not govern npm lifecycle scripts. Audits of the two locks consequently report in different formats and counts.
- **Recommendation:** Use Node 22 with npm 10 and `npm ci` for local, CI, and Docker parity, followed by the documented npm scripts. Avoid `npm install` when a frozen install is intended. Keep both existing lockfiles untouched until the project explicitly chooses whether to standardize/remove one; no lockfile was deleted or regenerated in this phase.

### Service startup and live tests

- **Result:** Task 4 could not proceed: Docker’s engine is unavailable and `POSTGRES_PASSWORD` is missing. No PostgreSQL, Redis, API, analyzer, web, or worker services were started; no containers or volumes were inspected or changed.
- **Migration safeguard:** The API Dockerfile’s default command runs `prisma migrate deploy` before starting the API. Because this phase forbids automatic migrations, the API must not be launched with that default command. A future start requires an explicit reviewed no-migration command override (and a database whose schema is already suitable), or separate authorization for a migration plan. None was run.
- **Worker layout:** Compose has no separate worker service; the BullMQ worker is started inside the API process.
- **Task 5:** Real-Redis tests, PostgreSQL concurrency/persistence tests, and an isolated Newman run remain **BLOCKED**. The four Redis integration tests remain skipped without `REDIS_TEST_URL`; the previously executed full Newman run had 12 connection-refused requests and 13 failed assertions. No API instances, test records, or disposable database were created.
- **Deployment readiness at Phase 4:** **NOT READY for live service verification or a pilot.** At that point Docker was unavailable and the local password variable was missing. Phase 5's later recovery and runtime results are recorded in §5.5.

## 5.5 Phase 5 live integration verification — 2026-12-06

### Phase A — Current runtime (read-only)

- Docker context: `desktop-linux`; Docker Engine 29.9.3. Docker reports five running containers and one stopped container.
- `projectx-postgres-1`: **running, healthy**; host binding `127.0.0.1:5432`; existing `projectx_postgres-data-pg17` volume remains mounted.
- `projectx-redis-1`: **running, healthy**; host binding `127.0.0.1:6379`; existing `projectx_redis-data` volume remains mounted.
- `projectx-analyzer-1`: **running, healthy**; no host port binding. `http://analyzer:8000/health` returned HTTP 200 from the API container on the Compose network.
- `projectx-api-recovery`: **running**, restart count 0; host binding `127.0.0.1:4000`; `/health` returned HTTP 200. A read-only Prisma `SELECT 1` and Redis `PING` from this container both succeeded.
- `projectx-web-1`: **running**, restart count 0; host binding `127.0.0.1:3000`; returned HTTP 200. In a browser at origin `http://localhost:3000`, a credentialed fetch to API `/health` returned HTTP 200, confirming browser-to-API CORS/connectivity.
- `projectx-api-1`: remains **stopped, exit 255**, with its prior wildcard `0.0.0.0:4000` binding in container configuration. It was not started.
- No migration, service restart, API replacement, database row query, or database write was performed. The API recovery container identity and start time remained unchanged.

### Runtime image/source mismatch

- **Finding:** The running API image was created on 2026-12-03 and does not contain `apps/api/dist/similarity-rate-limit.js`; its compiled `courses.js` does not reference `createSimilarityRunLimiter`, `RedisRateLimitStore`, or the limiter response. The current workspace source imports `similarityRunLimiter` and attaches it to the similarity-run route.
- **Root cause:** `projectx-api-recovery` is running an older image built before the Redis-backed limiter change. Health and database connectivity therefore establish that the old API process is operational, but do not establish that the current limiter is deployed in that process.
- **Action:** No image rebuild or container replacement was attempted because the recovery API must remain running. Any rebuild/redeploy requires an explicit maintenance decision and a no-migration startup path; the Dockerfile default still runs `prisma migrate deploy`.
- **Risk:** The current live application API's similarity endpoint cannot be certified as using the Redis limiter until an approved current image is built and deployed.

### Phase B — Real Redis rate-limiter verification

- **Real-Redis test command:** focused Vitest run for `similarity-rate-limit.integration.test.ts` with `REDIS_TEST_URL=redis://127.0.0.1:6379`.
- **Result:** **4 tests passed**. The wider API suite also passed (**43 tests across 8 files**) with the real-Redis URL set.
- The four integration cases exercised separate Redis clients/limiter instances, twenty concurrent requests, the 15-minute TTL and expiry behavior, and fail-closed 503 behavior for a disconnected client followed by recovery.
- **Cross-process check:** With user approval, two short-lived Node processes loaded the current TypeScript limiter source and used distinct Redis connections against the running Redis service. This was an isolated HTTP harness, not a second full ProjectX API server; it did not connect to PostgreSQL, start a BullMQ worker, run migrations, or replace the recovery API.
  - First process request: **200**; same user/course through the second process: **429**.
  - Same user/different course: **200**; different user/same course: **200**.
  - Observed TTL: **899,974 ms** (within the 15-minute window).
  - Twenty simultaneous requests across both processes: **1 returned 200, 19 returned 429**.
  - Temporary processes exited and their unique Redis test keys were deleted.
- **Limitation:** The disconnected-client 503 test did not stop the live Redis service. The harness verifies the current source limiter across OS processes, but the currently running API image is stale as documented above.

### Phase C — PostgreSQL integration and concurrency

- A read-only catalog query found only the `projectx` and default `postgres` databases; no isolated test database is available.
- **Result: BLOCKED.** Per instructions, no course/team/task/membership fixtures were created and no team-formation or concurrent write tests were run against the existing `projectx` database.
- Only `SELECT 1` and a database-name catalog listing were executed. Existing application records were not queried or changed.

### Phase D — Full Newman collection

- The inspected collection contains **12 requests** and **13 assertions**. Its POST requests (vaporware audit, viva generation) and PUT request (rubric evaluation) expect anonymous callers to receive 401 before any mutation; they were run without authentication.
- Newman ran the complete collection from the API container so the analyzer's internal-only `analyzer:8000` address remained private. The recovery API was addressed at `127.0.0.1:4000`; sample course/team/student IDs were used only in unauthenticated guard requests.
- **Result: 12 requests executed, 13 assertions passed, 0 failed, 0 HTTP errors, 0 blocked requests.** API health, analyzer health, and public showcase returned 200; every protected request returned the expected 401. No request was authenticated or reached a data-writing handler.
- The temporary collection copy inside the recovery container was removed after the run.

### Phase E — Outcome and remaining blockers

- **Files modified in the workspace during Phase 5:** `PROJECTX_COMPLETE_EDGE_CASE_AUDIT.md` only. No application source, Compose configuration, `.env`, database records, migrations, volume contents, or container lifecycle were changed. A temporary Newman collection file was copied into the recovery container and removed after the run.
- **Database changes:** None. Unique temporary Redis limiter keys were removed.
- **Passed:** Runtime health and port checks; browser-to-API health fetch; analyzer internal health; API-to-PostgreSQL and API-to-Redis read-only connectivity; 4 focused real-Redis tests; multi-process shared-counter/scope/atomicity check; full Newman collection.
- **Not verified:** Real PostgreSQL team preservation, task/membership preservation, student-only formation, concurrent formation, rollback, and persistence. No isolated DB exists. Full authenticated API similarity execution was not attempted because it could write analysis data, and the live image is stale.
- **Readiness:** Infrastructure and smoke verification are **OPERATIONAL**, but Phase 5 and pilot readiness remain **NOT READY** pending a disposable PostgreSQL integration environment, approved deployment of a current API image without automatic migrations, and resolution of the remaining audit findings.

## 6. Positive evidence

- OAuth callback validates a short-lived state cookie with constant-time comparison; session cookies are HTTP-only, SameSite=Lax, Secure in production, and JWTs expire after eight hours.
- Authentication reloads the user role from PostgreSQL on each protected request, so authorization does not trust a stale role embedded in the token.
- Webhook signatures use HMAC-SHA256 with timing-safe comparison; event deliveries use deterministic queue IDs and persisted unique external IDs.
- Private team scope is checked in API middleware; existing scope helper tests cover unrelated-student denial.
- `CourseMembership` and `TeamMember` use composite primary keys; team names are unique per course; contribution delivery IDs are unique.
- Public showcase endpoints filter to published teams and select only explicit public fields. The existing evaluation test checks that task/anomaly/rubric/viva/README fields are absent from the response.
- CSV output quotes cells and neutralizes formula-leading content; PDF/CSV response headers have unit coverage.
- Analyzer request models use strict field validation and request-size limits; AI output uses constrained Pydantic response schemas. Missing Gemini keys are labeled `mock-fallback`.
- Prisma schema validation, API tests, analyzer tests, API build and web build pass.
- `.env` is listed as ignored in `.gitignore`; its values were not inspected or emitted.

## 7. Missing or incomplete automated tests

1. **Database-backed integration tests:** course enrollment, team membership, concurrent updates, cascading deletes, migrations, evaluation uniqueness and rollback.
2. **Auth integration tests:** OAuth provider failures, missing email, expired/invalid JWT, logout replay and actual role lookup.
3. **Webhook worker tests:** idempotency under retry/concurrency, author membership, out-of-order delivery, GitHub rate-limit/failure.
4. **R2 tests:** upload size/type enforcement, expiry, download authorization, failed upload and cleanup.
5. **Analyzer failure tests:** actual HTTP contract, timeout, malformed/empty Gemini response, rate/quota behavior and database unavailable behavior.
6. **Frontend tests:** component behavior, error/empty/loading states, keyboard interaction, narrow viewport and theme behavior.
7. **Browser E2E:** student joins with GitHub, faculty adds student, data persists after refresh, private-team direct URL protection, public showcase privacy.
8. **Operational tests:** API readiness, Redis/Postgres restart recovery, worker crash/retry, container health and resource limits.
9. **Performance tests:** bounded, non-destructive tests for large course/team counts and similarity pair growth.

## 8. Remaining prioritized fix plan

### Priority 1 — Before any pilot with network-reachable services

1. Move similarity work to a bounded queue and run the added shared-Redis integration tests against a disposable Redis service; add API/worker concurrency tests.
2. Harden and validate the actual production deployment: managed credentials, private service networking, and analyzer authentication.
3. Resolve remaining dependency advisories with tested upgrades; the analyzer's Python dependencies still need a separate audit.

### Priority 2 — Before grading real student work

4. Version rubric criteria and make evaluation writes unique/atomic.
5. Verify GitHub contribution authorship against team membership.
6. Enforce upload size/type policies and attachment cleanup.
7. Decide and implement join-code revocation/expiry policy.
8. Strengthen database-level or centrally enforced membership/course integrity.

### Priority 3 — Pilot reliability and confidence

10. Add session revocation semantics for logout.
11. Add readiness probes and failure/recovery checks.
12. Provision isolated E2E DBs and add frontend/browser tests.
13. Resolve remaining dependency advisories; run accessibility, performance and real external integration testing in a controlled environment.

## 9. Final audit limitations and safety

- During the initial read-only audit, no source files, migrations, environment values, or production/live database records were changed. The Phase 2 source/configuration changes above were made afterward; no database records or migrations were changed.
- Docker was unavailable during the initial audit. In Phase 5, only `SELECT 1` and a read-only database-name catalog query were run; no application table rows were queried.
- No GitHub, R2, Gemini or external API calls were made for testing.
- Newman requests could not reach the local API/analyzer; results are infrastructure failures, not evidence that the route assertions pass or fail against a running application.
- Findings based on source/configuration review are labeled accordingly and need the verification tests specified above.
- The standalone Pramana master source document was not present among workspace Markdown files; this report uses the provided audit checklist and repository README as its comparison basis.
