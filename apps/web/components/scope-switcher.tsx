"use client";

import Link from "next/link";
import { useParams, usePathname, useRouter } from "next/navigation";
import { FormEvent, useEffect, useState } from "react";
import { apiFetch } from "../lib/api";
import { ThemeToggle } from "./theme-toggle";
import { Button, Modal, Notice, TextInput } from "./ui";

type TeamOption = { id: string; name: string };
type CourseStudent = {
  id: string;
  name: string;
  role: "STUDENT";
  githubUsername: string | null;
  avatarUrl: string | null;
};
type CourseMembersResponse = {
  students: CourseStudent[];
  enrolledStudentCount: number;
  canManageTeams: boolean;
  canCreateTeams: boolean;
  joinCode: string | null;
};
type RouteParams = { courseId?: string | string[]; teamId?: string | string[] };

function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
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

function safeAvatarUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:"
      ? parsed.toString()
      : null;
  } catch {
    return null;
  }
}

export function ScopeSwitcher() {
  const params = useParams<RouteParams>();
  const pathname = usePathname();
  const router = useRouter();
  const courseId = firstParam(params.courseId);
  const teamId = firstParam(params.teamId);
  const [teams, setTeams] = useState<TeamOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [students, setStudents] = useState<CourseStudent[]>([]);
  const [canCreateTeams, setCanCreateTeams] = useState(false);
  const [teamName, setTeamName] = useState("");
  const [teamDescription, setTeamDescription] = useState("");
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");

  useEffect(() => {
    setTeams([]);
    setError("");
    if (!courseId) {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    apiFetch<{ teams: TeamOption[] }>(
      `/courses/${encodeURIComponent(courseId)}/global/teams`,
    )
      .then((result) => {
        if (active) {
          setTeams(result.teams);
          setError("");
        }
      })
      .catch((cause: unknown) => {
        if (active) {
          setError(
            cause instanceof Error ? cause.message : "Unable to load teams",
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
  }, [courseId]);

  useEffect(() => {
    setStudents([]);
    setCanCreateTeams(false);
    setCreateOpen(false);
    setCreateError("");
    if (!courseId) return;
    let active = true;
    apiFetch<CourseMembersResponse>(
      `/courses/${encodeURIComponent(courseId)}/members`,
    )
      .then((result) => {
        if (!active) return;
        setStudents(result.students);
        setCanCreateTeams(result.canCreateTeams);
      })
      .catch((cause: unknown) => {
        if (active) {
          setCreateError(
            cause instanceof Error
              ? cause.message
              : "Unable to load course students",
          );
          setCanCreateTeams(false);
        }
      });
    return () => {
      active = false;
    };
  }, [courseId]);

  function toggleMember(memberId: string) {
    setSelectedMemberIds((current) =>
      current.includes(memberId)
        ? current.filter((id) => id !== memberId)
        : [...current, memberId],
    );
  }

  async function createTeam(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!courseId) return;
    setCreating(true);
    setCreateError("");
    try {
      const result = await apiFetch<{
        team: TeamOption & { description: string | null };
      }>(`/courses/${encodeURIComponent(courseId)}/teams`, {
        method: "POST",
        body: JSON.stringify({
          name: teamName.trim(),
          description: teamDescription.trim(),
          memberIds: selectedMemberIds,
        }),
      });
      setTeams((current) =>
        [...current, result.team].sort((left, right) =>
          left.name.localeCompare(right.name),
        ),
      );
      setStudents((current) =>
        current.filter((student) => !selectedMemberIds.includes(student.id)),
      );
      setCreateOpen(false);
      setTeamName("");
      setTeamDescription("");
      setSelectedMemberIds([]);
      router.push(
        `/courses/${encodeURIComponent(courseId)}/teams/${encodeURIComponent(result.team.id)}`,
      );
    } catch (cause) {
      setCreateError(
        cause instanceof Error ? cause.message : "Unable to create the team",
      );
    } finally {
      setCreating(false);
    }
  }

  if (!courseId) {
    return null;
  }

  const globalHref = `/courses/${encodeURIComponent(courseId)}/global`;
  const activeTeam = teams.find((team) => team.id === teamId);
  const isGlobal = pathname.endsWith("/global");

  return (
    <header className="scopeSwitcher">
      <div className="scopeBrand">
        <Link href="/" className="brandMark" aria-label="ProjectX home">
          PX
        </Link>
        <div>
          <strong>ProjectX</strong>
          <span>Course workspace</span>
        </div>
      </div>
      <nav className="scopeControls" aria-label="Workspace scope">
        <Link
          href={globalHref}
          className={`scopeLink${isGlobal ? " isActive" : ""}`}
          aria-current={isGlobal ? "page" : undefined}
        >
          <span className="scopeLinkLabel">Global course</span>
          <span className="scopeLinkDescription">Shared course view</span>
        </Link>
        <label className="teamScopeSelect">
          <span>Private team workspace</span>
          <select
            value={teamId ?? ""}
            disabled={loading || teams.length === 0}
            onChange={(event) => {
              const nextTeamId = event.target.value;
              if (nextTeamId) {
                router.push(
                  `/courses/${encodeURIComponent(courseId)}/teams/${encodeURIComponent(nextTeamId)}`,
                );
              }
            }}
          >
            <option value="">
              {loading ? "Loading teams..." : "Select your team"}
            </option>
            {teamId && !activeTeam && (
              <option value={teamId}>Current team</option>
            )}
            {teams.map((team) => (
              <option key={team.id} value={team.id}>
                {team.name}
              </option>
            ))}
          </select>
        </label>
        {canCreateTeams && (
          <Button
            type="button"
            className="scopeCreateTeamButton"
            onClick={() => {
              setCreateError("");
              setCreateOpen(true);
            }}
          >
            Create Team
          </Button>
        )}
      </nav>
      <ThemeToggle />
      <div className="scopeStatus">
        <span className={`scopeStatusDot${isGlobal ? " global" : ""}`} />
        {isGlobal ? "Global scope" : (activeTeam?.name ?? "Private scope")}
      </div>
      {error && (
        <p className="scopeLoadError" role="status">
          {error}
        </p>
      )}
      {createOpen && (
        <Modal
          eyebrow="Team management"
          title="Create Team"
          onClose={() => {
            if (!creating) setCreateOpen(false);
          }}
        >
          <p className="modalLead">
            Create a private team and add students who belong to this course.
          </p>
          <form
            className="modalForm"
            onSubmit={(event) => void createTeam(event)}
          >
            <label htmlFor="team-name">Team name</label>
            <TextInput
              id="team-name"
              autoFocus
              maxLength={120}
              value={teamName}
              onChange={(event) => setTeamName(event.target.value)}
              placeholder="e.g. Project Atlas"
              required
            />
            <label htmlFor="team-description">Team description</label>
            <textarea
              id="team-description"
              className="pxInput teamDescriptionInput"
              maxLength={2000}
              value={teamDescription}
              onChange={(event) => setTeamDescription(event.target.value)}
              placeholder="What will this team build?"
            />
            <fieldset className="teamMemberPicker">
              <legend>Team members</legend>
              {students.length === 0 ? (
                <p className="teamMemberEmpty">
                  No students are currently enrolled in this course.
                </p>
              ) : (
                students.map((student) => {
                  const avatarSrc = safeAvatarUrl(student.avatarUrl);
                  return (
                    <label className="teamMemberOption" key={student.id}>
                      <input
                        type="checkbox"
                        checked={selectedMemberIds.includes(student.id)}
                        onChange={() => toggleMember(student.id)}
                      />
                      <span
                        className="teamAvatar pickerAvatar"
                        aria-hidden="true"
                      >
                        {avatarSrc && (
                          <img
                            src={avatarSrc}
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
                    </label>
                  );
                })
              )}
            </fieldset>
            {createError && <Notice variant="error">{createError}</Notice>}
            <div className="modalActions">
              <Button
                variant="secondary"
                onClick={() => setCreateOpen(false)}
                disabled={creating}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={creating || !teamName.trim()}>
                {creating ? "Creating…" : "Create Team"}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </header>
  );
}
