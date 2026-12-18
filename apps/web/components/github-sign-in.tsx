"use client";

import { useState } from "react";

const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export function GitHubSignIn({ className = "", returnTo }: { className?: string; returnTo?: string }) {
  const [connecting, setConnecting] = useState(false);

  return (
    <a
      className={`githubButton ${className}`.trim()}
      href={`${apiUrl}/auth/github${returnTo ? `?returnTo=${encodeURIComponent(returnTo)}` : ""}`}
      aria-busy={connecting}
      onClick={() => setConnecting(true)}
    >
      <svg aria-hidden="true" viewBox="0 0 24 24" className="githubIcon">
        <path
          fill="currentColor"
          d="M12 .9a11.2 11.2 0 0 0-3.54 21.83c.56.1.76-.24.76-.54v-2.1c-3.1.67-3.76-1.32-3.76-1.32-.5-1.3-1.24-1.65-1.24-1.65-1.01-.7.08-.69.08-.69 1.12.08 1.72 1.15 1.72 1.15 1 .1.5 2.67 4.93 1.9.1-.73.39-1.22.7-1.5-2.48-.28-5.09-1.24-5.09-5.54 0-1.23.44-2.24 1.15-3.03-.12-.28-.5-1.43.11-2.98 0 0 .94-.3 3.08 1.16a10.7 10.7 0 0 1 5.61 0c2.14-1.46 3.08-1.16 3.08-1.16.61 1.55.23 2.7.11 2.98.72.79 1.15 1.8 1.15 3.03 0 4.31-2.61 5.26-5.1 5.54.4.35.75 1.03.75 2.08v3.08c0 .3.2.65.77.54A11.2 11.2 0 0 0 12 .9Z"
        />
      </svg>
      {connecting ? "Connecting to GitHub…" : "Continue with GitHub"}
      {connecting && <span className="buttonSpinner" aria-hidden="true" />}
    </a>
  );
}
