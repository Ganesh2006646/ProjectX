"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "../lib/api";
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

export function SimilarityPanel({
  courseId,
  canView
}: {
  courseId: string;
  canView?: boolean;
}) {
  const [reports, setReports] = useState<SimilarityReport[]>([]);
  const [authorized, setAuthorized] = useState<boolean | null>(
    typeof canView === "boolean" ? canView : null
  );
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");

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
          await apiFetch<unknown>(`/courses/${encodeURIComponent(courseId)}/members`)
        );
        allowed = access.canViewSimilarity;
      }
      if (!active) return;
      setAuthorized(allowed);
      if (!allowed) {
        return;
      }
      const result = await apiFetch<{ reports: SimilarityReport[] }>(
        `/courses/${encodeURIComponent(courseId)}/global/similarity`
      );
      if (active) {
        setReports(result.reports);
        setError("");
      }
    }

    loadReports()
      .catch((cause: unknown) => {
        if (active) {
          setError(cause instanceof Error ? cause.message : "Unable to load similarity reports");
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

  if (authorized !== true) {
    return null;
  }

  const runSimilarity = async () => {
    setRunning(true);
    setError("");
    try {
      const result = await apiFetch<{ reports: SimilarityReport[] }>(
        `/courses/${encodeURIComponent(courseId)}/global/similarity/run`,
        { method: "POST" }
      );
      setReports(result.reports);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to run similarity analysis");
    } finally {
      setRunning(false);
    }
  };

  return (
    <section className="similarityPanel" aria-labelledby="similarity-heading">
      <div className="similarityHeader">
        <div>
          <div className="cardLabel">Course-wide integrity signals</div>
          <h2 id="similarity-heading">Similarity &amp; Integrity</h2>
        </div>
        <button type="button" className="primaryButton" onClick={runSimilarity} disabled={running}>
          {running ? "Analyzing repositories..." : "Run similarity check"}
        </button>
      </div>
      <p className="similarityDisclaimer">
        Similarity scores are review signals only; shared templates, dependencies, and assignment requirements can produce matches.
        They are not a plagiarism finding.
      </p>
      {error && <p className="errorMessage" role="alert">{error}</p>}
      {loading && <p className="mutedText">Loading similarity reports...</p>}
      {!loading && !error && reports.length === 0 && (
        <p className="emptyState">No pairwise reports yet. Run a check after at least two teams have synced a README.</p>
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
                  <th scope="row">{report.teamA.name} / {report.teamB.name}</th>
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
        <p className="refreshHint">Latest report: {new Date(reports[0].createdAt).toLocaleString()}</p>
      )}
    </section>
  );
}
