"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { apiFetch, apiUrl, redirectToSignIn } from "../lib/api";
import {
  canShowEvaluationLink,
  type CourseAccessState,
  normalizeCourseRoleAccess,
} from "../lib/course-access";

type Criterion = {
  id: string;
  title: string;
  description: string;
  maxPoints: number;
  weight: number;
  order: number;
};

type Team = {
  id: string;
  name: string;
  repoUrl: string | null;
  members: Array<{ id: string; name: string }>;
  memberCount: number;
  contributionCount: number;
  astScore: number;
  anomalyCount: number;
  similarityFlagCount: number;
  vaporwareRealityScore: number | null;
  rubricTotal: number | null;
};

type Overview = { courseId: string; teams: Team[]; criteria: Criterion[]; rubricLocked: boolean };
type Claim = { claim: string; evidence: string };
type Audit = {
  id?: string;
  realityScore: number;
  verifiedClaims: Claim[];
  unverifiedClaims: Claim[];
  summary: string;
  modelUsed: string;
};
type VivaQuestion = {
  question: string;
  expectedAnswer: string;
  difficulty: string;
  fileRef: string | null;
  reasoning: string;
};
type VivaSet = { questions: VivaQuestion[]; modelUsed: string };
type Tab = "audit" | "viva" | "rubric";
type SavedEvaluation = {
  id: string;
  courseId: string;
  teamId: string;
  studentId: string | null;
  evaluatorId: string;
  evaluator?: { id: string; name: string } | null;
  student?: { id: string; name: string } | null;
  scores: Record<string, number>;
  totalScore: number;
  feedback: string | null;
  updatedAt: string;
};

function normalizeScores(value: unknown): Record<string, number> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  const normalized: Record<string, number> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "number" && Number.isFinite(entry)) {
      normalized[key] = entry;
    }
  }
  return normalized;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "Request failed";
}

function weightedTotal(
  criteria: Criterion[],
  scores: Record<string, number>,
): number {
  const weights = criteria.reduce(
    (sum, criterion) => sum + criterion.weight,
    0,
  );
  if (!weights) return 0;
  return (
    (criteria.reduce(
      (sum, criterion) =>
        sum +
        ((scores[criterion.id] ?? 0) / criterion.maxPoints) * criterion.weight,
      0,
    ) /
      weights) *
    100
  );
}

async function downloadAuthenticatedFile(
  path: string,
  fallbackName: string,
): Promise<void> {
  const response = await fetch(
    `${apiUrl}${path}`,
    { credentials: "include", cache: "no-store" },
  );
  if (!response.ok) {
    if (response.status === 401) redirectToSignIn();
    let message = `Download failed (${response.status})`;
    try {
      const body = (await response.json()) as { error?: string };
      if (body.error) message = body.error;
    } catch {
      message = `Download failed (${response.status})`;
    }
    throw new Error(message);
  }
  const blob = await response.blob();
  const disposition = response.headers.get("Content-Disposition") ?? "";
  const filename = /filename="([^"]+)"/i.exec(disposition)?.[1] ?? fallbackName;
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(objectUrl);
}

export function EvaluationConsole({ courseId }: { courseId: string }) {
  const [accessState, setAccessState] = useState<CourseAccessState>({
    status: "loading",
  });
  const [overview, setOverview] = useState<Overview | null>(null);
  const [selectedTeamId, setSelectedTeamId] = useState("");
  const [tab, setTab] = useState<Tab>("audit");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [exporting, setExporting] = useState(false);
  const [evaluationsByTeam, setEvaluationsByTeam] = useState<
    Record<string, SavedEvaluation[]>
  >({});
  const [evaluationsLoadingByTeam, setEvaluationsLoadingByTeam] = useState<
    Record<string, boolean>
  >({});
  const [evaluationsErrorByTeam, setEvaluationsErrorByTeam] = useState<
    Record<string, string>
  >({});

  useEffect(() => {
    let active = true;
    setAccessState({ status: "loading" });
    setOverview(null);
    setSelectedTeamId("");
    setError("");
    setStatus("");
    setEvaluationsByTeam({});

    apiFetch<unknown>(`/courses/${encodeURIComponent(courseId)}/members`)
      .then((result) => {
        if (!active) return;
        setAccessState({
          status: "ready",
          access: normalizeCourseRoleAccess(result),
        });
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setAccessState({
          status: "error",
          error: errorText(cause),
        });
      });

    return () => {
      active = false;
    };
  }, [courseId]);

  const canEvaluateCourse = canShowEvaluationLink(accessState);

  const loadOverview = useCallback(async () => {
    if (!canEvaluateCourse) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const result = await apiFetch<Overview>(
        `/courses/${encodeURIComponent(courseId)}/faculty/overview`,
      );
      setOverview(result);
      setSelectedTeamId((current) =>
        result.teams.some((team) => team.id === current)
          ? current
          : (result.teams[0]?.id ?? ""),
      );
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setLoading(false);
    }
  }, [canEvaluateCourse, courseId]);

  const loadTeamEvaluations = useCallback(
    async (teamId: string) => {
      if (!teamId || !canEvaluateCourse) return;
      setEvaluationsLoadingByTeam((current) => ({
        ...current,
        [teamId]: true,
      }));
      setEvaluationsErrorByTeam((current) => ({ ...current, [teamId]: "" }));
      try {
        const result = await apiFetch<{ evaluations: SavedEvaluation[] }>(
          `/teams/${encodeURIComponent(teamId)}/evaluations?courseId=${encodeURIComponent(courseId)}`,
        );
        setEvaluationsByTeam((current) => ({
          ...current,
          [teamId]: result.evaluations,
        }));
      } catch (cause) {
        setEvaluationsErrorByTeam((current) => ({
          ...current,
          [teamId]: errorText(cause),
        }));
      } finally {
        setEvaluationsLoadingByTeam((current) => ({
          ...current,
          [teamId]: false,
        }));
      }
    },
    [canEvaluateCourse, courseId],
  );

  useEffect(() => {
    if (canEvaluateCourse) {
      void loadOverview();
    }
  }, [canEvaluateCourse, loadOverview]);
  useEffect(() => {
    if (canEvaluateCourse && selectedTeamId) {
      void loadTeamEvaluations(selectedTeamId);
    }
  }, [canEvaluateCourse, selectedTeamId, loadTeamEvaluations]);

  const selectedTeam = useMemo(
    () => overview?.teams.find((team) => team.id === selectedTeamId) ?? null,
    [overview, selectedTeamId],
  );

  async function exportFile(path: string, filename: string) {
    setExporting(true);
    setError("");
    try {
      await downloadAuthenticatedFile(path, filename);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setExporting(false);
    }
  }

  if (accessState.status === "loading") {
    return (
      <section className="evaluationPage">
        <p className="mutedText">Checking evaluation permissions…</p>
      </section>
    );
  }

  if (accessState.status === "error") {
    return (
      <section className="evaluationPage">
        <header className="evaluationHeader">
          <div>
            <div className="pageEyebrow">Course {courseId}</div>
            <h1>Evaluation console</h1>
          </div>
          <Link
            className="secondaryButton"
            href={`/courses/${encodeURIComponent(courseId)}/global`}
          >
            Back to course workspace
          </Link>
        </header>
        <p className="errorMessage" role="alert">
          {accessState.error}
        </p>
      </section>
    );
  }

  if (!canEvaluateCourse) {
    return (
      <section className="evaluationPage">
        <header className="evaluationHeader">
          <div>
            <div className="pageEyebrow">Course {courseId}</div>
            <h1>Evaluation console</h1>
          </div>
          <Link
            className="secondaryButton"
            href={`/courses/${encodeURIComponent(courseId)}/global`}
          >
            Back to course workspace
          </Link>
        </header>
        <p className="emptyState" role="alert">
          Access restricted: only course instructors, faculty, or administrators
          can open the evaluation console.
        </p>
      </section>
    );
  }

  return (
    <section className="evaluationPage">
      <header className="evaluationHeader">
        <div>
          <div className="pageEyebrow">Faculty tools · Course {courseId}</div>
          <h1>Evaluation console</h1>
          <p>
            Review evidence, generate viva questions, and grade with the course
            rubric.
          </p>
        </div>
        <button
          type="button"
          className="secondaryButton"
          disabled={exporting}
          onClick={() =>
            void exportFile(
              `/courses/${encodeURIComponent(courseId)}/export/csv`,
              `course-${courseId}-gradebook.csv`,
            )
          }
        >
          {exporting ? "Preparing export…" : "Export Course CSV"}
        </button>
      </header>

      {error && (
        <p className="errorMessage" role="alert">
          {error}
        </p>
      )}
      {status && (
        <p className="consoleStatus" role="status">
          {status}
        </p>
      )}
      {loading && !overview && (
        <p className="mutedText">Loading course evaluation data…</p>
      )}
      {overview && (
        <>
          <section className="evaluationDashboard">
            <div className="panelHeading">
              <div>
                <div className="cardLabel">Course dashboard</div>
                <h2>
                  {overview.teams.length} teams · {overview.criteria.length}{" "}
                  rubric criteria
                </h2>
              </div>
              <button
                type="button"
                className="secondaryButton"
                onClick={() => void loadOverview()}
              >
                Refresh
              </button>
            </div>
            {!overview.teams.length && (
              <p className="emptyState">
                No teams are available for evaluation yet.
              </p>
            )}
            <div className="evaluationTeamGrid">
              {overview.teams.map((team) => (
                <article className="evaluationTeamCard" key={team.id}>
                  <div className="evaluationTeamTitle">
                    <div>
                      <h3>{team.name}</h3>
                      <span>{team.memberCount} members</span>
                    </div>
                  </div>
                  <div className="teamStatsRow">
                    <span>AST health: {team.astScore.toFixed(1)}</span>
                    <span>{team.anomalyCount} anomaly alerts</span>
                    <span>{team.similarityFlagCount} similarity flags</span>
                    <span>
                      {team.vaporwareRealityScore === null
                        ? "Audit pending"
                        : `Reality ${team.vaporwareRealityScore}%`}
                    </span>
                    <span>
                      {team.rubricTotal === null
                        ? "Not graded"
                        : `Grade ${team.rubricTotal.toFixed(1)}%`}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="secondaryButton"
                    onClick={() => {
                      setSelectedTeamId(team.id);
                      setTab("audit");
                    }}
                  >
                    Evaluate team
                  </button>
                </article>
              ))}
            </div>
          </section>

          <nav
            className="workspaceTabs"
            role="tablist"
            aria-label="Evaluation console sections"
          >
            {(
              [
                ["audit", "AI Vaporware Audit"],
                ["viva", "Per-Student Viva"],
                ["rubric", "Interactive Rubric"],
              ] as Array<[Tab, string]>
            ).map(([id, label]) => (
              <button
                type="button"
                role="tab"
                aria-selected={tab === id}
                className={
                  tab === id ? "workspaceTab isActive" : "workspaceTab"
                }
                key={id}
                onClick={() => setTab(id)}
              >
                {label}
              </button>
            ))}
          </nav>

          {tab === "audit" && (
            <AuditPanel
              teams={overview.teams}
              selectedTeamId={selectedTeamId}
              onSelectTeam={setSelectedTeamId}
              auditUpdated={() => void loadOverview()}
            />
          )}
          {tab === "viva" && (
            <VivaPanel
              teams={overview.teams}
              selectedTeamId={selectedTeamId}
              onSelectTeam={setSelectedTeamId}
            />
          )}
          {tab === "rubric" && (
            <RubricPanel
              courseId={courseId}
              teams={overview.teams}
              selectedTeamId={selectedTeamId}
              onSelectTeam={setSelectedTeamId}
              team={selectedTeam}
              criteria={overview.criteria}
              rubricLocked={overview.rubricLocked}
              savedEvaluations={
                selectedTeamId
                  ? (evaluationsByTeam[selectedTeamId] ?? null)
                  : null
              }
              evaluationsLoading={
                selectedTeamId
                  ? Boolean(evaluationsLoadingByTeam[selectedTeamId])
                  : false
              }
              evaluationsError={
                selectedTeamId
                  ? (evaluationsErrorByTeam[selectedTeamId] ?? "")
                  : ""
              }
              onRefreshEvaluations={() =>
                selectedTeamId
                  ? loadTeamEvaluations(selectedTeamId)
                  : Promise.resolve()
              }
              onCriteriaChange={(criteria) =>
                setOverview((current) =>
                  current ? { ...current, criteria } : current,
                )
              }
              onSaved={(saved) => {
                setEvaluationsByTeam((current) => {
                  const existing = current[saved.teamId] ?? [];
                  const filtered = existing.filter(
                    (item) =>
                      (item.studentId ?? "") !== (saved.studentId ?? ""),
                  );
                  return { ...current, [saved.teamId]: [saved, ...filtered] };
                });
                setStatus("Rubric evaluation saved.");
                void loadOverview();
                void loadTeamEvaluations(saved.teamId);
              }}
              onExportPdf={() =>
                selectedTeam &&
                void exportFile(
                  `/teams/${encodeURIComponent(selectedTeam.id)}/export/pdf`,
                  `team-${selectedTeam.id}-evaluation.pdf`,
                )
              }
            />
          )}
        </>
      )}
    </section>
  );
}

function TeamSelect({
  teams,
  value,
  onChange,
}: {
  teams: Team[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="fieldLabel">
      Team
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={!teams.length}
      >
        {teams.map((team) => (
          <option value={team.id} key={team.id}>
            {team.name}
          </option>
        ))}
      </select>
    </label>
  );
}

function AuditPanel({
  teams,
  selectedTeamId,
  onSelectTeam,
  auditUpdated,
}: {
  teams: Team[];
  selectedTeamId: string;
  onSelectTeam: (value: string) => void;
  auditUpdated: () => void;
}) {
  const [audit, setAudit] = useState<Audit | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const loadAudit = useCallback(async () => {
    if (!selectedTeamId) {
      setAudit(null);
      return;
    }
    try {
      setAudit(
        await apiFetch<Audit>(
          `/teams/${encodeURIComponent(selectedTeamId)}/vaporware-audit`,
        ),
      );
      setError("");
    } catch (cause) {
      setAudit(null);
      if (!(
        cause instanceof Error &&
        cause.message.toLowerCase().includes("no vaporware audit")
      )) {
        setError(errorText(cause));
      }
    }
  }, [selectedTeamId]);

  useEffect(() => {
    void loadAudit();
  }, [loadAudit]);

  async function runAudit() {
    if (!selectedTeamId) return;
    setBusy(true);
    setError("");
    try {
      setAudit(
        await apiFetch<Audit>(
          `/teams/${encodeURIComponent(selectedTeamId)}/vaporware-audit`,
          {
            method: "POST",
            body: JSON.stringify({}),
          },
        ),
      );
      auditUpdated();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="evaluationPanel">
      <div className="panelHeading">
        <div>
          <div className="cardLabel">README claim verification</div>
          <h2>AI Vaporware Audit</h2>
        </div>
        <button
          type="button"
          className="primaryButton"
          disabled={busy || !selectedTeamId}
          onClick={() => void runAudit()}
        >
          {busy ? "Auditing…" : "Run / refresh audit"}
        </button>
      </div>
      <TeamSelect
        teams={teams}
        value={selectedTeamId}
        onChange={onSelectTeam}
      />
      {error && (
        <p className="errorMessage" role="alert">
          {error}
        </p>
      )}
      {audit && (
        <>
          <div
            className="realityGauge"
            role="img"
            aria-label={`Reality score ${audit.realityScore} out of 100`}
          >
            <strong>{audit.realityScore}</strong>
            <span>/ 100 reality score</span>
          </div>
          <p>{audit.summary}</p>
          <p className="mutedText">Model: {audit.modelUsed}</p>
          <div className="claimColumns">
            <ClaimList
              title="Verified claims"
              claims={audit.verifiedClaims}
              tone="verified"
            />
            <ClaimList
              title="Unverified claims"
              claims={audit.unverifiedClaims}
              tone="unverified"
            />
          </div>
        </>
      )}
      {!audit && !error && (
        <p className="emptyState">
          Run an audit to compare README claims with analyzed repository
          evidence.
        </p>
      )}
    </section>
  );
}

function ClaimList({
  title,
  claims,
  tone,
}: {
  title: string;
  claims: Claim[];
  tone: "verified" | "unverified";
}) {
  return (
    <section className={`claimList ${tone}`}>
      <h3>{title}</h3>
      {!claims.length && (
        <p className="mutedText">No claims in this category.</p>
      )}
      <ul>
        {claims.map((item, index) => (
          <li key={`${item.claim}-${index}`}>
            <strong>{item.claim}</strong>
            <p>{item.evidence}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function VivaPanel({
  teams,
  selectedTeamId,
  onSelectTeam,
}: {
  teams: Team[];
  selectedTeamId: string;
  onSelectTeam: (value: string) => void;
}) {
  const team = teams.find((item) => item.id === selectedTeamId);
  const [studentId, setStudentId] = useState("");
  const [viva, setViva] = useState<VivaSet | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showAnswers, setShowAnswers] = useState(false);

  useEffect(() => {
    setStudentId(team?.members[0]?.id ?? "");
    setViva(null);
    setShowAnswers(false);
  }, [selectedTeamId, team]);

  useEffect(() => {
    if (!selectedTeamId || !studentId) return;
    let active = true;
    apiFetch<{ vivaQuestionSets: VivaSet[] }>(
      `/teams/${encodeURIComponent(selectedTeamId)}/viva?studentId=${encodeURIComponent(studentId)}`,
    )
      .then((result) => {
        if (active) setViva(result.vivaQuestionSets[0] ?? null);
      })
      .catch((cause: unknown) => {
        if (active) setError(errorText(cause));
      });
    return () => {
      active = false;
    };
  }, [selectedTeamId, studentId]);

  async function generateQuestions() {
    if (!studentId || !selectedTeamId) return;
    setBusy(true);
    setError("");
    try {
      setViva(
        await apiFetch<VivaSet>(
          `/teams/${encodeURIComponent(selectedTeamId)}/viva/${encodeURIComponent(studentId)}`,
          { method: "POST", body: JSON.stringify({}) },
        ),
      );
      setShowAnswers(false);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="evaluationPanel">
      <div className="panelHeading">
        <div>
          <div className="cardLabel">Individual assessment</div>
          <h2>Per-Student Viva</h2>
        </div>
      </div>
      <TeamSelect
        teams={teams}
        value={selectedTeamId}
        onChange={onSelectTeam}
      />
      <label className="fieldLabel">
        Student
        <select
          value={studentId}
          onChange={(event) => setStudentId(event.target.value)}
          disabled={!team?.members.length}
        >
          {team?.members.map((member) => (
            <option value={member.id} key={member.id}>
              {member.name}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className="primaryButton"
        disabled={busy || !studentId}
        onClick={() => void generateQuestions()}
      >
        {busy ? "Generating…" : "Generate Viva Questions"}
      </button>
      {error && (
        <p className="errorMessage" role="alert">
          {error}
        </p>
      )}
      {viva && (
        <section className="vivaQuestions">
          <p className="mutedText">Generated by {viva.modelUsed}</p>
          <button
            type="button"
            className="secondaryButton"
            onClick={() => setShowAnswers((value) => !value)}
          >
            {showAnswers
              ? "Hide Faculty Answer Key"
              : "Show Faculty Answer Key"}
          </button>
          <ol>
            {viva.questions.map((question, index) => (
              <li key={`${question.fileRef}-${index}`}>
                <strong>{question.question}</strong>
                <span className="difficultyBadge">{question.difficulty}</span>
                <p>
                  File: <code>{question.fileRef || "Repository-wide"}</code>
                </p>
                <p className="mutedText">{question.reasoning}</p>
                {showAnswers && (
                  <details open>
                    <summary>Expected answer</summary>
                    <p>{question.expectedAnswer}</p>
                  </details>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}
    </section>
  );
}

function RubricPanel({
  courseId,
  teams,
  selectedTeamId,
  onSelectTeam,
  team,
  criteria,
  rubricLocked,
  savedEvaluations,
  evaluationsLoading,
  evaluationsError,
  onRefreshEvaluations,
  onCriteriaChange,
  onSaved,
  onExportPdf,
}: {
  courseId: string;
  teams: Team[];
  selectedTeamId: string;
  onSelectTeam: (value: string) => void;
  team: Team | null;
  criteria: Criterion[];
  rubricLocked: boolean;
  savedEvaluations: SavedEvaluation[] | null;
  evaluationsLoading: boolean;
  evaluationsError: string;
  onRefreshEvaluations: () => Promise<void>;
  onCriteriaChange: (criteria: Criterion[]) => void;
  onSaved: (saved: SavedEvaluation) => void;
  onExportPdf: () => void;
}) {
  const [studentId, setStudentId] = useState("");
  const [scores, setScores] = useState<Record<string, number>>({});
  const [feedback, setFeedback] = useState("");
  const [criteriaDraft, setCriteriaDraft] = useState<Criterion[]>(criteria);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  const criteriaEdited = criteriaDraft !== criteria;
  const total = weightedTotal(criteria, scores);

  useEffect(() => {
    setCriteriaDraft(criteria);
  }, [criteria]);

  useEffect(() => {
    setStudentId("");
    setError("");
    setDirty(false);
    setScores({});
    setFeedback("");
  }, [team?.id]);

  const activeEvaluation = useMemo(() => {
    if (!savedEvaluations) return null;
    return (
      savedEvaluations.find((item) => (item.studentId ?? "") === studentId) ??
      null
    );
  }, [savedEvaluations, studentId]);

  useEffect(() => {
    if (!team || savedEvaluations === null || dirty) {
      return;
    }
    setScores(activeEvaluation ? normalizeScores(activeEvaluation.scores) : {});
    setFeedback(activeEvaluation?.feedback ?? "");
  }, [team, savedEvaluations, activeEvaluation, dirty]);

  function handleStudentChange(nextStudentId: string) {
    setStudentId(nextStudentId);
    setError("");
    setDirty(false);
    if (savedEvaluations === null) {
      return;
    }
    const match = savedEvaluations.find(
      (item) => (item.studentId ?? "") === nextStudentId,
    );
    setScores(match ? normalizeScores(match.scores) : {});
    setFeedback(match?.feedback ?? "");
  }

  async function saveGrades(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!team || savedEvaluations === null) return;
    setBusy(true);
    setError("");
    try {
      const saved = await apiFetch<SavedEvaluation>(
        `/teams/${encodeURIComponent(team.id)}/evaluations`,
        {
          method: "PUT",
          body: JSON.stringify({
            scores,
            feedback,
            studentId: studentId || null,
          }),
        },
      );
      setScores(normalizeScores(saved.scores));
      setFeedback(saved.feedback ?? "");
      setDirty(false);
      onSaved(saved);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  async function saveCriteria() {
    setBusy(true);
    setError("");
    try {
      const result = await apiFetch<{ criteria: Criterion[] }>(
        `/courses/${encodeURIComponent(courseId)}/rubric`,
        {
          method: "PUT",
          body: JSON.stringify({
            criteria: criteriaDraft.map(
              ({ id, title, description, maxPoints, weight }) => ({
                ...(id ? { id } : {}),
                title,
                description,
                maxPoints,
                weight,
              }),
            ),
          }),
        },
      );
      onCriteriaChange(result.criteria);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  const selectedStudentName = studentId
    ? (team?.members.find((member) => member.id === studentId)?.name ??
      "this student")
    : null;
  const formDisabled = busy || evaluationsLoading || savedEvaluations === null;

  return (
    <section className="evaluationPanel">
      <div className="panelHeading">
        <div>
          <div className="cardLabel">Weighted scoring</div>
          <h2>Interactive Rubric Grading</h2>
        </div>
        <strong className="scoreChip">{total.toFixed(2)} / 100</strong>
      </div>
      <TeamSelect
        teams={teams}
        value={selectedTeamId}
        onChange={onSelectTeam}
      />
      {!team && (
        <p className="emptyState">
          Select a team from the dashboard before grading.
        </p>
      )}
      {team && (
        <form
          className="evaluationForm"
          onSubmit={(event) => void saveGrades(event)}
        >
          <label className="fieldLabel">
            Student (optional team-level grade)
            <select
              value={studentId}
              disabled={evaluationsLoading || savedEvaluations === null}
              onChange={(event) => handleStudentChange(event.target.value)}
            >
              <option value="">Entire team</option>
              {team.members.map((member) => (
                <option value={member.id} key={member.id}>
                  {member.name}
                </option>
              ))}
            </select>
          </label>
          {evaluationsLoading && (
            <p className="mutedText" role="status">
              Loading saved rubric evaluations…
            </p>
          )}
          {evaluationsError && (
            <div className="errorMessage" role="alert">
              <span>{evaluationsError}</span>{" "}
              <button
                type="button"
                className="secondaryButton"
                disabled={evaluationsLoading}
                onClick={() => void onRefreshEvaluations()}
              >
                Retry
              </button>
            </div>
          )}
          {!evaluationsLoading &&
            !evaluationsError &&
            savedEvaluations !== null &&
            (activeEvaluation ? (
              <p className="consoleStatus" role="status">
                Loaded saved evaluation (
                {activeEvaluation.totalScore.toFixed(2)} / 100)
                {activeEvaluation.evaluator?.name
                  ? ` · Evaluator: ${activeEvaluation.evaluator.name}`
                  : ""}
                {activeEvaluation.updatedAt
                  ? ` · Updated ${new Date(activeEvaluation.updatedAt).toLocaleString()}`
                  : ""}
              </p>
            ) : (
              <p className="emptyState">
                {selectedStudentName
                  ? `No saved evaluation for ${selectedStudentName} yet. Enter scores below to save an individual grade.`
                  : "No saved evaluation for this team yet. Enter scores below to save a team-level grade."}
              </p>
            ))}
          {criteriaDraft.map((criterion, index) => (
            <fieldset className="criterionGrade" key={criterion.id}>
              <legend>
                {criterion.title} · weight {criterion.weight}
              </legend>
              <p>{criterion.description}</p>
              <div className="scoreInputRow">
                <input
                  aria-label={`${criterion.title} score`}
                  type="range"
                  min="0"
                  max={criterion.maxPoints}
                  step="0.1"
                  disabled={formDisabled}
                  value={scores[criterion.id] ?? 0}
                  onChange={(event) => {
                    setDirty(true);
                    setScores((current) => ({
                      ...current,
                      [criterion.id]: Number(event.target.value),
                    }));
                  }}
                />
                <input
                  aria-label={`${criterion.title} points`}
                  type="number"
                  min="0"
                  max={criterion.maxPoints}
                  step="0.1"
                  disabled={formDisabled}
                  value={scores[criterion.id] ?? 0}
                  onChange={(event) => {
                    setDirty(true);
                    setScores((current) => ({
                      ...current,
                      [criterion.id]: Math.min(
                        criterion.maxPoints,
                        Math.max(0, Number(event.target.value) || 0),
                      ),
                    }));
                  }}
                />
                <span>/ {criterion.maxPoints}</span>
              </div>
              <fieldset className="rubricEditFields" disabled={rubricLocked || busy} aria-label="Criterion settings">
                <label>
                  Criterion
                  <input
                    value={criterion.title}
                    onChange={(event) =>
                      setCriteriaDraft((current) =>
                        current.map((item, itemIndex) =>
                          itemIndex === index
                            ? { ...item, title: event.target.value }
                            : item,
                        ),
                      )
                    }
                  />
                </label>
                <label>
                  Description
                  <input
                    value={criterion.description}
                    onChange={(event) =>
                      setCriteriaDraft((current) =>
                        current.map((item, itemIndex) =>
                          itemIndex === index
                            ? { ...item, description: event.target.value }
                            : item,
                        ),
                      )
                    }
                  />
                </label>
                <label>
                  Weight
                  <input
                    type="number"
                    min="0.01"
                    max="100"
                    step="0.01"
                    value={criterion.weight}
                    onChange={(event) =>
                      setCriteriaDraft((current) =>
                        current.map((item, itemIndex) =>
                          itemIndex === index
                            ? { ...item, weight: Number(event.target.value) }
                            : item,
                        ),
                      )
                    }
                  />
                </label>
                <label>
                  Max points
                  <input
                    type="number"
                    min="0.1"
                    max="1000"
                    step="0.1"
                    value={criterion.maxPoints}
                    onChange={(event) =>
                      setCriteriaDraft((current) =>
                        current.map((item, itemIndex) =>
                          itemIndex === index
                            ? { ...item, maxPoints: Number(event.target.value) }
                            : item,
                        ),
                      )
                    }
                  />
                </label>
              </fieldset>
            </fieldset>
          ))}
          {rubricLocked ? <p className="mutedText">Rubric criteria are locked because grading has started.</p> : <button
            type="button"
            className="secondaryButton"
            disabled={busy || !criteriaDraft.length || !criteriaEdited}
            onClick={() => void saveCriteria()}
          >
            Save course rubric
          </button>}
          <label className="fieldLabel">
            Feedback
            <textarea
              rows={4}
              maxLength={10000}
              disabled={formDisabled}
              value={feedback}
              onChange={(event) => {
                setDirty(true);
                setFeedback(event.target.value);
              }}
            />
          </label>
          <div className="formButtonRow">
            <button
              type="submit"
              className="primaryButton"
              disabled={formDisabled || !criteriaDraft.length || criteriaEdited}
            >
              {busy ? "Saving…" : "Save evaluation"}
            </button>
            <button
              type="button"
              className="secondaryButton"
              disabled={busy}
              onClick={onExportPdf}
            >
              Export Team PDF
            </button>
          </div>
        </form>
      )}
      {error && (
        <p className="errorMessage" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
