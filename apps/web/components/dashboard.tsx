"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch } from "../lib/api";
import { DashboardShell } from "./dashboard-shell";
import { Icon } from "./icons";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Modal,
  Notice,
  Skeleton,
  TextInput,
  Toast,
} from "./ui";

type UserProfile = {
  id: string;
  name: string;
  email: string;
  role: "ADMIN" | "FACULTY" | "INSTRUCTOR" | "STUDENT";
};

type Course = {
  id: string;
  name: string;
  createdAt: string;
  isOwner: boolean;
  canEvaluate?: boolean;
  joinCode: string | null;
  memberCount: number;
  teams: Array<{
    id: string;
    name: string;
    repoUrl: string | null;
    memberCount: number;
    taskCount: number;
    contributionCount: number;
  }>;
};

type RecentActivity = {
  id: string;
  eventType: string;
  createdAt: string;
  user: { id: string; name: string } | null;
  team: { id: string; name: string; courseId: string };
  courseName: string;
};

type CreatedCourse = { id: string; name: string; joinCode: string };
type DashboardData = { courses: Course[]; recentActivities: RecentActivity[] };

function initials(name: string): string {
  return (
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0] ?? "")
      .join("")
      .toUpperCase() || "PX"
  );
}

function activityLabel(eventType: string): string {
  if (eventType === "push") return "Pushed code";
  if (eventType === "pull_request") return "Updated a pull request";
  if (eventType === "issues") return "Updated an issue";
  return eventType.replaceAll("_", " ");
}

function formattedDate(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
  }).format(new Date(value));
}

function StatCard({
  label,
  value,
  note,
  tone,
}: {
  label: string;
  value: number;
  note: string;
  tone: "statIndigo" | "statViolet" | "statGreen" | "statBlue";
}) {
  const icon =
    tone === "statIndigo"
      ? "overview"
      : tone === "statViolet"
        ? "teams"
        : tone === "statGreen"
          ? "projects"
          : "courses";
  return (
    <Card as="article" className={`dashboardStat ${tone}`}>
      <div className="dashboardStatIcon">
        <Icon name={icon} size={16} />
      </div>
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{note}</small>
    </Card>
  );
}

export function Dashboard({ profile }: { profile: UserProfile }) {
  const router = useRouter();
  const [courses, setCourses] = useState<Course[]>([]);
  const [activities, setActivities] = useState<RecentActivity[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [dialog, setDialog] = useState<"create" | "join" | null>(null);
  const [courseName, setCourseName] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [createdCourse, setCreatedCourse] = useState<CreatedCourse | null>(
    null,
  );
  const dismissNotice = useCallback(() => setNotice(""), []);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await apiFetch<DashboardData>("/courses");
      setCourses(data.courses);
      setActivities(data.recentActivities);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Unable to load your courses",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const filteredCourses = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return courses.filter((course) =>
      course.name.toLocaleLowerCase().includes(query),
    );
  }, [courses, search]);

  const teams = courses.flatMap((course) => course.teams);
  const teamMembers = courses.reduce(
    (total, course) =>
      total + course.teams.reduce((sum, team) => sum + team.memberCount, 0),
    0,
  );
  const boardTaskCount = teams.reduce(
    (total, team) => total + team.taskCount,
    0,
  );
  const canCreateCourse = profile.role !== "STUDENT";

  async function createCourse(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError("");
    setNotice("");
    setCreatedCourse(null);
    try {
      const course = await apiFetch<CreatedCourse>("/courses", {
        method: "POST",
        body: JSON.stringify({ name: courseName.trim() }),
      });
      setCreatedCourse(course);
      setCourseName("");
      setDialog(null);
      setNotice(
        `Course “${course.name}” is ready. Share its join code with students.`,
      );
      await loadDashboard();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Unable to create the course",
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function joinCourse(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError("");
    setNotice("");
    try {
      const result = await apiFetch<{ courseId: string; name: string }>(
        "/courses/join",
        {
          method: "POST",
          body: JSON.stringify({ joinCode: joinCode.trim() }),
        },
      );
      await loadDashboard();
      router.push(`/courses/${encodeURIComponent(result.courseId)}/global`);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Unable to join the course",
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function signOut() {
    setError("");
    try {
      await apiFetch<void>("/auth/logout", { method: "POST" });
      window.location.assign("/");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to sign out");
    }
  }

  async function copyJoinCode(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setNotice("Join code copied to your clipboard.");
    } catch {
      setNotice(`Join code: ${code}`);
    }
  }

  return (
    <DashboardShell
      profile={profile}
      courses={courses}
      activities={activities}
      activityLoading={loading}
      onSignOut={() => void signOut()}
    >
      <div className="dashboardContent" id="dashboard">
        <section className="dashboardWelcome">
          <div>
            <span className="sectionEyebrow">Your workspace</span>
            <h1>
              Welcome back, {profile.name.split(/\s+/)[0]}
              <span className="welcomePeriod">.</span>
            </h1>
            <p>
              Pick up where your team left off, or start a new course project.
            </p>
          </div>
          <div className="dashboardActions">
            {canCreateCourse && (
              <Button
                className="dashboardActionButton"
                onClick={() => setDialog("create")}
              >
                <Icon name="plus" size={16} />
                Create course
              </Button>
            )}
            <Button
              variant="secondary"
              className="dashboardActionButton"
              onClick={() => setDialog("join")}
            >
              <Icon name="arrowUpRight" size={15} />
              Join with code
            </Button>
          </div>
        </section>

        {error && (
          <Notice variant="error" className="dashboardAlert">
            {error}
          </Notice>
        )}
        {notice && <Toast message={notice} onDismiss={dismissNotice} />}

        <section
          className="dashboardStats"
          aria-label="Your workspace statistics"
        >
          <StatCard
            label="Courses"
            value={courses.length}
            note="Courses you can access"
            tone="statIndigo"
          />
          <StatCard
            label="Project teams"
            value={teams.length}
            note="Across your courses"
            tone="statViolet"
          />
          <StatCard
            label="Team memberships"
            value={teamMembers}
            note="Collaborator seats"
            tone="statGreen"
          />
          <StatCard
            label="Board tasks"
            value={boardTaskCount}
            note="Total items; pending status isn’t tracked"
            tone="statBlue"
          />
        </section>

        {createdCourse && (
          <Card as="section" className="createdCourseBanner" role="status">
            <div className="createdCourseIcon" aria-hidden="true">
              ✓
            </div>
            <div>
              <strong>{createdCourse.name} created</strong>
              <span>
                Students can join with code <b>{createdCourse.joinCode}</b>
              </span>
            </div>
            <Button
              variant="secondary"
              onClick={() => void copyJoinCode(createdCourse.joinCode)}
            >
              Copy code
            </Button>
          </Card>
        )}

        <div className="dashboardColumns">
          <section className="dashboardPanel coursesPanel" id="courses">
            <div className="dashboardPanelHeader">
              <div>
                <span className="sectionEyebrow">Stay in sync</span>
                <h2>Your courses</h2>
                <p>Course spaces and project teams you can access.</p>
              </div>
              <label className="courseSearch">
                <span className="visuallyHidden">Search courses</span>
                <Icon name="search" size={15} />
                <TextInput
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search courses"
                />
              </label>
            </div>

            {loading ? (
              <div className="courseCardGrid" aria-label="Loading courses">
                {[0, 1].map((item) => (
                  <Skeleton className="courseSkeleton" key={item} />
                ))}
              </div>
            ) : filteredCourses.length ? (
              <div className="courseCardGrid">
                {filteredCourses.map((course, index) => {
                  const joinCode = course.joinCode;
                  return (
                    <Card as="article" className="courseCard" key={course.id}>
                      <div className="courseCardAccent" aria-hidden="true">
                        <span>{String(index + 1).padStart(2, "0")}</span>
                        <i />
                      </div>
                      <div className="courseCardBody">
                        <div className="courseCardMeta">
                          <span
                            className={`courseStatus${course.teams.length ? " hasTeams" : ""}`}
                          >
                            <i />
                            {course.teams.length
                              ? "Team spaces ready"
                              : "Getting started"}
                          </span>
                          {course.isOwner && (
                            <Badge variant="primary" className="ownerBadge">
                              {profile.role === "ADMIN"
                                ? "Admin access"
                                : "Course owner"}
                            </Badge>
                          )}
                        </div>
                        <h3>{course.name}</h3>
                        <p className="courseCreated">
                          Created {formattedDate(course.createdAt)}
                        </p>
                        <div className="courseMetrics">
                          <span>
                            <strong>{course.memberCount}</strong> members
                          </span>
                          <span>
                            <strong>{course.teams.length}</strong> teams
                          </span>
                        </div>
                        {course.teams.length > 0 && (
                          <div className="courseTeamLinks">
                            {course.teams.slice(0, 3).map((team) => (
                              <Link
                                href={`/courses/${encodeURIComponent(course.id)}/teams/${encodeURIComponent(team.id)}`}
                                key={team.id}
                              >
                                <span className="teamLinkDot" />
                                {team.name}
                                <span aria-hidden="true">↗</span>
                              </Link>
                            ))}
                            {course.teams.length > 3 && (
                              <span className="moreTeams">
                                +{course.teams.length - 3} more teams
                              </span>
                            )}
                          </div>
                        )}
                        <div className="courseCardActions">
                          <Link
                            className="courseOpenLink"
                            href={`/courses/${encodeURIComponent(course.id)}/global`}
                          >
                            Open course <span aria-hidden="true">→</span>
                          </Link>
                          {joinCode && (
                            <button
                              type="button"
                              className="joinCodeButton"
                              onClick={() => void copyJoinCode(joinCode)}
                            >
                              Code · {joinCode}
                            </button>
                          )}
                        </div>
                      </div>
                    </Card>
                  );
                })}
              </div>
            ) : (
              <EmptyState
                className="dashboardEmptyState"
                title={
                  search
                    ? "No matching courses"
                    : "Your next project starts here"
                }
                description={
                  search
                    ? "Try another course name."
                    : canCreateCourse
                      ? "Create a course for your class, or join an existing course with its code."
                      : "Ask your instructor for a course join code to get started."
                }
                icon={
                  <div className="emptyIllustration" aria-hidden="true">
                    <span>PX</span>
                    <i />
                    <i />
                  </div>
                }
                action={
                  !search && (
                    <div className="emptyActions">
                      {canCreateCourse && (
                        <Button onClick={() => setDialog("create")}>
                          Create a course
                        </Button>
                      )}
                      <Button
                        variant="secondary"
                        onClick={() => setDialog("join")}
                      >
                        Join with a code
                      </Button>
                    </div>
                  )
                }
              />
            )}
          </section>

          <aside className="dashboardSideColumn">
            <section className="dashboardPanel activityPanelModern">
              <div className="dashboardPanelHeader compact">
                <div>
                  <span className="sectionEyebrow">From your teams</span>
                  <h2>Recent activity</h2>
                </div>
                <span
                  className="activityPulse"
                  aria-label="Latest recorded activity"
                />
              </div>
              {loading ? (
                <div className="activitySkeleton">
                  {[0, 1, 2].map((item) => (
                    <Skeleton className="activitySkeletonRow" key={item} />
                  ))}
                </div>
              ) : activities.length ? (
                <ol className="recentActivityList">
                  {activities.map((activity) => (
                    <li key={activity.id}>
                      <span
                        className={`activityMarker marker${activity.eventType.replace(/[^a-z]/gi, "")}`}
                        aria-hidden="true"
                      >
                        {activity.eventType === "push"
                          ? "↗"
                          : activity.eventType === "pull_request"
                            ? "⑂"
                            : "•"}
                      </span>
                      <div>
                        <strong>
                          {activity.user?.name ?? "GitHub contributor"}
                        </strong>
                        <p>
                          {activityLabel(activity.eventType)} in{" "}
                          <Link
                            href={`/courses/${encodeURIComponent(activity.team.courseId)}/teams/${encodeURIComponent(activity.team.id)}`}
                          >
                            {activity.team.name}
                          </Link>
                        </p>
                        <span>
                          {activity.courseName} ·{" "}
                          {formattedDate(activity.createdAt)}
                        </span>
                      </div>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="activityEmpty">
                  Activity from connected GitHub repositories will appear here
                  when available.
                </p>
              )}
              <p className="activityDataNote">
                Activity reflects processed GitHub webhook events.
              </p>
            </section>
            <section className="quickStartCard">
              <div className="quickStartGlyph" aria-hidden="true">
                ✦
              </div>
              <span className="sectionEyebrow">Good to know</span>
              <h3>Keep your team moving</h3>
              <p>
                Open a team workspace to plan tasks, attach project files, and
                review contribution signals.
              </p>
              <Link href="/showcase">
                Browse public projects <span aria-hidden="true">→</span>
              </Link>
            </section>
          </aside>
        </div>
        <footer className="dashboardFooter">
          <span>ProjectX</span>
          <span>Build Together. Prove Your Work. Showcase Your Talent.</span>
          <Link href="/showcase">Public showcase</Link>
        </footer>
      </div>

      {dialog === "create" && (
        <Modal
          eyebrow="Course management"
          title="Create a course"
          onClose={() => setDialog(null)}
        >
          <p className="modalLead">
            Set up a shared space for your class. You can share its join code
            once it’s created.
          </p>
          <form
            className="modalForm"
            onSubmit={(event) => void createCourse(event)}
          >
            <label htmlFor="create-course-name">Course name</label>
            <TextInput
              id="create-course-name"
              autoFocus
              maxLength={120}
              value={courseName}
              onChange={(event) => setCourseName(event.target.value)}
              placeholder="e.g. Software Engineering"
              required
            />
            {error && <Notice variant="error">{error}</Notice>}
            <div className="modalActions">
              <Button variant="secondary" onClick={() => setDialog(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={submitting || !courseName.trim()}>
                {submitting ? "Creating…" : "Create course"}
              </Button>
            </div>
          </form>
        </Modal>
      )}
      {dialog === "join" && (
        <Modal
          eyebrow="Course management"
          title="Join a course"
          onClose={() => setDialog(null)}
        >
          <p className="modalLead">
            Enter the join code shared by your instructor.
          </p>
          <form
            className="modalForm"
            onSubmit={(event) => void joinCourse(event)}
          >
            <label htmlFor="course-join-code">Course join code</label>
            <TextInput
              id="course-join-code"
              autoFocus
              autoCapitalize="characters"
              maxLength={40}
              value={joinCode}
              onChange={(event) =>
                setJoinCode(event.target.value.toUpperCase())
              }
              placeholder="e.g. A3F8C0D2B1"
              required
            />
            {error && <Notice variant="error">{error}</Notice>}
            <div className="modalActions">
              <Button variant="secondary" onClick={() => setDialog(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={submitting || !joinCode.trim()}>
                {submitting ? "Joining…" : "Join course"}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </DashboardShell>
  );
}
