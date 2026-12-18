"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { GitHubSignIn } from "./github-sign-in";

type FeatureIconName =
  | "course"
  | "team"
  | "github"
  | "verify"
  | "ai"
  | "faculty"
  | "showcase"
  | "viva";

const features: Array<{
  icon: FeatureIconName;
  title: string;
  description: string;
}> = [
  {
    icon: "course",
    title: "Course management",
    description:
      "Create a course, invite students with a join code, and keep every project in one place.",
  },
  {
    icon: "team",
    title: "Team collaboration",
    description:
      "Plan work on a shared board, assign tasks, and keep project files close to the work.",
  },
  {
    icon: "github",
    title: "GitHub integration",
    description:
      "Connect repository activity and README updates to the team workspace.",
  },
  {
    icon: "verify",
    title: "Contribution signals",
    description:
      "Review code-structure trends and activity evidence alongside the project itself.",
  },
  {
    icon: "ai",
    title: "AI project review",
    description:
      "Compare README claims with repository evidence using the optional Gemini-powered audit.",
  },
  {
    icon: "faculty",
    title: "Faculty evaluation",
    description:
      "Use course rubrics, viva questions, and downloadable evaluation reports.",
  },
  {
    icon: "showcase",
    title: "Public showcase",
    description:
      "Publish a curated project summary for visitors without exposing private team data.",
  },
  {
    icon: "viva",
    title: "Viva preparation",
    description:
      "Generate file-grounded oral-defense questions from a student's authored changes.",
  },
];

const steps = [
  {
    number: "01",
    title: "Sign in with GitHub",
    body: "Use your GitHub account to access your ProjectX workspace.",
  },
  {
    number: "02",
    title: "Create or join a course",
    body: "Faculty create a course; students join with the course code.",
  },
  {
    number: "03",
    title: "Build with your team",
    body: "Organize tasks, connect a repository, and keep your team in sync.",
  },
  {
    number: "04",
    title: "Verify and showcase",
    body: "Review contribution evidence, evaluate fairly, and publish what you choose.",
  },
];

export function Brand({ light = false }: { light?: boolean }) {
  return (
    <Link
      className={`brand ${light ? "brandLight" : ""}`}
      href="/"
      aria-label="ProjectX home"
    >
      <span className="brandSymbol" aria-hidden="true">
        <svg viewBox="0 0 32 32" fill="none">
          <path d="M8 8h7.5a4.5 4.5 0 0 1 0 9H8V8Z" fill="currentColor" />
          <path d="M17 16.5h7v7h-7z" fill="currentColor" opacity=".56" />
          <path
            d="M8 21h5"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinecap="round"
          />
        </svg>
      </span>
      <span>
        Project<span className="brandX">X</span>
      </span>
    </Link>
  );
}

function FeatureIcon({ name }: { name: FeatureIconName }) {
  const paths: Record<FeatureIconName, ReactNode> = {
    course: (
      <>
        <rect x="4" y="5" width="16" height="15" rx="2" />
        <path d="M8 9h8M8 13h5M8 23h12" />
      </>
    ),
    team: (
      <>
        <circle cx="9" cy="8" r="3" />
        <circle cx="19" cy="9" r="2.5" />
        <path d="M3.5 20a5.5 5.5 0 0 1 11 0M16 15a4.5 4.5 0 0 1 4.5 4.5" />
      </>
    ),
    github: (
      <>
        <path d="m8 7-5 5 5 5M16 7l5 5-5 5M14 4l-4 16" />
      </>
    ),
    verify: (
      <>
        <path d="m12 3 8 3v5c0 5-3.4 8.3-8 10-4.6-1.7-8-5-8-10V6l8-3Z" />
        <path d="m8.5 11.5 2.2 2.2 4.8-4.8" />
      </>
    ),
    ai: (
      <>
        <path d="m12 3 1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7L12 3ZM19 16l.9 2.1L22 19l-2.1.9L19 22l-.9-2.1L16 19l2.1-.9L19 16Z" />
      </>
    ),
    faculty: (
      <>
        <rect x="5" y="4" width="14" height="17" rx="2" />
        <path d="M9 8h6M9 12h6M9 16h3M19 8h2v13" />
      </>
    ),
    showcase: (
      <>
        <path d="m12 3 9 5-9 5-9-5 9-5Z" />
        <path d="m3 12 9 5 9-5M3 16l9 5 9-5" />
      </>
    ),
    viva: (
      <>
        <path d="M5 5h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-7l-5 3v-3H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z" />
        <path d="M9 10h6M9 14h3" />
      </>
    ),
  };
  return (
    <span className="featureIcon" aria-hidden="true">
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {paths[name]}
      </svg>
    </span>
  );
}

export function LandingPage({ notice }: { notice?: string }) {
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <main className="marketingPage">
      <header className="marketingNav">
        <Brand />
        <button
          type="button"
          className="mobileMenuButton"
          aria-label={menuOpen ? "Close navigation" : "Open navigation"}
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((open) => !open)}
        >
          <span />
          <span />
        </button>
        <nav
          className={`marketingNavLinks${menuOpen ? " isOpen" : ""}`}
          aria-label="Main navigation"
        >
          <a href="#home" onClick={() => setMenuOpen(false)}>
            Home
          </a>
          <a href="#features" onClick={() => setMenuOpen(false)}>
            Features
          </a>
          <a href="#how-it-works" onClick={() => setMenuOpen(false)}>
            How it works
          </a>
          <a href="#about" onClick={() => setMenuOpen(false)}>
            About
          </a>
          <Link className="navSignIn" href="/login">
            Sign in <span aria-hidden="true">↗</span>
          </Link>
        </nav>
      </header>

      {notice && (
        <p className="landingNotice" role="status">
          {notice}
        </p>
      )}

      <section className="heroSection" id="home">
        <div className="heroCopy">
          <span className="heroEyebrow">
            <span className="eyebrowPulse" /> A better way to build in class
          </span>
          <h1>
            Build Together.
            <br />
            <span>Prove Your Work.</span>
            <br />
            Showcase Your Talent.
          </h1>
          <p>
            One workspace for courses, teams, and code. ProjectX helps students
            collaborate, gives faculty real evidence to review, and lets teams
            share their best work.
          </p>
          <div className="heroActions">
            <GitHubSignIn className="heroPrimaryAction" />
            <a className="heroSecondaryAction" href="#features">
              Explore features <span aria-hidden="true">↓</span>
            </a>
          </div>
          <div className="heroTrustLine">
            <span className="trustDots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            Built for learning teams, guided by real work
          </div>
        </div>

        <div
          className="heroArtwork"
          role="img"
          aria-label="Illustration of a team planning and reviewing a code project"
        >
          <div className="artOrbit artOrbitOne" />
          <div className="artOrbit artOrbitTwo" />
          <div className="artGlow" />
          <div className="artWindow">
            <div className="artWindowBar">
              <span />
              <span />
              <span />
              <b>team-workspace.ts</b>
              <i>•••</i>
            </div>
            <div className="artCode">
              <span className="codeLine">
                <i>01</i>
                <span>
                  <b>const</b> project = <em>await</em> course.build();
                </span>
              </span>
              <span className="codeLine">
                <i>02</i>
                <span>
                  <b>const</b> team = project.collaborate();
                </span>
              </span>
              <span className="codeLine">
                <i>03</i>
                <span>
                  <b>return</b> <strong>evidence</strong>.ship();
                </span>
              </span>
              <span className="codeLine">
                <i>04</i>
              </span>
            </div>
            <div className="artWindowFooter">
              <span className="tinyCheck">✓</span> Evidence linked to work{" "}
              <span>Ready</span>
            </div>
          </div>
          <div className="artMetaRow">
            <div className="artTeamCard">
              <div className="artAvatars">
                <span>A</span>
                <span>M</span>
                <span>J</span>
                <b>+2</b>
              </div>
              <div>
                <strong>Team sync</strong>
                <small>Shared workspace</small>
              </div>
              <span className="artOnline">
                <i /> Live
              </span>
            </div>
            <div className="artProgressCard">
              <div className="artProgressTop">
                <span>Project progress</span>
                <b>Milestones</b>
              </div>
              <div className="artProgressTrack">
                <i />
              </div>
              <small>Evidence-backed milestones</small>
            </div>
          </div>
        </div>
      </section>

      <section className="featureSection" id="features">
        <div className="sectionHeading">
          <span className="sectionEyebrow">Everything in one place</span>
          <h2>
            Make the work visible.
            <br />
            <span>Make collaboration count.</span>
          </h2>
          <p>
            From the first course invite to the final project review, keep the
            whole learning journey connected.
          </p>
        </div>
        <div className="featureGrid">
          {features.map((feature) => (
            <article className="featureCard" key={feature.title}>
              <div className="featureCardTop">
                <FeatureIcon name={feature.icon} />
              </div>
              <h3>{feature.title}</h3>
              <p>{feature.description}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="stepsSection" id="how-it-works">
        <div className="sectionHeading">
          <span className="sectionEyebrow">Simple by design</span>
          <h2>
            From course code
            <br />
            <span>to project showcase.</span>
          </h2>
          <p>
            A clear path that helps students focus on making and faculty focus
            on meaningful feedback.
          </p>
        </div>
        <ol className="stepsGrid">
          {steps.map((step) => (
            <li className="stepCard" key={step.number}>
              <span className="stepNumber">{step.number}</span>
              <div className="stepConnector" aria-hidden="true" />
              <h3>{step.title}</h3>
              <p>{step.body}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="aboutSection" id="about">
        <div className="aboutMark" aria-hidden="true">
          <span>PX</span>
          <i />
          <i />
          <i />
        </div>
        <div>
          <span className="sectionEyebrow">Why ProjectX</span>
          <h2>
            Better collaboration.
            <br />
            <span>Clearer evidence.</span>
          </h2>
          <p>
            ProjectX brings course coordination, team planning, GitHub activity,
            and thoughtful evaluation into one shared workflow—so teams can show
            how a project came together, not just what it looks like at the end.
          </p>
          <Link className="textLink" href="/showcase">
            Explore public projects <span aria-hidden="true">→</span>
          </Link>
        </div>
      </section>

      <footer className="marketingFooter">
        <div className="footerMain">
          <div className="footerBrandBlock">
            <Brand />
            <p>
              Build Together. Prove Your Work.
              <br />
              Showcase Your Talent.
            </p>
          </div>
          <div className="footerLinks">
            <div>
              <strong>Explore</strong>
              <a href="#about">About ProjectX</a>
              <a href="#features">Features</a>
              <a href="#how-it-works">How it works</a>
            </div>
            <div>
              <strong>Platform</strong>
              <Link href="/showcase">Public showcase</Link>
              <Link href="/login">Sign in</Link>
              <a href="https://github.com" target="_blank" rel="noreferrer">
                GitHub
              </a>
            </div>
            <div>
              <strong>Get help</strong>
              <span>
                Contact your course administrator for access and support.
              </span>
              <a
                href="https://docs.github.com"
                target="_blank"
                rel="noreferrer"
              >
                GitHub documentation
              </a>
            </div>
          </div>
        </div>
        <div className="footerBottom">
          <span>© {new Date().getFullYear()} ProjectX</span>
          <span>Made for teams that learn by building.</span>
        </div>
      </footer>
    </main>
  );
}
