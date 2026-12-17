"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { apiFetch } from "../lib/api";
import {
  canShowEvaluationLink,
  canShowSimilarityPanel,
  type CourseAccessState,
  normalizeCourseRoleAccess
} from "../lib/course-access";
import { SimilarityPanel } from "./similarity-panel";
import { Notice } from "./ui";

export function GlobalCourseView({ courseId }: { courseId: string }) {
  const [accessState, setAccessState] = useState<CourseAccessState>({ status: "loading" });

  useEffect(() => {
    let active = true;
    setAccessState({ status: "loading" });

    apiFetch<unknown>(`/courses/${encodeURIComponent(courseId)}/members`)
      .then((result) => {
        if (!active) return;
        setAccessState({
          status: "ready",
          access: normalizeCourseRoleAccess(result)
        });
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setAccessState({
          status: "error",
          error: cause instanceof Error ? cause.message : "Unable to verify your role for this course"
        });
      });

    return () => {
      active = false;
    };
  }, [courseId]);

  const showEvaluationLink = canShowEvaluationLink(accessState);
  const showSimilarityPanel = canShowSimilarityPanel(accessState);

  return (
    <section className="scopePage">
      <div className="pageEyebrow">Global course view</div>
      <h1>Course-wide workspace</h1>
      <p className="pageLead">
        Shared course information belongs here. Private team workspaces are kept separate and are only
        available to their members and course faculty.
      </p>
      <div className="globalScopeCard">
        <div>
          <span className="cardLabel">Course</span>
          <strong>{courseId}</strong>
        </div>
        <div>
          {accessState.status === "loading" && (
            <p className="mutedText">Checking course permissions…</p>
          )}
          {accessState.status === "error" && (
            <Notice variant="error">{accessState.error}</Notice>
          )}
          {accessState.status === "ready" && (
            <>
              <p>Use the scope switcher above to open an available private team workspace.</p>
              {showEvaluationLink && (
                <Link className="secondaryButton" href={`/courses/${encodeURIComponent(courseId)}/evaluate`}>
                  Faculty Evaluation Console
                </Link>
              )}
            </>
          )}
        </div>
      </div>
      {showSimilarityPanel && <SimilarityPanel courseId={courseId} canView={true} />}
    </section>
  );
}
