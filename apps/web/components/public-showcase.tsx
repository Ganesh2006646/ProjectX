"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { apiFetch } from "../lib/api";
import { Brand } from "./landing-page";
import { ThemeToggle } from "./theme-toggle";

type PublicStats = {
  memberCount?: number;
  taskCount?: number;
  contributionCount?: number;
  completionPercent?: number;
  completedTasks?: number;
  totalTasks?: number;
};

type ShowcaseTeam = {
  id?: string;
  teamId?: string;
  name?: string;
  title?: string;
  summary?: string;
  description?: string;
  courseName?: string;
  tags?: string[];
  demoUrl?: string | null;
  stats?: PublicStats | null;
  memberCount?: number;
  taskCount?: number;
  contributionCount?: number;
};

function teamIdOf(team: ShowcaseTeam): string {
  return team.teamId ?? team.id ?? "";
}

function teamTitle(team: ShowcaseTeam): string {
  return team.title ?? team.name ?? "Student project";
}

function teamSummary(team: ShowcaseTeam): string {
  return team.summary ?? team.description ?? "A project shared by its team.";
}

function safeExternalUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

function getPublicStats(team: ShowcaseTeam): Array<[string, number]> {
  const stats = team.stats ?? {};
  const members = stats.memberCount ?? team.memberCount;
  const tasks = stats.taskCount ?? stats.totalTasks ?? team.taskCount;
  const contributions = stats.contributionCount ?? team.contributionCount;
  const completion = stats.completionPercent;
  const result: Array<[string, number]> = [];
  if (typeof members === "number" && Number.isFinite(members))
    result.push(["team members", members]);
  if (typeof tasks === "number" && Number.isFinite(tasks))
    result.push(["board tasks", tasks]);
  if (typeof contributions === "number" && Number.isFinite(contributions))
    result.push(["contributions", contributions]);
  if (typeof completion === "number" && Number.isFinite(completion))
    result.push(["completion", Math.round(completion)]);
  else if (
    typeof stats.totalTasks === "number" &&
    stats.totalTasks > 0 &&
    typeof stats.completedTasks === "number"
  ) {
    result.push([
      "completion",
      Math.round((stats.completedTasks / stats.totalTasks) * 100),
    ]);
  }
  return result;
}

function unwrapTeam(value: unknown): ShowcaseTeam | null {
  if (!value || typeof value !== "object") return null;
  const root = value as { team?: unknown };
  const candidate =
    root.team && typeof root.team === "object" ? root.team : value;
  return candidate as ShowcaseTeam;
}

export function PublicShowcase() {
  const [teams, setTeams] = useState<ShowcaseTeam[]>([]);
  const [query, setQuery] = useState("");
  const [selectedTag, setSelectedTag] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    const loadShowcase = () => {
      apiFetch<{ teams?: ShowcaseTeam[] } | ShowcaseTeam[]>(
        "/public/showcase",
        {},
        { credentials: "omit" },
      )
        .then((result) => {
          const items = Array.isArray(result) ? result : (result.teams ?? []);
          if (active) {
            setTeams(items);
            setError("");
          }
        })
        .catch((cause: unknown) => {
          if (active)
            setError(
              cause instanceof Error
                ? cause.message
                : "Unable to load public projects",
            );
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    };
    const handleRefresh = () => {
      if (document.visibilityState === "visible") {
        loadShowcase();
      }
    };
    loadShowcase();
    window.addEventListener("focus", loadShowcase);
    document.addEventListener("visibilitychange", handleRefresh);
    return () => {
      active = false;
      window.removeEventListener("focus", loadShowcase);
      document.removeEventListener("visibilitychange", handleRefresh);
    };
  }, []);

  const tags = useMemo(
    () => Array.from(new Set(teams.flatMap((team) => team.tags ?? []))).sort(),
    [teams],
  );
  const filteredTeams = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase();
    return teams.filter((team) => {
      const matchesTag =
        !selectedTag || (team.tags ?? []).includes(selectedTag);
      const haystack =
        `${teamTitle(team)} ${teamSummary(team)} ${(team.tags ?? []).join(" ")}`.toLocaleLowerCase();
      return matchesTag && (!normalized || haystack.includes(normalized));
    });
  }, [teams, query, selectedTag]);

  return (
    <main className="showcasePage">
      <header className="showcaseHero">
        <div className="showcaseNav">
          <Brand />
          <div className="showcaseNavActions">
            <ThemeToggle />
            <Link href="/">Home</Link>
            <Link href="/login">Sign in</Link>
          </div>
        </div>
        <div className="pageEyebrow">Open gallery</div>
        <h1>Student project showcase</h1>
        <p>
          Explore projects teams have chosen to share publicly, and discover how
          they brought their ideas to life.
        </p>
        <div className="showcaseFilters">
          <label>
            <span className="visuallyHidden">Search projects</span>
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search projects or tags"
            />
          </label>
          <label>
            <span className="visuallyHidden">Filter by tag</span>
            <select
              value={selectedTag}
              onChange={(event) => setSelectedTag(event.target.value)}
            >
              <option value="">All tags</option>
              {tags.map((tag) => (
                <option value={tag} key={tag}>
                  {tag}
                </option>
              ))}
            </select>
          </label>
        </div>
      </header>
      <section className="showcaseResults" aria-live="polite">
        {loading && <p className="mutedText">Loading public projects…</p>}
        {error && (
          <p className="errorMessage" role="alert">
            {error}
          </p>
        )}
        {!loading && !error && !filteredTeams.length && (
          <p className="emptyState">No public projects match your search.</p>
        )}
        <div className="showcaseGrid">
          {filteredTeams.map((team, index) => {
            const id = teamIdOf(team);
            const demoUrl = safeExternalUrl(team.demoUrl);
            return (
              <article className="showcaseCard" key={id || index}>
                <div className="showcaseCardTop">
                  <span className="publicPill">Public project</span>
                  {team.tags?.length ? (
                    <span className="showcaseTag">{team.tags[0]}</span>
                  ) : null}
                </div>
                {team.courseName && (
                  <span className="showcaseCourseLabel">{team.courseName}</span>
                )}
                <h2>{teamTitle(team)}</h2>
                <p>{teamSummary(team)}</p>
                {getPublicStats(team).length > 0 && (
                  <ul className="publicStats">
                    {getPublicStats(team).map(([label, value]) => (
                      <li key={label}>
                        <strong>
                          {value}
                          {label === "completion" ? "%" : ""}
                        </strong>
                        <span>{label}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {team.tags && team.tags.length > 0 && (
                  <div className="showcaseTags">
                    {team.tags.map((tag) => (
                      <span key={tag}>{tag}</span>
                    ))}
                  </div>
                )}
                <div className="showcaseCardActions">
                  {id && (
                    <Link
                      className="primaryButton"
                      href={`/showcase/${encodeURIComponent(id)}`}
                    >
                      View project
                    </Link>
                  )}
                  {demoUrl && (
                    <a
                      className="secondaryButton"
                      href={demoUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Open demo
                    </a>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </main>
  );
}

export function PublicShowcaseDetail({ teamId }: { teamId: string }) {
  const [team, setTeam] = useState<ShowcaseTeam | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    const loadDetail = () => {
      apiFetch<unknown>(
        `/public/showcase/${encodeURIComponent(teamId)}`,
        {},
        { credentials: "omit" },
      )
        .then((result) => {
          if (active) {
            setTeam(unwrapTeam(result));
            setError("");
          }
        })
        .catch((cause: unknown) => {
          if (active)
            setError(
              cause instanceof Error
                ? cause.message
                : "Unable to load this public project",
            );
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    };
    const handleRefresh = () => {
      if (document.visibilityState === "visible") {
        loadDetail();
      }
    };
    loadDetail();
    window.addEventListener("focus", loadDetail);
    document.addEventListener("visibilitychange", handleRefresh);
    return () => {
      active = false;
      window.removeEventListener("focus", loadDetail);
      document.removeEventListener("visibilitychange", handleRefresh);
    };
  }, [teamId]);

  const demoUrl = safeExternalUrl(team?.demoUrl);

  return (
    <main className="showcasePage">
      <div className="showcaseDetailPage">
        <header className="showcaseDetailNav">
          <Brand />
          <div className="showcaseDetailActions">
            <ThemeToggle />
            <Link className="showcaseBrand" href="/showcase">
              ← All projects
            </Link>
          </div>
        </header>
        {loading && <p className="mutedText">Loading project…</p>}
        {error && (
          <p className="errorMessage" role="alert">
            {error}
          </p>
        )}
        {!loading && !error && !team && (
          <p className="emptyState">
            This project is not available in the public showcase.
          </p>
        )}
        {team && (
          <article className="showcaseDetail">
            <div className="pageEyebrow">Public project</div>
            {team.courseName && (
              <span className="showcaseCourseLabel">{team.courseName}</span>
            )}
            <h1>{teamTitle(team)}</h1>
            <p className="showcaseSummary">{teamSummary(team)}</p>
            {team.tags?.length ? (
              <div className="showcaseTags">
                {team.tags.map((tag) => (
                  <span key={tag}>{tag}</span>
                ))}
              </div>
            ) : null}
            {getPublicStats(team).length > 0 && (
              <ul className="publicStats detailStats">
                {getPublicStats(team).map(([label, value]) => (
                  <li key={label}>
                    <strong>
                      {value}
                      {label === "completion" ? "%" : ""}
                    </strong>
                    <span>{label}</span>
                  </li>
                ))}
              </ul>
            )}
            {demoUrl && (
              <a
                className="primaryButton"
                href={demoUrl}
                target="_blank"
                rel="noreferrer"
              >
                Try the demo
              </a>
            )}
            <p className="publicDataNote">
              Only public project details and aggregate counts are shown.
              Repository URLs, technology stacks, and private team information
              are not exposed by the current API.
            </p>
          </article>
        )}
      </div>
    </main>
  );
}
