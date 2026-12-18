"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Icon, type IconName } from "./icons";
import { Brand } from "./landing-page";
import { ThemeToggle } from "./theme-toggle";
import { Badge, Button, Card, EmptyState } from "./ui";

type UserProfile = {
  id: string;
  name: string;
  role: "ADMIN" | "FACULTY" | "INSTRUCTOR" | "STUDENT";
};

type Course = {
  id: string;
  name: string;
  isOwner: boolean;
  canEvaluate?: boolean;
  teams: Array<{ id: string; name: string }>;
};

type Activity = {
  id: string;
  eventType: string;
  createdAt: string;
  user: { id: string; name: string } | null;
  team: { id: string; name: string; courseId: string };
  courseName: string;
};

type NavEntry = {
  label: string;
  icon: IconName;
  href?: string;
  onClick?: () => void;
  disabled?: boolean;
  active?: boolean;
};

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

function shortDate(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
  }).format(new Date(value));
}

export function DashboardShell({
  profile,
  courses,
  activities,
  activityLoading,
  onSignOut,
  children,
}: {
  profile: UserProfile;
  courses: Course[];
  activities: Activity[];
  activityLoading: boolean;
  onSignOut: () => void;
  children: ReactNode;
}) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const allTeams = courses.flatMap((course) =>
    course.teams.map((team) => ({ ...team, courseId: course.id })),
  );
  const firstTeam = allTeams[0];
  const canUseFacultyTools = profile.role !== "STUDENT";
  const facultyCourse = canUseFacultyTools
    ? courses.find((course) => course.isOwner || course.canEvaluate)
    : undefined;

  const mainEntries: NavEntry[] = [
    { label: "Overview", icon: "overview", href: "/#dashboard", active: true },
    { label: "Courses", icon: "courses", href: "/#courses" },
    {
      label: "Teams",
      icon: "teams",
      href: firstTeam
        ? `/courses/${encodeURIComponent(firstTeam.courseId)}/global`
        : "/#courses",
    },
    {
      label: "Projects",
      icon: "projects",
      href: firstTeam
        ? `/courses/${encodeURIComponent(firstTeam.courseId)}/teams/${encodeURIComponent(firstTeam.id)}`
        : "/#courses",
    },
    { label: "Showcase", icon: "showcase", href: "/showcase" },
  ];

  function closeOverlays() {
    setSidebarOpen(false);
    setNotificationsOpen(false);
    setProfileOpen(false);
    setAiOpen(false);
  }

  function renderNavEntry(entry: NavEntry) {
    const className = `sidebarNavItem${entry.active ? " isActive" : ""}${entry.disabled ? " isDisabled" : ""}`;
    const content = (
      <>
        <Icon name={entry.icon} size={17} />
        <span>{entry.label}</span>
      </>
    );
    if (entry.onClick) {
      return (
        <button
          type="button"
          className={className}
          key={entry.label}
          onClick={entry.onClick}
          aria-disabled={entry.disabled || undefined}
        >
          {content}
        </button>
      );
    }
    return (
      <Link
        href={entry.href ?? "/"}
        className={className}
        key={entry.label}
        aria-current={entry.active ? "page" : undefined}
        aria-disabled={entry.disabled || undefined}
        onClick={(event) => {
          if (entry.disabled) event.preventDefault();
          closeOverlays();
        }}
      >
        {content}
      </Link>
    );
  }

  return (
    <main className="dashboardPage">
      {sidebarOpen && (
        <button
          type="button"
          className="sidebarBackdrop"
          aria-label="Close navigation"
          onClick={() => setSidebarOpen(false)}
        />
      )}
      <div className="dashboardAppShell">
        <aside
          className={`dashboardSidebar${sidebarOpen ? " isOpen" : ""}`}
          aria-label="Main sidebar"
        >
          <div className="sidebarBrandRow">
            <Brand />
            <button
              type="button"
              className="sidebarCloseButton"
              aria-label="Close navigation"
              onClick={() => setSidebarOpen(false)}
            >
              <Icon name="close" size={17} />
            </button>
          </div>

          <div className="sidebarWorkspace">
            <span className="sidebarWorkspaceIcon">
              {initials(profile.name)}
            </span>
            <span className="sidebarWorkspaceText">
              <strong>My workspace</strong>
              <small>{profile.role.toLowerCase()} account</small>
            </span>
            <Icon
              name="chevron"
              size={14}
              className="sidebarWorkspaceChevron"
            />
          </div>

          <nav className="sidebarNavigation" aria-label="Workspace navigation">
            <span className="sidebarGroupLabel">Workspace</span>
            {mainEntries.map(renderNavEntry)}
            {canUseFacultyTools && (
              <>
                <span className="sidebarGroupLabel sidebarGroupSpaced">
                  Tools
                </span>
                {renderNavEntry({
                  label: "AI Tools",
                  icon: "sparkles",
                  onClick: () => {
                    setAiOpen(true);
                    setSidebarOpen(false);
                  },
                })}
                {facultyCourse &&
                  renderNavEntry({
                    label: "Faculty Console",
                    icon: "faculty",
                    href: `/courses/${encodeURIComponent(facultyCourse.id)}/evaluate`,
                  })}
              </>
            )}
          </nav>

          <div className="sidebarBottom">
            {canUseFacultyTools && (
              <div className="sidebarHint">
                <span className="sidebarHintIcon">
                  <Icon name="sparkles" size={15} />
                </span>
                <div>
                  <strong>Need a hand?</strong>
                  <small>Explore your AI tools</small>
                </div>
                <button
                  type="button"
                  aria-label="Open AI tools"
                  onClick={() => setAiOpen(true)}
                >
                  <Icon name="chevron" size={15} />
                </button>
              </div>
            )}
            <div className="sidebarFooter">
              <span className="sidebarOnlineDot" /> ProjectX workspace
            </div>
          </div>
        </aside>

        <div className="dashboardMain">
          <header className="appTopbar">
            <div className="topbarLeading">
              <button
                type="button"
                className="mobileSidebarButton"
                aria-label="Open navigation"
                onClick={() => setSidebarOpen(true)}
              >
                <Icon name="menu" size={19} />
              </button>
              <div className="topbarBreadcrumb">
                <span>Workspace</span>
                <b>/</b>
                <strong>Overview</strong>
              </div>
            </div>
            <div className="topbarActions">
              <ThemeToggle />
              <div className="topbarPopoverAnchor">
                <Button
                  variant="ghost"
                  className={`topbarIconButton${notificationsOpen ? " isOpen" : ""}`}
                  aria-label={`Notifications${activities.length ? `, ${activities.length} recent updates` : ""}`}
                  aria-expanded={notificationsOpen}
                  onClick={() => {
                    setNotificationsOpen((open) => !open);
                    setProfileOpen(false);
                  }}
                >
                  <Icon name="bell" size={18} />
                  {activities.length > 0 && (
                    <span className="notificationCount">
                      {activities.length > 9 ? "9+" : activities.length}
                    </span>
                  )}
                </Button>
                {notificationsOpen && (
                  <Card
                    className="topbarPopover notificationsPopover"
                    as="section"
                  >
                    <div className="popoverHeader">
                      <div>
                        <strong>Recent updates</strong>
                        <span>GitHub activity from your teams</span>
                      </div>
                      <Badge variant="neutral">{activities.length}</Badge>
                    </div>
                    {activityLoading ? (
                      <div className="popoverLoading">
                        <i />
                        <i />
                        <i />
                      </div>
                    ) : activities.length ? (
                      <ul className="notificationList">
                        {activities.slice(0, 6).map((activity) => (
                          <li key={activity.id}>
                            <span className="notificationIcon">
                              <Icon
                                name={
                                  activity.eventType === "push"
                                    ? "projects"
                                    : "teams"
                                }
                                size={14}
                              />
                            </span>
                            <div>
                              <strong>
                                {activity.user?.name ?? "GitHub contributor"}
                              </strong>
                              <p>
                                {activityLabel(activity.eventType)} in{" "}
                                {activity.team.name}
                              </p>
                              <small>
                                {activity.courseName} ·{" "}
                                {shortDate(activity.createdAt)}
                              </small>
                            </div>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <EmptyState
                        title="No recent updates"
                        description="Processed GitHub activity will appear here."
                      />
                    )}
                  </Card>
                )}
              </div>
              <div className="topbarPopoverAnchor">
                <Button
                  variant="ghost"
                  className={`profileMenuTrigger${profileOpen ? " isOpen" : ""}`}
                  aria-expanded={profileOpen}
                  aria-label={`Open ${profile.name} profile menu`}
                  onClick={() => {
                    setProfileOpen((open) => !open);
                    setNotificationsOpen(false);
                  }}
                >
                  <span className="profileAvatar">
                    {initials(profile.name)}
                  </span>
                  <span className="profileTriggerText">
                    <strong>{profile.name}</strong>
                    <small>{profile.role.toLowerCase()}</small>
                  </span>
                  <Icon name="chevron" size={14} />
                </Button>
                {profileOpen && (
                  <Card className="topbarPopover profilePopover" as="section">
                    <div className="profileMenuSummary">
                      <span className="profileAvatar">
                        {initials(profile.name)}
                      </span>
                      <div>
                        <strong>{profile.name}</strong>
                        <small>
                          {profile.role.toLowerCase()} · GitHub account
                        </small>
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      className="profileSignOut"
                      onClick={onSignOut}
                    >
                      <Icon name="logout" size={16} />
                      Sign out
                    </Button>
                  </Card>
                )}
              </div>
            </div>
          </header>

          <div
            className="dashboardRouteContent"
            onClick={() => {
              if (notificationsOpen) setNotificationsOpen(false);
              if (profileOpen) setProfileOpen(false);
            }}
          >
            {children}
          </div>
        </div>
      </div>

      {canUseFacultyTools && aiOpen && (
        <div
          className="aiToolsOverlay"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setAiOpen(false);
          }}
        >
          <Card
            className="aiToolsDialog"
            as="section"
            aria-label="ProjectX AI tools"
            role="dialog"
            aria-modal="true"
          >
            <div className="aiToolsHeader">
              <div className="aiToolsHeadingIcon">
                <Icon name="sparkles" size={19} />
              </div>
              <div>
                <span className="sectionEyebrow">ProjectX tools</span>
                <h2>AI tools</h2>
              </div>
              <Button
                variant="ghost"
                className="pxModalClose"
                aria-label="Close AI tools"
                onClick={() => setAiOpen(false)}
              >
                <Icon name="close" size={17} />
              </Button>
            </div>
            <p className="aiToolsIntro">
              Faculty can use AI-assisted project review tools in the existing
              course evaluation console.
            </p>
            <div className="aiToolCards">
              <article>
                <span>
                  <Icon name="search" size={16} />
                </span>
                <div>
                  <strong>Vaporware audit</strong>
                  <p>Compare README claims with project evidence.</p>
                </div>
              </article>
              <article>
                <span>
                  <Icon name="sparkles" size={16} />
                </span>
                <div>
                  <strong>Viva questions</strong>
                  <p>Generate file-grounded questions for a team member.</p>
                </div>
              </article>
            </div>
            {canUseFacultyTools && facultyCourse ? (
              <Link
                className="primaryButton aiToolsOpenLink"
                href={`/courses/${encodeURIComponent(facultyCourse.id)}/evaluate`}
                onClick={() => setAiOpen(false)}
              >
                Open faculty evaluation console{" "}
                <Icon name="projects" size={15} />
              </Link>
            ) : (
              <p className="aiToolsPermission">
                These tools are available to course faculty. Ask your instructor
                to run an audit or generate viva questions.
              </p>
            )}
            <p className="aiToolsFootnote">
              ProjectX doesn’t provide a general-purpose AI chat endpoint.
            </p>
          </Card>
        </div>
      )}
    </main>
  );
}
