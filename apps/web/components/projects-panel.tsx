"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";
import { apiFetch } from "../lib/api";
import { Button, Notice } from "./ui";

type Named = { id: string; name: string };
type Submission = {
  id: string; version: number; submittedAt: string; submittedById: string; status: string;
  submittedBy: { name: string }; repositoryUrl: string | null; description: string | null;
  reviewComment: string | null;
  files: Array<{ id: string; fileName: string; contentType: string; sizeBytes: number }>;
};
type Assignment = {
  id: string; team: Named | null; student: Named | null; deadlineOverrideAt: string | null;
  nextVersion: number; submissions: Submission[];
};
type Project = {
  id: string; title: string; description: string; objectives?: string; submissionInstructions: string | null;
  status: string; startsAt: string | null; deadlineAt: string | null; allowedMimeTypes: string[];
  maxFiles: number; maxFileSizeBytes: number; allowLateSubmissions: boolean; allowResubmissions: boolean;
  assignments: Assignment[];
};
type ProjectsData = { projects: Project[]; uploadsEnabled: boolean; currentUserId: string };
const defaultMimeTypes: Record<string, string> = { md: "text/markdown", txt: "text/plain", zip: "application/zip", pdf: "application/pdf" };
const reviewStatuses: Record<string, string> = {
  SUBMITTED: "Submitted", UNDER_REVIEW: "Under review", ACCEPTED: "Accepted", REVISION_REQUIRED: "Revision required",
};

function message(cause: unknown) { return cause instanceof Error ? cause.message : "The request could not be completed"; }
function toIso(value: FormDataEntryValue | null) { return value ? new Date(String(value)).toISOString() : null; }

export function ProjectsPanel({ courseId, isStaff, students }: { courseId: string; isStaff: boolean; students: Named[] }) {
  const coursePath = `/courses/${encodeURIComponent(courseId)}`;
  const endpoint = `${coursePath}/projects`;
  const [data, setData] = useState<ProjectsData | null>(null);
  const [teams, setTeams] = useState<Named[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  const load = useCallback(async (signal?: AbortSignal) => {
    const result = await apiFetch<ProjectsData>(endpoint, { signal });
    if (!signal?.aborted) setData(result);
  }, [endpoint]);

  useEffect(() => {
    const controller = new AbortController();
    const onError = (cause: unknown) => { if (!controller.signal.aborted) setError(message(cause)); };
    void load(controller.signal).catch(onError);
    if (isStaff) apiFetch<{ teams: Named[] }>(`${coursePath}/global/teams`, { signal: controller.signal })
      .then((result) => setTeams(result.teams)).catch(onError);
    return () => controller.abort();
  }, [coursePath, isStaff, load]);

  async function mutate(operation: () => Promise<unknown>, success: string) {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await operation();
      setStatus(success);
      await load();
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }

  function createProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    void mutate(async () => {
      await apiFetch(endpoint, { method: "POST", body: JSON.stringify({
        title: fields.get("title"), description: fields.get("description"),
        submissionInstructions: fields.get("instructions"), startsAt: toIso(fields.get("start")), deadlineAt: toIso(fields.get("deadline")),
        allowResubmissions: fields.has("resubmissions"), allowLateSubmissions: fields.has("late"),
      }) });
      form.reset();
    }, "Project created.");
  }

  function assignProject(event: FormEvent<HTMLFormElement>, projectId: string) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const [kind, id] = String(fields.get("recipient")).split(":");
    void mutate(async () => {
      await apiFetch(`${endpoint}/${encodeURIComponent(projectId)}/assignments`, { method: "POST", body: JSON.stringify({
        [kind === "team" ? "teamId" : "studentId"]: id, deadlineOverrideAt: toIso(fields.get("deadline")),
      }) });
      form.reset();
    }, "Project assigned.");
  }

  function submitVersion(event: FormEvent<HTMLFormElement>, project: Project, assignment: Assignment) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const files = fields.getAll("files").filter((file): file is File => file instanceof File && file.size > 0);
    const path = `${endpoint}/assignments/${encodeURIComponent(assignment.id)}`;
    void mutate(async () => {
      if (files.length > project.maxFiles || files.some((file) => file.size > project.maxFileSizeBytes)) {
        throw new Error("The selected files exceed this project's file limits");
      }
      const objectKeys = [];
      for (const file of files) {
        const contentType = file.type || defaultMimeTypes[file.name.split(".").pop()?.toLowerCase() ?? ""];
        const signed = await apiFetch<{ uploadUrl: string; objectKey: string; contentType: string; headers: Record<string, string> }>(`${path}/files/presign-upload`, {
          method: "POST", body: JSON.stringify({ fileName: file.name, contentType, sizeBytes: file.size }),
        });
        const response = await fetch(signed.uploadUrl, { method: "PUT", body: file,
          headers: { ...signed.headers, "Content-Type": signed.contentType }, signal: AbortSignal.timeout(60_000),
        });
        if (!response.ok) throw new Error(`Unable to upload ${file.name}`);
        objectKeys.push(signed.objectKey);
      }
      await apiFetch(`${path}/submissions`, { method: "POST", body: JSON.stringify({
        objectKeys, description: fields.get("notes"), repositoryUrl: fields.get("repository"),
      }) });
      form.reset();
    }, "New version submitted.");
  }

  return <section className="showcaseSettings projectsPanel" aria-labelledby="projects-heading">
    <div className="panelHeading"><h2 id="projects-heading">Projects and submissions</h2></div>
    {error && <Notice variant="error">{error}</Notice>}
    {status && <p role="status">{status}</p>}
    {!data && !error && <p role="status">Loading projects…</p>}
    {isStaff && <details className="projectDetails">
      <summary>Create a project</summary>
      <form className="showcaseSettingsForm" onSubmit={createProject}>
        <label className="fieldLabel">Project title<input name="title" required maxLength={120} /></label>
        <label className="fieldLabel">Description<textarea name="description" required maxLength={6000} rows={3} /></label>
        <label className="fieldLabel">Submission instructions<textarea name="instructions" maxLength={3000} rows={2} /></label>
        <div className="projectFields">
          <label className="fieldLabel">Opens at<input name="start" type="datetime-local" /></label>
          <label className="fieldLabel">Deadline<input name="deadline" type="datetime-local" /></label>
        </div>
        <label><input name="resubmissions" type="checkbox" defaultChecked /> Allow new versions</label>
        <label><input name="late" type="checkbox" /> Allow late submissions</label>
        <div><Button type="submit" disabled={busy}>Create project</Button></div>
      </form>
    </details>}
    {data?.projects.length === 0 && <p className="emptyState">{isStaff ? "No course projects yet." : "You have no assigned projects yet."}</p>}
    {data?.projects.map((project) => <article className="projectCard" key={project.id}>
      <h3>{project.title}</h3><p>{project.description}</p>
      {project.objectives && <p>{project.objectives}</p>}
      {project.submissionInstructions && <p>{project.submissionInstructions}</p>}
      {project.deadlineAt && <p className="mutedText">Deadline {new Date(project.deadlineAt).toLocaleString()}</p>}
      {isStaff && <form className="showcaseSettingsForm" onSubmit={(event) => assignProject(event, project.id)}>
        <div className="projectFields">
          <label className="fieldLabel">Assign {project.title}<select name="recipient" required defaultValue="">
            <option value="" disabled>Choose a team or student</option>
            <optgroup label="Teams">{teams.map((team) => <option value={`team:${team.id}`} key={team.id}>{team.name}</option>)}</optgroup>
            <optgroup label="Students">{students.map((student) => <option value={`student:${student.id}`} key={student.id}>{student.name}</option>)}</optgroup>
          </select></label>
          <label className="fieldLabel">Assignment deadline override<input name="deadline" type="datetime-local" /></label>
        </div>
        <div><Button type="submit" variant="secondary" disabled={busy || teams.length + students.length === 0}>Assign project</Button></div>
      </form>}
      {project.assignments.length === 0 && <p className="mutedText">No assignments yet.</p>}
      {project.assignments.map((assignment) => {
        const path = `${endpoint}/assignments/${encodeURIComponent(assignment.id)}/submissions`;
        const deadline = assignment.deadlineOverrideAt ?? project.deadlineAt;
        const open = ["ACTIVE", "IN_PROGRESS"].includes(project.status) &&
          (!project.startsAt || new Date(project.startsAt).getTime() <= Date.now()) &&
          (!deadline || project.allowLateSubmissions || new Date(deadline).getTime() >= Date.now()) &&
          (project.allowResubmissions || assignment.nextVersion === 1);
        return <div className="projectAssignment" key={assignment.id}>
          <h4>{assignment.team?.name ?? assignment.student?.name ?? "Assignment"}</h4>
          {assignment.deadlineOverrideAt && <p>Assignment deadline {new Date(assignment.deadlineOverrideAt).toLocaleString()}</p>}
          {!isStaff && (open ? <form className="showcaseSettingsForm" onSubmit={(event) => submitVersion(event, project, assignment)}>
            <label className="fieldLabel">Submission notes<textarea name="notes" maxLength={6000} rows={2} /></label>
            <label className="fieldLabel">Repository URL<input name="repository" type="url" maxLength={2048} /></label>
            {data.uploadsEnabled && <label className="fieldLabel">Files <span className="fieldHint">Up to {project.maxFiles} files, {Math.round(project.maxFileSizeBytes / 1024 / 1024)} MB each</span><input type="file" name="files" multiple accept={project.allowedMimeTypes.join(",")} /></label>}
            <div><Button type="submit" disabled={busy}>Submit version</Button></div>
          </form> : <p className="mutedText">This assignment is closed to new submissions.</p>)}
          {assignment.submissions.length === 0 && <p className="mutedText">No submissions yet.</p>}
          {assignment.submissions.map((submission) => {
            const item = `${path}/${encodeURIComponent(submission.id)}`;
            return <details className="projectDetails" key={submission.id}>
              <summary>Version {submission.version} · {reviewStatuses[submission.status]} · {submission.submittedBy.name}</summary>
              <p className="mutedText">{new Date(submission.submittedAt).toLocaleString()}</p>
              {submission.description && <p>{submission.description}</p>}
              {submission.repositoryUrl && /^https:\/\//i.test(submission.repositoryUrl) && <p><a href={submission.repositoryUrl} target="_blank" rel="noreferrer">Open submitted repository</a></p>}
              {submission.reviewComment && <p>{submission.reviewComment}</p>}
              {submission.files.map((file) => <Button variant="ghost" key={file.id} onClick={() => {
                void apiFetch<{ downloadUrl: string }>(`${item}/files/${encodeURIComponent(file.id)}`)
                  .then(({ downloadUrl }) => window.location.assign(downloadUrl)).catch((cause: unknown) => setError(message(cause)));
              }}>Download {file.fileName}</Button>)}
              {isStaff && <form className="showcaseSettingsForm" onSubmit={(event) => {
                event.preventDefault();
                const fields = new FormData(event.currentTarget);
                void mutate(() => apiFetch(item, { method: "PATCH", body: JSON.stringify({ status: fields.get("status"), reviewComment: fields.get("comment") }) }), "Submission reviewed.");
              }}>
                <label className="fieldLabel">Review status<select name="status" defaultValue={submission.status === "SUBMITTED" ? "UNDER_REVIEW" : submission.status}>
                  {Object.entries(reviewStatuses).filter(([id]) => id !== "SUBMITTED").map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                </select></label>
                <label className="fieldLabel">Review comment<textarea name="comment" rows={2} maxLength={6000} defaultValue={submission.reviewComment ?? ""} /></label>
                <div><Button type="submit" variant="secondary" disabled={busy}>Save review</Button></div>
              </form>}
              {(isStaff || (submission.status === "SUBMITTED" && submission.submittedById === data.currentUserId)) &&
                <Button variant="ghost" disabled={busy} onClick={() => {
                  if (window.confirm(`Delete submission version ${submission.version}?`)) void mutate(() => apiFetch(item, { method: "DELETE" }), "Submission deleted.");
                }}>Delete version</Button>}
            </details>;
          })}
        </div>;
      })}
    </article>)}
  </section>;
}
