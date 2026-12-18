"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "../lib/api";
import { Button, Notice } from "./ui";

type ShowcaseConfig = {
  isPublishedToShowcase: boolean;
  facultyEndorsed: boolean;
  leadApproved: boolean;
  canEndorse: boolean;
  canApprove: boolean;
  revision: string;
  showcaseSummary: string | null;
  showcaseTags: string[];
  demoUrl: string | null;
};

export const SHOWCASE_SUMMARY_MAX_LENGTH = 3000;

export function ShowcaseSettings({ teamId }: { teamId: string }) {
  const endpoint = `/teams/${encodeURIComponent(teamId)}/showcase`;
  const [config, setConfig] = useState<ShowcaseConfig | null>(null);
  const [summary, setSummary] = useState("");
  const [tags, setTags] = useState("");
  const [demoUrl, setDemoUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const show = useCallback((result: ShowcaseConfig) => {
    setConfig(result);
    setSummary(result.showcaseSummary ?? "");
    setTags(result.showcaseTags.join(", "));
    setDemoUrl(result.demoUrl ?? "");
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setConfig(null);
    setError("");
    apiFetch<ShowcaseConfig>(endpoint, { signal: controller.signal }).then(show).catch((cause: unknown) => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Unable to load showcase settings");
    });
    return () => controller.abort();
  }, [endpoint, show]);

  async function update(action: "save" | "approve" | "withdraw") {
    if (!config) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const normalizedTags = tags.split(",").map((tag) => tag.trim()).filter(Boolean);
      const result = await apiFetch<ShowcaseConfig>(endpoint, {
        method: "PATCH",
        body: JSON.stringify({ action, revision: config.revision, ...(action === "save" ? {
          showcaseSummary: summary.trim() || null, showcaseTags: normalizedTags, demoUrl: demoUrl.trim() || null,
        } : {}) }),
      });
      show(result);
      setMessage(result.isPublishedToShowcase ? "Your project is public." :
        action === "save" ? "Draft saved." : action === "approve" ? "Approval recorded." : "Approval withdrawn.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to update the showcase");
    } finally {
      setBusy(false);
    }
  }

  const dirty = config && (summary !== (config.showcaseSummary ?? "") || tags !== config.showcaseTags.join(", ") || demoUrl !== (config.demoUrl ?? ""));
  const canApprove = config?.canEndorse || config?.canApprove;
  const approved = config?.canEndorse ? config.facultyEndorsed : config?.leadApproved;

  return (
    <section className="showcaseSettings">
      <div className="panelHeading">
        <h2>Public showcase</h2>
        {config && <span className={config.isPublishedToShowcase ? "publicPill" : "privateBadge"}>{config.isPublishedToShowcase ? "Public" : "Private"}</span>}
      </div>
      {error && <Notice variant="error">{error}</Notice>}
      {!config && !error && <p role="status">Loading showcase settings…</p>}
      {config && <>
        <p className="mutedText">Publication requires a faculty endorsement and approval from the team lead, the earliest active member. Changes to showcase content or the README require fresh approvals.</p>
        <ul className="showcaseConsent">
          <li>Faculty endorsement {config.facultyEndorsed ? "received" : "pending"}</li>
          <li>Team lead approval {config.leadApproved ? "received" : "pending"}</li>
        </ul>
        <form className="showcaseSettingsForm" onSubmit={(event) => { event.preventDefault(); void update("save"); }}>
          <label className="fieldLabel">Public summary<textarea maxLength={SHOWCASE_SUMMARY_MAX_LENGTH} rows={4} value={summary} onChange={(event) => setSummary(event.target.value)} /></label>
          <label className="fieldLabel">Tags <span className="fieldHint">Comma-separated</span><input value={tags} onChange={(event) => setTags(event.target.value)} /></label>
          <label className="fieldLabel">Demo URL<input type="url" value={demoUrl} onChange={(event) => setDemoUrl(event.target.value)} /></label>
          <div className="formButtonRow">
            <Button type="submit" disabled={busy || !dirty}>Save showcase draft</Button>
            {canApprove && <Button variant="secondary" disabled={busy || Boolean(dirty)} onClick={() => void update(approved ? "withdraw" : "approve")}>
              {approved ? "Withdraw approval" : config.canEndorse ? "Endorse publication" : "Approve publication"}
            </Button>}
            {config.isPublishedToShowcase && <a className="secondaryButton" href={`/showcase/${encodeURIComponent(teamId)}`}>View public page</a>}
          </div>
          {message && <p role="status">{message}</p>}
        </form>
      </>}
    </section>
  );
}
