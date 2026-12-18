"use client";

import { useEffect, useState } from "react";
import { ApiError, apiFetch } from "../lib/api";
import { normalizeCourseRoleAccess } from "../lib/course-access";
import { Table } from "./ui";

type SimilarityReport = {
  id: string;
  readmeScore: number;
  winnowingScore: number;
  matchedFingerprints: number;
  createdAt: string;
  teamA: { id: string; name: string };
  teamB: { id: string; name: string };
};
type RunStatus = { status: "queued" | "active" | "completed" | "failed"; error?: string };

export function SimilarityPanel({
  courseId,
  canView,
}: {
  courseId: string;
  canView?: boolean;
}) {
  const [reports, setReports] = useState<SimilarityReport[]>([]);
  const [authorized, setAuthorized] = useState<boolean | null>(
    typeof canView === "boolean" ? canView : null,
  );
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const [runStatus, setRunStatus] = useState<RunStatus["status"] | null>(null);
  const [error, setError] = useState("");
  const endpoint = `/courses/${encodeURIComponent(courseId)}/global/similarity`;
  const storageKey = `projectx:similarity:${courseId}`;

  useEffect(() => {
    let active = true;
    setReports([]);
    setError("");
    setLoading(true);
    setAuthorized(typeof canView === "boolean" ? canView : null);

    async function loadReports() {
      let allowed = canView;
      if (allowed === undefined) {
        const access = normalizeCourseRoleAccess(
          await apiFetch<unknown>(
            `/courses/${encodeURIComponent(courseId)}/members`,
          ),
        );
        allowed = access.canViewSimilarity;
      }
      if (!active) return;
      setAuthorized(allowed);
      if (!allowed) {
        return;
      }
      const result = await apiFetch<{ reports: SimilarityReport[] }>(
        `/courses/${encodeURIComponent(courseId)}/global/similarity`,
      );
      if (active) {
        setReports(result.reports);
        setError("");
      }
    }

    loadReports()
      .catch((cause: unknown) => {
        if (active) {
          setError(
            cause instanceof Error
              ? cause.message
              : "Unable to load similarity reports",
          );
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [canView, courseId]);

  useEffect(() => {
    setJobId(authorized ? sessionStorage.getItem(storageKey) : null);
    setRunStatus(null);
  }, [authorized, storageKey]);

  useEffect(() => {
    if (!jobId || !authorized) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let transientFailures = 0;
    const until = Date.now() + 15 * 60_000;
    const finish = () => {
      sessionStorage.removeItem(storageKey);
      setJobId(null);
    };
    async function poll() {
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]);
        const run = await apiFetch<RunStatus>(`${endpoint}/runs/${encodeURIComponent(jobId!)}`, { signal });
        setRunStatus(run.status);
        setError("");
        if (run.status === "completed") {
          const result = await apiFetch<{ reports: SimilarityReport[] }>(endpoint, { signal });
          setReports(result.reports);
          finish();
        } else if (run.status === "failed") {
          setError(run.error ?? "Similarity analysis failed");
          finish();
        } else if (Date.now() >= until) {
          setError("This run is taking longer than expected. Reload the page to check its status again.");
          setJobId(null);
        } else {
          transientFailures = 0;
          timer = setTimeout(() => void poll(), 3000);
        }
      } catch (cause) {
        if (controller.signal.aborted) return;
        const denied = cause instanceof ApiError && [401, 403, 404].includes(cause.status);
        if (!denied && transientFailures++ < 4) {
          timer = setTimeout(() => void poll(), 5000);
          return;
        }
        setError(cause instanceof Error ? cause.message : "Unable to check similarity status");
        if (denied) finish();
        else setJobId(null);
      }
    }
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [authorized, endpoint, jobId, storageKey]);

  if (authorized !== true) {
    return null;
  }

  const runSimilarity = async () => {
    setSubmitting(true);
    setError("");
    try {
      const result = await apiFetch<{ jobId: string }>(
        `${endpoint}/run`,
        { method: "POST" },
      );
      sessionStorage.setItem(storageKey, result.jobId);
      setRunStatus("queued");
      setJobId(result.jobId);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Unable to run similarity analysis",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="similarityPanel" aria-labelledby="similarity-heading">
      <div className="similarityHeader">
        <div>
          <div className="cardLabel">Course-wide integrity signals</div>
          <h2 id="similarity-heading">Similarity &amp; Integrity</h2>
        </div>
        <button
          type="button"
          className="primaryButton"
          onClick={runSimilarity}
          disabled={submitting || jobId !== null}
        >
          {submitting ? "Queuing…" : "Run similarity check"}
        </button>
      </div>
      {runStatus && !error && <p role="status" className="consoleStatus">{
        runStatus === "completed" ? "Similarity check complete." : runStatus === "queued" ? "Waiting for analysis…" : "Analyzing repositories…"
      }</p>}
      <p className="similarityDisclaimer">
        Similarity scores are review signals only; shared templates,
        dependencies, and assignment requirements can produce matches. They are
        not a plagiarism finding.
      </p>
      {error && (
        <p className="errorMessage" role="alert">
          {error}
        </p>
      )}
      {loading && <p className="mutedText">Loading similarity reports...</p>}
      {!loading && !error && reports.length === 0 && (
        <p className="emptyState">
          No pairwise reports yet. Run a check after at least two teams have
          synced a README.
        </p>
      )}
      {reports.length > 0 && (
        <div className="similarityTableWrap">
          <Table className="similarityTable">
            <thead>
              <tr>
                <th scope="col">Team pair</th>
                <th scope="col">README cosine</th>
                <th scope="col">Winnowing</th>
                <th scope="col">Matched fingerprints</th>
              </tr>
            </thead>
            <tbody>
              {reports.map((report) => (
                <tr key={report.id}>
                  <th scope="row">
                    {report.teamA.name} / {report.teamB.name}
                  </th>
                  <td>{(report.readmeScore * 100).toFixed(1)}%</td>
                  <td>{report.winnowingScore.toFixed(1)}%</td>
                  <td>{report.matchedFingerprints}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}
      {reports.length > 0 && (
        <p className="refreshHint">
          Latest report: {new Date(reports[0].createdAt).toLocaleString()}
        </p>
      )}
    </section>
  );
}
