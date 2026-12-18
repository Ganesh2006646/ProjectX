"use client";

import { useRouter } from "next/navigation";
import { FormEvent, useCallback, useEffect, useState } from "react";
import ReactMarkdown from "react-markdown";
import { ApiError, apiFetch, apiUrl, githubWebhookUrl } from "../lib/api";
import { ContributionInsights } from "./contribution-insights";
import { KanbanBoard } from "./kanban-board";
import { ShowcaseSettings } from "./showcase-settings";
import { Button, Modal, Notice, TextInput } from "./ui";

type WorkspaceTab = "overview" | "board" | "activity";
type ReadmeResponse = { readmeContent: string | null };
type TeamDetails = {
  id: string;
  name: string;
  description: string | null;
  repoUrl: string | null;
  course: { id: string; name: string };
  members: TeamMember[];
  currentUserId: string;
  canManageMembers: boolean;
  canAddMembers: boolean;
  canManageRepository: boolean;
  hasGitHubRepoAccess: boolean;
  taskCount: number;
  contributionCount: number;
};
type TeamMember = {
  id: string;
  name: string;
  githubUsername: string | null;
  avatarUrl: string | null;
};
type CourseStudentsResponse = {
  students: TeamMember[];
  enrolledStudentCount: number;
  canManageTeams: boolean;
  canCreateTeams: boolean;
  joinCode: string | null;
};
type Contribution = {
  id: string;
  eventType: string;
  createdAt: string;
  user: { id: string; name: string } | null;
  metadata: Record<string, unknown>;
  astScore: number | null;
  anomalyFlags: string[];
};

function eventSummary(event: Contribution): string {
  const metadata = event.metadata;
  if (event.eventType === "push") {
    const commits = typeof metadata.commitCount === "number" ? metadata.commitCount : Array.isArray(metadata.commits)
      ? metadata.commits.length
      : 0;
    return `${commits} commit${commits === 1 ? "" : "s"} pushed`;
  }
  const number =
    typeof metadata.number === "number" ? ` #${metadata.number}` : "";
  const title = typeof metadata.title === "string" ? `: ${metadata.title}` : "";
  const action =
    typeof metadata.action === "string" ? `${metadata.action} ` : "";
  return `${action}${event.eventType}${number}${title}`;
}

function validateGitHubRepoInput(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return "Enter a GitHub repository URL such as https://github.com/owner/repo.";
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return "Enter a valid URL such as https://github.com/owner/repo.";
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.hostname.toLowerCase() !== "github.com" ||
    parsed.username ||
    parsed.password ||
    parsed.port ||
    parsed.search ||
    parsed.hash
  ) {
    return "Only https://github.com/<owner>/<repo> repository URLs are supported.";
  }
  const parts = parsed.pathname.split("/").filter(Boolean);
  if (parts.length !== 2) {
    return "URL must include both owner and repository name (https://github.com/owner/repo).";
  }
  return null;
}

export function TeamWorkspace({
  courseId,
  teamId,
}: {
  courseId: string;
  teamId: string;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<WorkspaceTab>("overview");
  const [readme, setReadme] = useState<string | null>(null);
  const [readmeLoading, setReadmeLoading] = useState(false);
  const [readmeError, setReadmeError] = useState("");
  const [contributions, setContributions] = useState<Contribution[]>([]);
  const [activityLoading, setActivityLoading] = useState(false);
  const [activityError, setActivityError] = useState("");
  const [teamDetails, setTeamDetails] = useState<TeamDetails | null>(null);
  const [teamDetailsError, setTeamDetailsError] = useState("");
  const [membersDialogOpen, setMembersDialogOpen] = useState(false);
  const [courseStudents, setCourseStudents] = useState<TeamMember[]>([]);
  const [enrolledStudentCount, setEnrolledStudentCount] = useState<
    number | null
  >(null);
  const [courseJoinCode, setCourseJoinCode] = useState<string | null>(null);
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
  const [membersLoading, setMembersLoading] = useState(false);
  const [membersSaving, setMembersSaving] = useState(false);
  const [membersError, setMembersError] = useState("");
  const [repoInput, setRepoInput] = useState("");
  const [repoSaving, setRepoSaving] = useState(false);
  const [repoError, setRepoError] = useState("");
  const [repoSuccess, setRepoSuccess] = useState("");
  const [repoReauthRequired, setRepoReauthRequired] = useState(false);
  const [repoEditing, setRepoEditing] = useState(false);

  const loadTeamDetails = useCallback(() => {
    let active = true;
    apiFetch<{ team: TeamDetails }>(`/teams/${encodeURIComponent(teamId)}`)
      .then(({ team }) => {
        if (active) {
          setTeamDetails(team);
          setRepoInput(team.repoUrl ?? "");
          setRepoEditing(false);
          setRepoReauthRequired(!team.hasGitHubRepoAccess);
          setTeamDetailsError("");
        }
      })
      .catch((cause: unknown) => {
        if (active) {
          setTeamDetailsError(
            cause instanceof Error
              ? cause.message
              : "Unable to load team details",
          );
        }
      });
    return () => {
      active = false;
    };
  }, [teamId]);

  const isOverviewTab = tab === "overview";
  useEffect(() => {
    return loadTeamDetails();
  }, [loadTeamDetails, isOverviewTab]);

  const handleTaskCountChange = useCallback((taskCount: number) => {
    setTeamDetails((current) =>
      current && current.taskCount !== taskCount
        ? { ...current, taskCount }
        : current,
    );
  }, []);

  async function openMembersDialog() {
    const currentCourseId = teamDetails?.course.id;
    if (!currentCourseId) return;

    setMembersDialogOpen(true);
    setMembersLoading(true);
    setMembersError("");
    setCourseStudents([]);
    setEnrolledStudentCount(null);
    setCourseJoinCode(null);
    setSelectedMemberIds([]);
    try {
      const query = new URLSearchParams({ teamId });
      const result = await apiFetch<CourseStudentsResponse>(
        `/courses/${encodeURIComponent(currentCourseId)}/members?${query.toString()}`,
      );
      setCourseStudents(result.students);
      setEnrolledStudentCount(result.enrolledStudentCount);
      setCourseJoinCode(result.joinCode);
    } catch (cause) {
      setMembersError(
        cause instanceof Error
          ? cause.message
          : "Unable to load enrolled students",
      );
    } finally {
      setMembersLoading(false);
    }
  }

  async function addSelectedMembers() {
    if (selectedMemberIds.length === 0) return;
    setMembersSaving(true);
    setMembersError("");
    try {
      const result = await apiFetch<{ members: TeamMember[] }>(
        `/teams/${encodeURIComponent(teamId)}/members`,
        {
          method: "POST",
          body: JSON.stringify({ memberIds: selectedMemberIds }),
        },
      );
      setTeamDetails((current) =>
        current ? { ...current, members: result.members } : current,
      );
      setSelectedMemberIds([]);
      setMembersDialogOpen(false);
    } catch (cause) {
      setMembersError(
        cause instanceof Error ? cause.message : "Unable to add team members",
      );
    } finally {
      setMembersSaving(false);
    }
  }

  async function removeMember(member: TeamMember) {
    setMembersError("");
    try {
      await apiFetch<void>(
        `/teams/${encodeURIComponent(teamId)}/members/${encodeURIComponent(member.id)}`,
        { method: "DELETE" },
      );
      setTeamDetails((current) =>
        current
          ? {
              ...current,
              members: current.members.filter(({ id }) => id !== member.id),
            }
          : current,
      );
      if (member.id === teamDetails?.currentUserId) {
        router.push(`/courses/${encodeURIComponent(courseId)}/global`);
      }
    } catch (cause) {
      setMembersError(
        cause instanceof Error ? cause.message : "Unable to remove team member",
      );
    }
  }

  function initials(name: string): string {
    return (
      name
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((part) => part[0] ?? "")
        .join("")
        .toUpperCase() || "?"
    );
  }

  async function refreshReadmeOnce() {
    try {
      const result = await apiFetch<ReadmeResponse>(
        `/teams/${encodeURIComponent(teamId)}/readme`,
      );
      setReadme(result.readmeContent);
      setReadmeError("");
    } catch (cause) {
      setReadmeError(
        cause instanceof Error ? cause.message : "Unable to load README",
      );
    }
  }

  async function saveRepository(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validationError = validateGitHubRepoInput(repoInput);
    if (validationError) {
      setRepoError(validationError);
      setRepoSuccess("");
      return;
    }

    setRepoSaving(true);
    setRepoError("");
    setRepoSuccess("");
    try {
      const result = await apiFetch<{
        repoUrl: string | null;
        readmeSynced: boolean;
        embeddingUpdated: boolean;
      }>(`/teams/${encodeURIComponent(teamId)}/repository`, {
        method: "PATCH",
        body: JSON.stringify({ repositoryUrl: repoInput.trim() }),
      });
      setTeamDetails((current) =>
        current
          ? { ...current, repoUrl: result.repoUrl, hasGitHubRepoAccess: true }
          : current,
      );
      setRepoInput(result.repoUrl ?? "");
      setRepoEditing(false);
      setRepoReauthRequired(false);
      setRepoSuccess(
        result.readmeSynced
          ? "Repository linked and README synced."
          : "Repository linked. Push a README.md or add one on GitHub to populate the overview.",
      );
      await refreshReadmeOnce();
    } catch (cause) {
      if (cause instanceof ApiError && cause.reauthRequired) {
        setRepoReauthRequired(true);
      }
      setRepoError(
        cause instanceof Error ? cause.message : "Unable to link repository",
      );
    } finally {
      setRepoSaving(false);
    }
  }

  async function disconnectRepository() {
    if (
      !window.confirm(
        "Disconnect this GitHub repository from the team? Existing contribution history will be preserved.",
      )
    ) {
      return;
    }
    setRepoSaving(true);
    setRepoError("");
    setRepoSuccess("");
    try {
      await apiFetch<{ repoUrl: null }>(
        `/teams/${encodeURIComponent(teamId)}/repository`,
        {
          method: "PATCH",
          body: JSON.stringify({ repositoryUrl: null }),
        },
      );
      setTeamDetails((current) =>
        current ? { ...current, repoUrl: null } : current,
      );
      setRepoInput("");
      setRepoEditing(false);
      setRepoSuccess(
        "Repository disconnected. Existing contribution events remain preserved.",
      );
      await refreshReadmeOnce();
    } catch (cause) {
      setRepoError(
        cause instanceof Error
          ? cause.message
          : "Unable to disconnect repository",
      );
    } finally {
      setRepoSaving(false);
    }
  }

  useEffect(() => {
    if (tab !== "overview") {
      return;
    }
    let active = true;
    const loadReadme = async () => {
      setReadmeLoading(true);
      try {
        const result = await apiFetch<ReadmeResponse>(
          `/teams/${encodeURIComponent(teamId)}/readme`,
        );
        if (active) {
          setReadme(result.readmeContent);
          setReadmeError("");
        }
      } catch (cause) {
        if (active) {
          setReadmeError(
            cause instanceof Error ? cause.message : "Unable to load README",
          );
        }
      } finally {
        if (active) {
          setReadmeLoading(false);
        }
      }
    };
    void loadReadme();
    const interval = window.setInterval(() => void loadReadme(), 30000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [tab, teamId]);

  useEffect(() => {
    if (tab !== "activity") {
      return;
    }
    let active = true;
    setActivityLoading(true);
    apiFetch<{ contributions: Contribution[] }>(
      `/teams/${encodeURIComponent(teamId)}/contributions`,
    )
      .then((result) => {
        if (active) {
          setContributions(result.contributions);
          setActivityError("");
        }
      })
      .catch((cause: unknown) => {
        if (active) {
          setActivityError(
            cause instanceof Error ? cause.message : "Unable to load activity",
          );
        }
      })
      .finally(() => {
        if (active) {
          setActivityLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [tab, teamId]);

  const tabs: Array<{ id: WorkspaceTab; label: string }> = [
    { id: "overview", label: "Overview" },
    { id: "board", label: "Kanban Board" },
    { id: "activity", label: "Activity Log" },
  ];
  const repositoryUrl =
    teamDetails?.repoUrl &&
    /^https:\/\/github\.com\/[^/]+\/[^/]+(?:\.git)?$/i.test(teamDetails.repoUrl)
      ? teamDetails.repoUrl
      : null;

  return (
    <section className="teamWorkspace">
      <div className="teamPageHeader">
        <div>
          <div className="pageEyebrow">
            Team workspace <span aria-hidden="true">/</span>{" "}
            {teamDetails?.course.name ?? `Course ${courseId}`}
          </div>
          <h1>{teamDetails?.name ?? "Your project team"}</h1>
          <p>
            {teamDetails?.description ||
              "Plan together, track project activity, and review verified contributions."}
          </p>
        </div>
        <div className="teamHeaderActions">
          {repositoryUrl && (
            <a
              className="secondaryButton"
              href={repositoryUrl}
              target="_blank"
              rel="noreferrer"
            >
              Open repository
            </a>
          )}
          <span className="privateBadge">Private workspace</span>
        </div>
      </div>
      {teamDetailsError && (
        <p className="errorMessage" role="alert">
          {teamDetailsError}
        </p>
      )}
      {teamDetails && (
        <section
          className="teamOverviewCard"
          aria-label="Team and project summary"
        >
          <div className="teamOverviewStats">
            <div>
              <strong>{teamDetails.members.length}</strong>
              <span>team members</span>
            </div>
            <div>
              <strong>{teamDetails.taskCount}</strong>
              <span>board tasks</span>
            </div>
            <div>
              <strong>{teamDetails.contributionCount}</strong>
              <span>GitHub events</span>
            </div>
          </div>
          <div className="teamRoster">
            <div className="teamRosterHeading">
              <span className="cardLabel">Collaborators</span>
              {teamDetails.canAddMembers && (
                <Button
                  variant="secondary"
                  className="addMembersButton"
                  onClick={() => void openMembersDialog()}
                >
                  <span aria-hidden="true">＋</span> Add Members
                </Button>
              )}
            </div>
            <div className="teamRosterMembers">
              {teamDetails.members.length === 0 && (
                <p className="teamRosterEmpty">
                  No team members yet. Add enrolled students to start
                  collaborating.
                </p>
              )}
              {teamDetails.members.map((member, index) => {
                return (
                  <div className="teamMember" key={member.id}>
                    <span
                      className={`teamAvatar avatarTone${index % 5}`}
                      aria-hidden="true"
                    >
                      {member.avatarUrl && (
                        <img
                          src={member.avatarUrl}
                          alt=""
                          onError={(event) => {
                            event.currentTarget.hidden = true;
                          }}
                        />
                      )}
                      <span>{initials(member.name)}</span>
                    </span>
                    <span className="teamMemberIdentity">
                      <strong>{member.name}</strong>
                      <small>
                        {member.githubUsername
                          ? `@${member.githubUsername}`
                          : "GitHub username unavailable"}
                      </small>
                    </span>
                    {(teamDetails.canManageMembers ||
                      member.id === teamDetails.currentUserId) && (
                      <Button
                        variant="ghost"
                        className="removeMemberButton"
                        aria-label={`Remove ${member.name} from team`}
                        title={`Remove ${member.name} from team`}
                        onClick={() => void removeMember(member)}
                      >
                        ×
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
            {membersError && !membersDialogOpen && (
              <p className="errorMessage memberManagementError" role="alert">
                {membersError}
              </p>
            )}
          </div>
        </section>
      )}
      <div
        className="workspaceTabs"
        role="tablist"
        aria-label="Team workspace sections"
      >
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            id={`tab-${item.id}`}
            aria-selected={tab === item.id}
            aria-controls={`panel-${item.id}`}
            className={
              tab === item.id ? "workspaceTab isActive" : "workspaceTab"
            }
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {membersDialogOpen && (
        <Modal
          eyebrow="Team management"
          title="Add members"
          onClose={() => {
            if (!membersSaving) setMembersDialogOpen(false);
          }}
        >
          <p className="modalLead">
            Select students enrolled in{" "}
            {teamDetails?.course.name ?? "this course"} to add to this team.
          </p>
          {membersLoading ? (
            <p className="mutedText">Loading enrolled students…</p>
          ) : membersError ? null : courseStudents.length === 0 ? (
            <div className="emptyState">
              {enrolledStudentCount === 0 ? (
                <>
                  <p>
                    No students have joined this course yet. Students must sign
                    in with GitHub and join using the course code.
                  </p>
                  {courseJoinCode && (
                    <p>
                      Course join code: <strong>{courseJoinCode}</strong>
                    </p>
                  )}
                </>
              ) : (
                <p>All enrolled students are already members of this team.</p>
              )}
            </div>
          ) : (
            <div className="teamRosterPicker" aria-label="Enrolled students">
              {courseStudents.map((student) => {
                const isMember = Boolean(
                  teamDetails?.members.some(({ id }) => id === student.id),
                );
                const isSelected = selectedMemberIds.includes(student.id);
                return (
                  <label
                    className={`teamRosterPickerRow${isMember ? " isMember" : ""}`}
                    key={student.id}
                  >
                    <input
                      type="checkbox"
                      checked={isMember || isSelected}
                      disabled={isMember}
                      onChange={() =>
                        setSelectedMemberIds((current) =>
                          isSelected
                            ? current.filter((id) => id !== student.id)
                            : [...current, student.id],
                        )
                      }
                    />
                    <span
                      className="teamAvatar pickerAvatar"
                      aria-hidden="true"
                    >
                      {student.avatarUrl && (
                        <img
                          src={student.avatarUrl}
                          alt=""
                          onError={(event) => {
                            event.currentTarget.hidden = true;
                          }}
                        />
                      )}
                      <span>{initials(student.name)}</span>
                    </span>
                    <span className="teamRosterPickerIdentity">
                      <strong>{student.name}</strong>
                      <small>
                        {student.githubUsername
                          ? `@${student.githubUsername}`
                          : "GitHub username unavailable"}
                      </small>
                    </span>
                    {isMember && (
                      <span className="teamMembershipStatus">
                        Already a member
                      </span>
                    )}
                  </label>
                );
              })}
            </div>
          )}
          {membersError && <Notice variant="error">{membersError}</Notice>}
          <div className="modalActions">
            <Button
              variant="secondary"
              onClick={() => setMembersDialogOpen(false)}
              disabled={membersSaving}
            >
              Cancel
            </Button>
            <Button
              onClick={() => void addSelectedMembers()}
              disabled={
                membersSaving ||
                membersLoading ||
                selectedMemberIds.length === 0
              }
            >
              {membersSaving ? "Adding…" : "Add Selected Members"}
            </Button>
          </div>
        </Modal>
      )}

      <div
        role="tabpanel"
        id={`panel-${tab}`}
        aria-labelledby={`tab-${tab}`}
        className="workspacePanel"
      >
        {tab === "overview" && (
          <>
            <section className="readmePanel">
              <div className="panelHeading">
                <div>
                  <div className="cardLabel">Repository overview</div>
                  <h2>README.md</h2>
                </div>
                <span className="liveIndicator">
                  <span /> Live sync
                </span>
              </div>
              <div
                className="repoConnectionBox"
                aria-label="GitHub repository connection"
              >
                <div className="repoStatusRow">
                  <div className="repoStatusInfo">
                    <span className="cardLabel">Linked GitHub repository</span>
                    {repositoryUrl ? (
                      <a
                        className="repoConnectedLink"
                        href={repositoryUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {repositoryUrl}
                      </a>
                    ) : (
                      <p className="mutedText repoEmptyHint">
                        No GitHub repository linked yet.
                      </p>
                    )}
                  </div>
                  {teamDetails?.canManageRepository &&
                    repositoryUrl &&
                    !repoEditing && (
                      <div className="repoStatusActions">
                        <Button
                          variant="secondary"
                          disabled={repoSaving}
                          onClick={() => {
                            setRepoInput(repositoryUrl);
                            setRepoError("");
                            setRepoSuccess("");
                            setRepoEditing(true);
                          }}
                        >
                          Change repository
                        </Button>
                        <Button
                          variant="ghost"
                          className="dangerText"
                          disabled={repoSaving}
                          onClick={() => void disconnectRepository()}
                        >
                          Disconnect
                        </Button>
                      </div>
                    )}
                </div>

                {repositoryUrl && teamDetails?.canManageRepository && (
                  <details className="repoWebhookSetup">
                    <summary>Set up the GitHub webhook</summary>
                    <p>In your repository, open Settings → Webhooks → Add webhook.</p>
                    <dl>
                      <dt>Payload URL</dt><dd><code>{githubWebhookUrl}</code></dd>
                      <dt>Content type</dt><dd><code>application/json</code></dd>
                    </dl>
                    <p>Use the webhook secret from your ProjectX administrator. Enable Pushes, Pull requests, and Issues, then check GitHub’s Recent Deliveries for a successful response.</p>
                  </details>
                )}

                {teamDetails?.canManageRepository && repoReauthRequired && (
                  <Notice variant="warning" className="repoReauthNotice">
                    <span>
                      GitHub repository permission (<code>repo</code> scope) is
                      required to verify your access to public and private
                      repositories.{" "}
                      <a
                        className="repoReauthLink"
                        href={`${apiUrl}/auth/github?returnTo=${encodeURIComponent(`/courses/${courseId}/teams/${teamId}`)}`}
                      >
                        Reconnect GitHub
                      </a>
                    </span>
                  </Notice>
                )}

                {teamDetails?.canManageRepository &&
                  (!repositoryUrl || repoEditing) && (
                    <form
                      className="repoConnectionForm"
                      onSubmit={(event) => void saveRepository(event)}
                    >
                      <label className="visuallyHidden" htmlFor="team-repo-url">
                        GitHub repository URL
                      </label>
                      <TextInput
                        id="team-repo-url"
                        type="url"
                        value={repoInput}
                        onChange={(event) => setRepoInput(event.target.value)}
                        placeholder="https://github.com/owner/repository"
                        disabled={repoSaving}
                        required
                      />
                      <div className="repoFormButtons">
                        <Button
                          type="submit"
                          disabled={repoSaving || !repoInput.trim()}
                        >
                          {repoSaving
                            ? "Verifying…"
                            : repositoryUrl
                              ? "Update repository"
                              : "Link repository"}
                        </Button>
                        {repoEditing && (
                          <Button
                            variant="secondary"
                            disabled={repoSaving}
                            onClick={() => {
                              setRepoEditing(false);
                              setRepoInput(repositoryUrl ?? "");
                              setRepoError("");
                            }}
                          >
                            Cancel
                          </Button>
                        )}
                      </div>
                    </form>
                  )}

                {repoError && <Notice variant="error">{repoError}</Notice>}
                {repoSuccess && (
                  <Notice variant="success">{repoSuccess}</Notice>
                )}
              </div>
              {readmeLoading && !readme && (
                <p className="mutedText">Loading README...</p>
              )}
              {readmeError && (
                <p className="errorMessage" role="alert">
                  {readmeError}
                </p>
              )}
              {!readmeLoading && !readme && !readmeError && (
                <p className="emptyState">
                  No README has been synced for this team yet.
                </p>
              )}
              {readme && (
                <article className="markdownBody">
                  <ReactMarkdown>{readme}</ReactMarkdown>
                </article>
              )}
              <p className="refreshHint">
                This view refreshes automatically every 30 seconds.
              </p>
            </section>
            <ContributionInsights teamId={teamId} />
            <ShowcaseSettings teamId={teamId} />
          </>
        )}
        {tab === "board" && (
          <KanbanBoard
            teamId={teamId}
            onTaskCountChange={handleTaskCountChange}
          />
        )}
        {tab === "activity" && (
          <>
            <section className="activityPanel">
              <div className="panelHeading">
                <div>
                  <div className="cardLabel">Immutable contributions</div>
                  <h2>Activity log</h2>
                </div>
                <span className="readOnlyBadge">Read only</span>
              </div>
              {activityLoading && (
                <p className="mutedText">Loading activity...</p>
              )}
              {activityError && (
                <p className="errorMessage" role="alert">
                  {activityError}
                </p>
              )}
              {!activityLoading &&
                !activityError &&
                contributions.length === 0 && (
                  <p className="emptyState">
                    No contribution events have been recorded yet.
                  </p>
                )}
              <ol className="activityList">
                {contributions.map((event) => (
                  <li key={event.id} className="activityItem">
                    <span className={`activityDot ${event.eventType}`} />
                    <div className="activityContent">
                      <strong>
                        {event.user?.name ?? "GitHub contributor"}
                      </strong>
                      <p>{eventSummary(event)}</p>
                      {typeof event.astScore === "number" && (
                        <span className="astScoreBadge">
                          AST score {event.astScore.toFixed(1)}
                        </span>
                      )}
                      {event.anomalyFlags?.map((flag) => (
                        <span className="anomalyBadge" key={flag}>
                          {flag.replaceAll("_", " ")}
                        </span>
                      ))}
                      <time dateTime={event.createdAt}>
                        {new Date(event.createdAt).toLocaleString()}
                      </time>
                    </div>
                    <span className="activityType">
                      {event.eventType.replace("_", " ")}
                    </span>
                  </li>
                ))}
              </ol>
            </section>
            <ContributionInsights teamId={teamId} />
          </>
        )}
      </div>
    </section>
  );
}
