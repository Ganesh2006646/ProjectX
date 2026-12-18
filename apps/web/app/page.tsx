"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "../lib/api";
import { Dashboard } from "../components/dashboard";
import { LandingPage } from "../components/landing-page";

type UserProfile = {
  id: string;
  name: string;
  email: string;
  role: "ADMIN" | "FACULTY" | "INSTRUCTOR" | "STUDENT";
};

export default function Home() {
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [sessionChecked, setSessionChecked] = useState(false);
  const [connectionNotice, setConnectionNotice] = useState("");

  useEffect(() => {
    let active = true;
    apiFetch<UserProfile>("/auth/me")
      .then((user) => {
        if (active) setProfile(user);
      })
      .catch((cause: unknown) => {
        const message = cause instanceof Error ? cause.message : "";
        if (
          active &&
          message &&
          !/unauthorized|authentication required|invalid or expired session|invalid session|account no longer exists/i.test(
            message,
          )
        ) {
          setConnectionNotice(
            "We couldn’t verify your current session. If sign-in is unavailable, check that the ProjectX services are running.",
          );
        }
      })
      .finally(() => {
        if (active) setSessionChecked(true);
      });
    return () => {
      active = false;
    };
  }, []);

  if (!sessionChecked) {
    return (
      <main className="appBoot" aria-busy="true" aria-label="Loading ProjectX">
        <div className="bootMark">PX</div>
        <span>Preparing your workspace…</span>
      </main>
    );
  }

  return profile ? (
    <Dashboard profile={profile} />
  ) : (
    <LandingPage notice={connectionNotice} />
  );
}
