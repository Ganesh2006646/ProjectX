"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { apiFetch } from "../lib/api";
import {
  canShowEvaluationLink,
  canShowSimilarityPanel,
  type CourseAccessState,
  normalizeCourseRoleAccess,
} from "../lib/course-access";
import { SimilarityPanel } from "./similarity-panel";
import { JoinCodeSettings, type JoinCode } from "./join-code-settings";
import { ProjectsPanel } from "./projects-panel";
import { Notice } from "./ui";

export function GlobalCourseView({ courseId }: { courseId: string }) {
  const [accessState, setAccessState] = useState<CourseAccessState>({
    status: "loading",
  });
  const [metadata, setMetadata] = useState<(Partial<JoinCode> & { assignmentStudents?: Array<{ id: string; name: string }> }) | null>(null);

  useEffect(() => {
    let active = true;
    setAccessState({ status: "loading" });
    setMetadata(null);

    apiFetch<NonNullable<typeof metadata>>(`/courses/${encodeURIComponent(courseId)}/members`)
      .then((result) => {
        if (!active) return;
        setMetadata(result);
        setAccessState({
          status: "ready",
          access: normalizeCourseRoleAccess(result),
        });
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setAccessState({
          status: "error",
          error:
            cause instanceof Error
              ? cause.message
              : "Unable to verify your role for this course",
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
        Shared course information belongs here. Private team workspaces are kept
        separate and are only available to their members and course faculty.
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
              <p>
                Use the scope switcher above to open an available private team
                workspace.
              </p>
              {showEvaluationLink && (
                <Link
                  className="secondaryButton"
                  href={`/courses/${encodeURIComponent(courseId)}/evaluate`}
                >
                  Faculty Evaluation Console
                </Link>
              )}
            </>
          )}
        </div>
      </div>
      {metadata?.joinCode && typeof metadata.joinCodeEnabled === "boolean" && (
        <JoinCodeSettings key={courseId} courseId={courseId} initialCode={{
          joinCode: metadata.joinCode, joinCodeEnabled: metadata.joinCodeEnabled,
          joinCodeExpiresAt: metadata.joinCodeExpiresAt ?? null,
        }} />
      )}
      {accessState.status === "ready" && <ProjectsPanel key={courseId} courseId={courseId}
        isStaff={accessState.access.canEvaluate} students={metadata?.assignmentStudents ?? []} />}
      {showSimilarityPanel && (
        <SimilarityPanel courseId={courseId} canView={true} />
      )}
    </section>
  );
}
