<div align="center">

# **PRAMANA / ProjectX** — प्रमाण / Pramāṇa

**Verifiable Proof-of-Work · Automated Academic Project Evaluation · Verified Talent Showcase Platform**

[![Version](https://img.shields.io/badge/Version-2.0-blue?style=for-the-badge)](https://github.com/Ganesh2006646/ProjectX)
[![Status](https://img.shields.io/badge/Status-Architecture%20%26%20MVP%20Specification-green?style=for-the-badge)](https://github.com/Ganesh2006646/ProjectX)
[![License](https://img.shields.io/badge/License-MIT-yellow?style=for-the-badge)](LICENSE)
[![Maintenance](https://img.shields.io/badge/Maintained%3F-Yes-brightgreen?style=for-the-badge)](https://github.com/Ganesh2006646/ProjectX/graphs/commit-activity)

</div>

---

<div align="center">

### 🎯 **"Proof of Work for Every Classroom. Verified Talent for the World."**

</div>

---

## 📖 Overview

**Pramana** is a real-time academic project management, automated contribution verification, similarity auditing, and AI-assisted evaluation platform that bridges universities and the tech hiring ecosystem.

Every year, millions of college students build capstone and course projects that end up as dead zip files on Google Drive — while professors spend weeks grading teams blindly without knowing who actually wrote the code. Pramana integrates directly into student Git workflows to measure **genuine AST-level contributions**, detect **cross-team idea and code similarity in real time**, and generate **personalized AI viva questions** for faculty reviews. Top faculty-endorsed projects can opt into a public showcase where recruiters and startups discover, star, and hire verified builders based on **real proof-of-work — not inflated resumes**.

---

## 🎨 Brand Identity

| Attribute | Detail |
|-----------|--------|
| **Name** | Pramana (Sanskrit: प्रमाण / Pramāṇa) |
| **Meaning** | Valid means of knowledge · Verifiable proof · Indisputable evidence |
| **Strategic Fit** | Replacing subjective grading and unverified resumes with tamper-proof engineering evidence |
| **Tagline** | "Proof of Work for Every Classroom. Verified Talent for the World." |
| **Version** | 2.0 — Clean-Slate Software-Engineered Rebuild |

---

## 🚀 Key Features

### 🔍 Genuine Contribution Engine
AST-level contribution scoring using Tree-sitter (40+ languages). Automatically filters lockfiles, build outputs, binaries, and whitespace-only diffs. Transparent scoring formula with anomaly detection for last-minute dumps.

### 🧠 Similarity Auditing Engine
Background jobs compare Winnowing source fingerprints and 384-dimensional README vectors in pgvector. Scores help faculty identify pairs for review.

### 🤖 AI Viva Co-Pilot
Per-student, context-grounded viva question generation using Gemini Flash API. AI vaporware audit check to surface projects that look good but lack substance.

### 👨‍🏫 Faculty Evaluation Console
Unified team scorecard combining Contribution Fairness Index, similarity alerts, milestone punctuality, and AI-assisted rubric grading. One-click CSV/PDF grade export for accreditation.

### 🌟 Public Showcase & Talent Marketplace
Dual opt-in publishing (faculty endorses → team lead approves → secret scanner checks → goes live). Verified contributor badges, star/upvote buttons, LinkedIn-ready Proof-of-Work cards, recruiter contact triggers.

### 🏛️ Institutional Governance
Standardized project governance across departments. NAAC / NBA / ABET accreditation compliance documentation with PO/CO mapping and project proofs.

---

## 🛠️ Tech Stack

<table>
  <tr>
    <td><b>Layer</b></td>
    <td><b>Technology</b></td>
    <td><b>Purpose</b></td>
  </tr>
  <tr>
    <td>Frontend</td>
    <td><a href="#"><img src="https://img.shields.io/badge/Next.js-black?style=flat-square&logo=next.js&logoColor=white" height="20"/></a></td>
    <td>React framework for campus portal</td>
  </tr>
  <tr>
    <td>API (Core)</td>
    <td><a href="#"><img src="https://img.shields.io/badge/Node.js-339933?style=flat-square&logo=nodedotjs&logoColor=white" height="20"/></a></td>
    <td>REST API and webhook handling</td>
  </tr>
  <tr>
    <td>API (AI/ML Workers)</td>
    <td><a href="#"><img src="https://img.shields.io/badge/FastAPI-009688?style=flat-square&logo=fastapi&logoColor=white" height="20"/></a></td>
    <td>AST parsing, similarity, AI viva</td>
  </tr>
  <tr>
    <td>Database</td>
    <td><a href="#"><img src="https://img.shields.io/badge/PostgreSQL-336791?style=flat-square&logo=postgresql&logoColor=white" height="20"/></a></td>
    <td>Primary relational data store</td>
  </tr>
  <tr>
    <td>ORM</td>
    <td><a href="#"><img src="https://img.shields.io/badge/Prisma-2D3748?style=flat-square&logo=prisma&logoColor=white" height="20"/></a></td>
    <td>Type-safe database access</td>
  </tr>
  <tr>
    <td>Cache / Queue</td>
    <td><a href="#"><img src="https://img.shields.io/badge/Redis-DC382D?style=flat-square&logo=redis&logoColor=white" height="20"/></a> + <a href="#"><img src="https://img.shields.io/badge/BullMQ-333333?style=flat-square" height="20"/></a></td>
    <td>Webhook ingestion, async workers</td>
  </tr>
  <tr>
    <td>Object Storage</td>
    <td><a href="#"><img src="https://img.shields.io/badge/Cloudflare_R2-F38020?style=flat-square&logo=cloudflare&logoColor=white" height="20"/></a></td>
    <td>Milestone document uploads</td>
  </tr>
  <tr>
    <td>AST Analysis</td>
    <td><a href="#"><img src="https://img.shields.io/badge/Tree--sitter-1C1C1C?style=flat-square" height="20"/></a></td>
    <td>40+ language syntax parsing</td>
  </tr>
  <tr>
    <td>Vector DB</td>
    <td><a href="#"><img src="https://img.shields.io/badge/pgvector-8A2BE2?style=flat-square" height="20"/></a></td>
    <td>Semantic similarity search</td>
  </tr>
  <tr>
    <td>AI/LLM</td>
    <td><a href="#"><img src="https://img.shields.io/badge/Gemini_Flash-4285F4?style=flat-square&logo=google&logoColor=white" height="20"/></a></td>
    <td>Viva question generation</td>
  </tr>
  <tr>
    <td>Auth</td>
    <td><a href="#"><img src="https://img.shields.io/badge/GitHub_OAuth-2088FF?style=flat-square&logo=github&logoColor=white" height="20"/></a> + JWT</td>
    <td>Authentication & authorization</td>
  </tr>
  <tr>
    <td>Testing</td>
    <td><a href="#"><img src="https://img.shields.io/badge/Vitest-7F3DFF?style=flat-square&logo=vitest&logoColor=white" height="20"/></a> + <a href="#"><img src="https://img.shields.io/badge/Pytest-3776AB?style=flat-square&logo=pytest&logoColor=white" height="20"/></a> + <a href="#"><img src="https://img.shields.io/badge/Newman-1775A4?style=flat-square" height="20"/></a></td>
    <td>Unit, integration, e2e</td>
  </tr>
  <tr>
    <td>Containerization</td>
    <td><a href="#"><img src="https://img.shields.io/badge/Docker-2496ED?style=flat-square&logo=docker&logoColor=white" height="20"/></a> + <a href="#"><img src="https://img.shields.io/badge/Docker_Compose-2496ED?style=flat-square&logo=docker&logoColor=white" height="20"/></a></td>
    <td>Monorepo deployment</td>
  </tr>
</table>

---

## 🏗️ System Architecture

```mermaid
graph TD
    Student[🎓 Student]:::user
    Faculty[👨‍🏫 Faculty]:::user
    Recruiter[💼 Recruiter]:::user
    
    NextJS[Next.js Frontend]:::frontend
    
    NodeAPI[Node.js API]:::api
    FastAPI[FastAPI Workers]:::worker
    
    Postgres[(PostgreSQL)]:::db
    Redis[(Redis)]:::cache
    R2[(Cloudflare R2)]:::storage
    
    GitHub[GitHub App]:::external
    Gemini[Gemini Flash API]:::external
    
    Student -->|Join Code / Git Sync| NextJS
    Faculty -->|Course Setup / Grading| NextJS
    Recruiter -->|Browse Showcase| NextJS
    
    NextJS --> NodeAPI
    NodeAPI -->|GitHub Webhooks| GitHub
    GitHub -->|Push / PR Events| Redis
    Redis -->|BullMQ Workers| FastAPI
    FastAPI -->|AST / Similarity| Postgres
    FastAPI -->|Semantic Search| Postgres
    FastAPI -->|Viva Questions| Gemini
    NodeAPI --> Postgres
    NodeAPI -->|Doc Uploads| R2
    
    classDef user fill:#e1f5fe,stroke:#01579b,stroke-width:2px
    classDef frontend fill:#fff3e0,stroke:#e65100,stroke-width:2px
    classDef api fill:#f3e5f5,stroke:#4a148c,stroke-width:2px
    classDef worker fill:#e8f5e9,stroke:#1b5e20,stroke-width:2px
    classDef db fill:#ffebee,stroke:#b71c1c,stroke-width:2px
    classDef cache fill:#fff8e1,stroke:#ff6f00,stroke-width:2px
    classDef storage fill:#e0f2f1,stroke:#004d40,stroke-width:2px
    classDef external fill:#f5f5f5,stroke:#424242,stroke-width:2px
```

---

## ⚡ Two Highlight Engines

### Engine 1 — Genuine Contribution Engine

| Component | Detail |
|-----------|--------|
| **Ingestion** | GitHub App Webhooks (push, pull_request, pull_request_review) → Redis + BullMQ workers |
| **Noise Filtering** | Excludes lockfiles, build outputs, node_modules, binary/media, auto-generated migrations, whitespace/comment-only diffs |
| **AST Analysis** | Tree-sitter (40+ languages) classifies diff lines into High-Impact Logic vs. Low-Impact Boilerplate |
| **Scoring Formula** | `Contribution Score = 0.45·AST_Logic + 0.20·ActiveDays + 0.15·PR_Reviews + 0.10·Docs + 0.10·Testing − BurstPenalty` |
| **Anomaly Detection** | Flags last-minute dumps, burst commits, and uneven contribution patterns |

### Engine 2 — Similarity Auditing Engine

| Component | Detail |
|-----------|--------|
| **Fingerprinting** | Winnowing algorithm for code-similarity detection |
| **Semantic Similarity** | sentence-transformers + pgvector for section-level README similarity |
| **Cross-Team Detection** | Real-time plagiarism and idea duplication alerts across all teams in a course |
| **UI** | Side-by-side similarity view highlighting matching concepts across teams |

---

## 🗺️ Roadmap

| Phase | Timeline | Core Focus | Key Deliverables | Status |
|-------|----------|------------|------------------|--------|
| **Phase 1** | Weeks 1–8 | Core MVP Engine | Campus governance, scoped workspaces, GitHub sync, contribution & similarity engines, AI viva co-pilot, faculty rubric grading | 🟡 In Progress |
| **Phase 2** | Months 3–4 | Campus Pilot & Accreditation | Live university deployment, NAAC/NBA/ABET PDF exporter, pair-programming support, non-CS hybrid R2 uploads | 🔲 Planned |
| **Phase 3** | Months 5–8 | Public Showcase & Portfolios | Dual opt-in publishing, automated secret scanner, public explore/star/upvote portal, LinkedIn-ready PoW cards | 🔲 Planned |
| **Phase 4** | Months 9–12 | Recruiter Portal & Capstones | Recruiter search & filters, company-sponsored problem statements, grant/funding pipeline, multi-institution analytics | 🔲 Planned |

---

## 📋 8-Week MVP Sprint Plan

| Sprint | Weeks | Focus | Key Deliverables |
|--------|-------|-------|------------------|
| **Sprint 1** | 1–2 | Foundation, Auth & Core Domain | Monorepo setup (Next.js + Node API + FastAPI + Docker Compose), PostgreSQL + Prisma, JWT + GitHub OAuth 2.0, RBAC (Admin/Faculty/Student), course creation + join-code, team formation engine |
| **Sprint 2** | 3–4 | Dual-Scope Workspace & GitHub Pipeline | Global vs. Private Team Scope UI isolation, live README sync, Kanban board, GitHub webhook handler + Redis + BullMQ, Cloudflare R2, immutable ContributionEvent logging |
| **Sprint 3** | 5–6 | The Two Highlight Engines | FastAPI Tree-sitter AST worker, diff filtering, AST scoring formula, anomaly flags, contribution heatmap, sentence-transformers + pgvector, README similarity engine, Winnowing prototype |
| **Sprint 4** | 7–8 | Evaluation Console, AI Viva & Polish | Faculty dashboard, AI vaporware audit, per-student viva questions (Gemini Flash), interactive rubric grading, CSV/PDF export, public showcase MVP, comprehensive testing (Vitest, Pytest, Newman) |

---

## 🛡️ MVP Quality Gates

| Gate | Criterion |
|------|-----------|
| **Data Security** | Zero cross-team data leaks (verified by automated RBAC integration tests) |
| **Pipeline Latency** | Webhook-to-dashboard contribution update < 10 seconds |
| **Query Performance** | Similarity query < 500ms for 60-team course dataset |
| **Demo Readiness** | End-to-end flow verified for live academic dean and investor pitch |

---

## 👥 Team

Pramana is built and maintained by:

| Name | Role | Focus |
|------|------|-------|
| K Ganesh Giridhar | Lead & Planning | Architecture, product vision, roadmap |
| G R Balji | Team Member | Development & delivery |
| J Manesh | Team Member | Development & delivery |

---

## 🤝 Stakeholder Value

| Stakeholder | Value Proposition |
|-------------|-------------------|
| **Faculty** | Cuts review prep time by 70%, eliminates free-rider disputes with auditable contribution timelines, auto-generates per-student viva questions, exports 1-click accreditation reports |
| **Students** | Fair credit for real builders, structured milestone tracking, zero-friction GitHub workflow, verified Proof-of-Work portfolio card for LinkedIn and resumes |
| **Institutions & Deans** | Standardized project governance across departments, instant NAAC/NBA/ABET accreditation compliance documentation (PO/CO mapping and project proofs) |
| **Recruiters & Companies** | Pre-vetted, faculty-endorsed student projects filtered by verified code ownership (>40% contribution), tech stack, and architectural complexity |

---

## 🤝 Contributing

We welcome contributions from the internal team and community:

- Open an issue for bugs or feature requests
- Create a feature branch (`git checkout -b feature/your-feature`)
- Commit changes (`git commit -m "feat: ..."`) and open a Pull Request

---

## 📄 License

This project is licensed under the MIT License.

---

## 📞 Support & Contact

- **Issues:** [GitHub Issues](https://github.com/Ganesh2006646/ProjectX/issues)
- **Discussions:** [GitHub Discussions](https://github.com/Ganesh2006646/ProjectX/discussions)
- **Lead:** K Ganesh Giridhar

---

---

## Local Development & Implementation Reference

### Repository structure

```text
ProjectX/
├── apps/
│   ├── web/         # Next.js 15 frontend & /backend proxy
│   ├── api/         # Express API, BullMQ workers & Prisma migrations
│   └── analyzer/    # FastAPI AST, Winnowing, embeddings & Gemini service
├── docs/            # Project blueprint & architecture source PDF
├── tests/
│   ├── e2e/         # Playwright end-to-end tests
│   └── postman/     # Postman/Newman API smoke collection
├── .github/         # CI & Neon migration workflows
├── docker-compose.yml
├── render.yaml
└── prisma.config.ts
```

ProjectX monorepo: Next.js web app, Express/TypeScript API, FastAPI services, PostgreSQL with pgvector, Prisma, GitHub OAuth, JWT sessions, RBAC, courses, join codes, teams, webhook processing, object-storage helpers, Kanban data models, and contribution/similarity analysis.

### Requirements

- Node.js 22+
- Python 3.12+ (for the Python service)
- Docker Compose (optional, for the full containerized stack)
- A GitHub OAuth app configured with callback URL `http://localhost:4000/auth/github/callback`

### Local development

1. For a new checkout, copy `.env.example` to `.env`. Set a unique URL-safe `POSTGRES_PASSWORD` and use it in `DATABASE_URL`. Local Prisma commands use that URL when `DIRECT_URL` is empty. Set the GitHub credentials and secrets and use the same random `ANALYZER_API_KEY` for the API and analyzer. Set R2 credentials to enable file uploads.
2. Start PostgreSQL 17 with pgvector and Redis, or run `docker compose up -d postgres redis`. Compose binds their development ports to localhost only and requires a strong, URL-safe `POSTGRES_PASSWORD`.
3. Run `npm install`.
4. Run `npm run db:generate --workspace @projectx/api` and `npx prisma migrate deploy --schema apps/api/prisma/schema.prisma`.
5. Start the API and web app with `npm run dev`. To run the analyzer outside Compose, export `DATABASE_URL` without the Prisma `schema` parameter and export `ANALYZER_API_KEY` in its process environment. From `apps/analyzer`, install `requirements.txt` and run `uvicorn analyzer.main:app --reload --port 8000`.

Migrations are checked in under `apps/api/prisma/migrations`. Apply migrations before starting the API.

### Docker Compose

After configuring `.env`, run the following commands. The web, API, PostgreSQL, and Redis development ports bind to localhost. Compose reaches the analyzer on its internal network.

```sh
docker compose up -d --wait postgres redis
docker compose build
docker compose run --rm --no-deps api npx prisma migrate deploy --schema apps/api/prisma/schema.prisma
docker compose up -d
```

Changing `POSTGRES_PASSWORD` does not rotate credentials inside an already initialized PostgreSQL volume. If you have an existing volume created with the former development password, back up the database and coordinate a role-password rotation before changing the Compose value. Do not delete the volume to resolve an authentication error.

### Deploy to Render Free

1. Create a Neon database in a region near the Render services. Set the API `DATABASE_URL` to the pooled URL and `DIRECT_URL` to the direct URL, both with `sslmode=require`. Give the analyzer a standard Neon PostgreSQL URI with TLS and no Prisma-only query parameters. The migrations enable `vector`.
2. Apply the release's migrations before deploying. Run `npx prisma migrate deploy --schema apps/api/prisma/schema.prisma` with those Neon variables, or configure `DATABASE_URL` and `DIRECT_URL` as secrets in the `render-free` GitHub environment and dispatch **Migrate Neon before Render release** on `main`. Render Free does not offer `preDeployCommand`. After the migration succeeds, deploy that same commit for the three services. Automatic deploys are disabled in the Blueprint.
3. Apply `render.yaml` as a Render Blueprint. All three applications are free web services, and the API uses free Key Value over Render's private network. The API reaches the analyzer at its public HTTPS `ANALYZER_URL`. The Blueprint generates one shared `ANALYZER_API_KEY`, and the analyzer requires it on every endpoint except `GET /health`.
4. Set the web service's `API_PROXY_TARGET` and `NEXT_PUBLIC_WEBHOOK_URL` to the public API origin. Set the API `WEB_ORIGIN` to the exact public web origin without a trailing slash. Register `<web-origin>/backend/auth/github/callback` with GitHub and use that callback in `GITHUB_CALLBACK_URL`. The web build uses `/backend` for same-origin browser requests. For direct cross-origin setups, set `NEXT_PUBLIC_API_URL` and `GITHUB_CALLBACK_URL` to the API origin and callback. The API uses `SameSite=None; Secure` by default for separate HTTPS origins.
5. Configure the GitHub webhook at `<api-origin>/webhooks/github` using the API's `GITHUB_WEBHOOK_SECRET`. Select `application/json`, Pushes, Pull requests, and Issues. For R2, use a private bucket and allow `PUT` with `Content-Type` and `If-None-Match` from the web origin. Gemini credentials are optional for AI-assisted audit and viva generation.

The free analyzer image uses deterministic token and token-pair hashing to produce normalized 384-dimensional README vectors. Local transformer embeddings are optional. Install `requirements-local-embeddings.txt` and export `ENABLE_LOCAL_EMBEDDINGS=true` on a machine with enough memory. The embedding cache includes the implementation version, and similarity runs refresh the vectors before comparing them.

Free Key Value is ephemeral. A restart can discard queued jobs and polling history. Affected jobs can be submitted again after the run limiter resets. PostgreSQL stores completed results, release migrations, revoked sessions, and pending object deletions. Review the compute limits and spin-down behavior when choosing a plan. [Render Free limits](https://render.com/docs/free)

The integrity migration requires each existing team member to be an enrolled student in the team's course. Resolve invalid records before migrating an existing database. Existing public projects become private until the earliest active team member and course faculty approve the current draft. Rubric criteria lock when the first grade is saved. Logout revokes all sessions issued at the user's current session version.

### Automated checks

Run `npm test` for API tests. To include PostgreSQL and Redis integration tests, set `PROJECTX_INTEGRATION_DATABASE_URL` and `PROJECTX_INTEGRATION_REDIS_URL` to disposable loopback services, migrate the database first, and set `REDIS_TEST_URL` to the test Redis URL for the standalone rate-limiter suite. The integration fixtures use a test database owner that can clean up temporary append-only webhook records.

For browser smoke tests, build with `NEXT_PUBLIC_API_URL=/backend` and `API_PROXY_TARGET=http://localhost:14000`, run `npx playwright install chromium`, and run `npm run test:e2e` with the same test-service URLs. Playwright starts the production builds on ports 13000 and 14000. The Postman suite remains available via `npm run test:postman`.

### Foundation behavior

- GitHub OAuth uses a short-lived, HTTP-only state cookie and verifies a primary, verified GitHub email. JWT sessions are stored in HTTP-only cookies.
- New accounts receive the `STUDENT` role. Promote faculty/admin accounts out of band by updating `User.role` in PostgreSQL; public signup never accepts a role.
- The authenticated home dashboard uses `GET /courses` for role-scoped course, team, task-count, and recent GitHub contribution data. Students only receive their own team summaries and activity; course join codes are returned only to an admin or course owner. Board tasks do not currently have a completion status, so the dashboard reports total board items rather than a pending-task count.
- `/login` starts the existing GitHub OAuth flow. The root route displays the public landing page when signed out and the authenticated dashboard when a session is present.
- Public showcase pages use only opt-in project summaries, tags, demo URLs, and aggregate counts (`GET /public/showcase`). The public API does not expose repository URLs, technology stacks, or member names.
- `POST /courses` creates a course for faculty/admin; `POST /courses/join` accepts a join code for an authenticated account.
- `POST /courses/:courseId/teams/form` lets the course owner or an admin form balanced randomized teams from enrolled students only. It preserves any existing teams and returns `409` if the course already has teams. `teamSize` defaults to 4, must be 1–20, and a final smaller team is allowed.
- `POST /courses/:courseId/global/similarity/run` is limited to admin/faculty/instructor users with course access and one run per authenticated user/course every 15 minutes across API instances. Counters use the shared `REDIS_URL`; Redis errors or a two-second command timeout return `503` rather than bypassing the limit. Real Redis integration tests require `REDIS_TEST_URL` pointing to a loopback test Redis; they are skipped when it is unset.
- `POST /webhooks/github` verifies GitHub's raw-body HMAC signature, queues `push`, `pull_request`, and `issues` events in the `github-events` BullMQ queue, and acknowledges accepted deliveries with `200 OK`. The worker writes deduplicated contribution events and syncs `README.md` after pushes that change it.
- Team readme and contribution reads require authentication and team membership, course faculty access, or admin access. Contributions are limited to the latest 100 events.
- `/courses/:courseId/global/*` allows course members, course faculty, and admins. `/teams/:teamId/*` is restricted to that team's members, course faculty, and admins; students enrolled in the course but assigned to another team receive `403`.
- The private team Kanban API provides `GET /teams/:teamId/board`, `POST /teams/:teamId/tasks`, `PATCH /teams/:teamId/tasks/reorder`, `PATCH /teams/:teamId/tasks/:taskId/move`, and `DELETE /teams/:teamId/tasks/:taskId`.
- The course workspace UI separates `/courses/:courseId/global` from `/courses/:courseId/teams/:teamId`, with Overview, Kanban Board, and read-only Activity Log tabs in the private workspace. Faculty-only Evaluation Console and Similarity UI controls are hidden from students and protected by API RBAC.
- Team-scoped R2 presigning uses `POST /teams/:teamId/files/presign-upload` and `GET /teams/:teamId/files/presign-download?key=...`. Object keys are generated under `teams/<teamId>/`; download keys outside that prefix are rejected.
- `createAttachmentUploadUrl` and `createAttachmentDownloadUrl` in `apps/api/src/storage.ts` create short-lived Cloudflare R2 presigned URLs when all four `R2_*` values are configured.
- The analyzer FastAPI service filters generated/binary/low-signal changes, parses supported source languages with tree-sitter, stores AST scores and anomaly flags on the original immutable contribution event, creates 384-dimensional README embeddings, compares repository source fingerprints with winnowing, and runs Vaporware Audit / Viva Question generation (`gemini-3.8-flash` or deterministic `mock-fallback`).
- `GET /teams/:teamId/heatmap` and `GET /teams/:teamId/anomalies` are private-team scoped. `GET /courses/:courseId/global/similarity` and `POST /courses/:courseId/global/similarity/run` are restricted to faculty/instructors/admins.

### API endpoints

- `GET /health`, `GET /health/ready`
- `GET /auth/github`, `GET /auth/github/callback`, `GET /auth/me`, `POST /auth/logout`
- `GET /courses` (authenticated, role-scoped dashboard data)
- `POST /courses`, `POST /courses/join`, `GET /courses/:courseId/members`, `POST /courses/:courseId/teams`, `POST /courses/:courseId/teams/form`
- `GET /courses/:courseId/global/teams`
- `PATCH /courses/:courseId/join-code` rotates and configures a course join code.
- `GET /courses/:courseId/global/similarity` lists reports. `POST /courses/:courseId/global/similarity/run` returns `202` with a job ID. `GET /courses/:courseId/global/similarity/runs/:jobId` returns course-scoped job status.
- `/courses/:courseId/projects` lists and creates projects. Project-scoped assignment creation and assignment-scoped versioned submissions, reviews, and file downloads share the course access checks.
- `GET /courses/:courseId/faculty/overview`, `PUT /courses/:courseId/rubric`, `GET /courses/:courseId/export/csv`
- `POST /webhooks/github` (GitHub HMAC signature required; push, pull_request, issues)
- `GET /teams/:teamId`, `PATCH /teams/:teamId/repository`, `GET/PATCH /teams/:teamId/showcase`
- `GET /teams/:teamId/readme`, `GET /teams/:teamId/contributions`
- `GET /teams/:teamId/heatmap`, `GET /teams/:teamId/anomalies`
- `GET /teams/:teamId/board`, `POST /teams/:teamId/columns`, `PATCH /teams/:teamId/columns/:columnId/move`
- `POST /teams/:teamId/tasks`, `PATCH /teams/:teamId/tasks/reorder`, `PATCH /teams/:teamId/tasks/:taskId/move`, `DELETE /teams/:teamId/tasks/:taskId`
- `GET/PUT /teams/:teamId/evaluations`, `POST /teams/:teamId/vaporware-audit`, `POST /teams/:teamId/viva/:studentId`, `GET /teams/:teamId/export/pdf`
- `POST /teams/:teamId/files/presign-upload`, `GET /teams/:teamId/files/presign-download`
- `GET /public/showcase`, `GET /public/showcase/:teamId`

---

<div align="center">

**Built with ❤️ for academia that values verifiable proof-of-work.**

[Pramana v2.0](https://github.com/Ganesh2006646/ProjectX) · [Report Bug](https://github.com/Ganesh2006646/ProjectX/issues) · [Request Feature](https://github.com/Ganesh2006646/ProjectX/issues)

</div>
