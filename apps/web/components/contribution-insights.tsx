"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "../lib/api";

type HeatmapDay = {
  date: string;
  count: number;
  score: number;
  breakdown: Record<string, number>;
};

type Anomaly = {
  id: string;
  eventType: string;
  createdAt: string;
  astScore: number | null;
  anomalyFlags: string[];
};

export function ContributionInsights({ teamId }: { teamId: string }) {
  const [days, setDays] = useState<HeatmapDay[]>([]);
  const [anomalies, setAnomalies] = useState<Anomaly[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    Promise.all([
      apiFetch<{ heatmap: HeatmapDay[] }>(
        `/teams/${encodeURIComponent(teamId)}/heatmap?days=90`,
      ),
      apiFetch<{ anomalies: Anomaly[] }>(
        `/teams/${encodeURIComponent(teamId)}/anomalies`,
      ),
    ])
      .then(([heatmapResult, anomalyResult]) => {
        if (active) {
          setDays(heatmapResult.heatmap);
          setAnomalies(anomalyResult.anomalies);
          setError("");
        }
      })
      .catch((cause: unknown) => {
        if (active) {
          setError(
            cause instanceof Error
              ? cause.message
              : "Unable to load contribution insights",
          );
        }
      });
    return () => {
      active = false;
    };
  }, [teamId]);

  const visibleDays = days.slice(-30);
  const maximumScore = Math.max(...visibleDays.map((day) => day.score), 1);
  const visibleAnomalies = anomalies.slice(0, 6);

  return (
    <section className="insightsPanel" aria-label="Contribution insights">
      <div className="insightsHeader">
        <div>
          <div className="cardLabel">Structural contribution signal</div>
          <h2>Contribution heatmap</h2>
        </div>
        <span className="insightRange">90 days</span>
      </div>
      {error && (
        <p className="errorMessage" role="alert">
          {error}
        </p>
      )}
      {!error && visibleDays.length === 0 && (
        <p className="emptyState">
          No analyzed pushes yet. AST scores will appear after GitHub push
          events are processed.
        </p>
      )}
      {visibleDays.length > 0 && (
        <div
          className="heatmapGrid"
          role="list"
          aria-label="Daily AST-weighted contribution scores"
        >
          {visibleDays.map((day) => (
            <div
              key={day.date}
              className="heatmapDay"
              role="listitem"
              title={`${day.date}: score ${day.score.toFixed(1)} from ${day.count} push${day.count === 1 ? "" : "es"}`}
            >
              <span>
                {new Date(`${day.date}T00:00:00Z`).toLocaleDateString(
                  undefined,
                  { month: "short", day: "numeric", timeZone: "UTC" },
                )}
              </span>
              <i
                style={{
                  opacity: Math.max(
                    0.18,
                    Math.min(1, day.score / maximumScore),
                  ),
                }}
              />
              <strong>{day.score.toFixed(1)}</strong>
            </div>
          ))}
        </div>
      )}
      <div className="anomalySection">
        <div className="anomalyHeading">
          <h3>Anomaly flags</h3>
          <span>{anomalies.length}</span>
        </div>
        {visibleAnomalies.length === 0 && !error && (
          <p className="mutedText">No anomaly flags recorded.</p>
        )}
        {visibleAnomalies.map((event) => (
          <div className="anomalyRow" key={event.id}>
            <time dateTime={event.createdAt}>
              {new Date(event.createdAt).toLocaleDateString()}
            </time>
            <div>
              {event.anomalyFlags.map((flag) => (
                <span className="anomalyBadge" key={flag}>
                  {flag.replaceAll("_", " ")}
                </span>
              ))}
            </div>
          </div>
        ))}
        {anomalies.length > visibleAnomalies.length && (
          <p className="mutedText">
            Showing the latest {visibleAnomalies.length} flagged pushes.
          </p>
        )}
        <p className="insightDisclaimer">
          Flags are automated review signals, not conclusions about intent.
        </p>
      </div>
    </section>
  );
}
