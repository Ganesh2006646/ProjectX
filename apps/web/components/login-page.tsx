"use client";

import Link from "next/link";
import { Brand } from "./landing-page";
import { GitHubSignIn } from "./github-sign-in";

export function LoginPage({ returnTo }: { returnTo?: string }) {
  return (
    <main className="authPage">
      <div className="authTopBar">
        <Brand />
        <div className="authTopActions">
          <Link href="/" className="authBackLink">
            Back to home <span aria-hidden="true">↗</span>
          </Link>
        </div>
      </div>
      <section className="authLayout">
        <div className="authStory">
          <span className="sectionEyebrow">Your work, connected</span>
          <h1>
            Build with purpose.
            <br />
            <span>Show what you’ve learned.</span>
          </h1>
          <p>
            Sign in to find your courses, work with your team, and keep your
            project journey moving.
          </p>
          <div className="authStoryPills">
            <span>Course workspace</span>
            <span>GitHub activity</span>
            <span>Fair evaluation</span>
          </div>
          <div className="authMiniBoard" aria-hidden="true">
            <div>
              <i className="miniBoardDot dotBlue" />
              <span>To do</span>
              <b>02</b>
            </div>
            <div>
              <i className="miniBoardDot dotPurple" />
              <span>In progress</span>
              <b>04</b>
            </div>
            <div>
              <i className="miniBoardDot dotGreen" />
              <span>Ready for review</span>
              <b>01</b>
            </div>
          </div>
        </div>
        <div className="authCard">
          <div className="authCardIcon" aria-hidden="true">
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
          </div>
          <span className="sectionEyebrow">Welcome to ProjectX</span>
          <h2>Sign in to continue</h2>
          <p>
            Use your GitHub account to securely access your courses and team
            workspaces.
          </p>
          <GitHubSignIn className="authGitHubButton" returnTo={returnTo} />
          <div className="authDivider">
            <span>Secure sign-in</span>
          </div>
          <ul className="authBenefits">
            <li>
              <span>✓</span> No separate ProjectX password
            </li>
            <li>
              <span>✓</span> GitHub handles your authentication
            </li>
            <li>
              <span>✓</span> Your session stays private and secure
            </li>
            <li>
              <span>✓</span>
              <div>
                Repository permission (<code>repo</code>) is used only to
                verify public/private repository access when linking team
                projects and syncing READMEs
              </div>
            </li>
          </ul>
          <p className="authFootnote">
            You’ll be redirected to GitHub to authorize ProjectX. Your password
            is never shared with this app.
          </p>
        </div>
      </section>
      <footer className="authFooter">
        <span>
          ProjectX · Build Together. Prove Your Work. Showcase Your Talent.
        </span>
        <Link href="/showcase">Explore public projects</Link>
      </footer>
    </main>
  );
}
