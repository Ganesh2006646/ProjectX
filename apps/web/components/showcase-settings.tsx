"use client";

import { FormEvent, useEffect, useState } from "react";
import { apiFetch } from "../lib/api";

type ShowcaseConfig = {
  isPublishedToShowcase: boolean;
  showcaseSummary: string | null;
  showcaseTags: string[];
  demoUrl: string | null;
};

export const SHOWCASE_SUMMARY_MAX_LENGTH = 3000;

export function ShowcaseSettings({ teamId }: { teamId: string }) {
  const [isPublic, setIsPublic] = useState<boolean | null>(null);
  const [summary, setSummary] = useState("");
  const [tags, setTags] = useState("");
  const [demoUrl, setDemoUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [summaryError, setSummaryError] = useState("");

  useEffect(() => {
    let active = true;
    apiFetch<ShowcaseConfig>(`/teams/${encodeURIComponent(teamId)}/showcase`)
      .then((config) => {
        if (!active) return;
        setIsPublic(config.isPublishedToShowcase);
        setSummary(config.showcaseSummary ?? "");
        setTags(config.showcaseTags.join(", "));
        setDemoUrl(config.demoUrl ?? "");
        setSummaryError("");
      })
      .catch((cause: unknown) => {
        if (active) setMessage(cause instanceof Error ? cause.message : "Unable to load showcase settings");
      });
    return () => { active = false; };
  }, [teamId]);

  function handleSummaryChange(nextValue: string) {
    setSummary(nextValue);
    if (nextValue.length > SHOWCASE_SUMMARY_MAX_LENGTH) {
      setSummaryError(`Public summary must be ${SHOWCASE_SUMMARY_MAX_LENGTH} characters or fewer.`);
    } else {
      setSummaryError("");
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (summary.length > SHOWCASE_SUMMARY_MAX_LENGTH) {
      setSummaryError(`Public summary must be ${SHOWCASE_SUMMARY_MAX_LENGTH} characters or fewer.`);
      return;
    }
    setBusy(true);
    setMessage("");
    setSummaryError("");
    try {
      const normalizedSummary = summary.trim() || null;
      await apiFetch<void>(`/teams/${encodeURIComponent(teamId)}/showcase`, {
        method: "PATCH",
        body: JSON.stringify({
          isPublishedToShowcase: isPublic,
          showcaseSummary: normalizedSummary,
          showcaseTags: tags.split(",").map((tag) => tag.trim()).filter(Boolean),
          demoUrl: demoUrl.trim() || null
        })
      });
      if (!normalizedSummary) {
        setSummary("");
      }
      setMessage(isPublic ? "Showcase settings saved. Your project is public." : "Settings saved. Your project is private.");
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "Unable to save showcase settings");
    } finally {
      setBusy(false);
    }
  }

  const summaryExceeded = summary.length > SHOWCASE_SUMMARY_MAX_LENGTH;

  return (
    <section className="showcaseSettings">
      <div className="panelHeading">
        <div><div className="cardLabel">Sharing</div><h2>Public showcase</h2></div>
        <span className={isPublic === null ? "privateBadge" : isPublic ? "publicPill" : "privateBadge"}>
          {isPublic === null ? "Choose visibility" : isPublic ? "Public" : "Private"}
        </span>
      </div>
      <p className="mutedText">Choose what appears on the public project page. Keep notes, credentials, and private team details out of the summary.</p>
      <form className="showcaseSettingsForm" onSubmit={(event) => void save(event)}>
        <label className="publishToggle">
          <input type="checkbox" checked={isPublic === true} onChange={(event) => setIsPublic(event.target.checked)} />
          <span><strong>Publish this project</strong><small>Allow anyone with the showcase link to view the public summary and selected stats.</small></span>
        </label>
        <label className="fieldLabel">
          Public summary <span className="fieldHint">{summary.length} / {SHOWCASE_SUMMARY_MAX_LENGTH} characters</span>
          <textarea
            maxLength={SHOWCASE_SUMMARY_MAX_LENGTH}
            rows={4}
            value={summary}
            aria-invalid={summaryExceeded || Boolean(summaryError)}
            onChange={(event) => handleSummaryChange(event.target.value)}
            placeholder="Describe the project for visitors (up to 3000 characters)"
          />
          {summaryError && <span className="errorMessage" role="alert">{summaryError}</span>}
        </label>
        <label className="fieldLabel">Tags <span className="fieldHint">Comma-separated</span>
          <input value={tags} onChange={(event) => setTags(event.target.value)} placeholder="web, sustainability, data" />
        </label>
        <label className="fieldLabel">Demo URL
          <input type="url" value={demoUrl} onChange={(event) => setDemoUrl(event.target.value)} placeholder="https://…" />
        </label>
        <div className="formButtonRow">
          <button type="submit" className="primaryButton" disabled={busy || isPublic === null || summaryExceeded}>{busy ? "Saving…" : "Save sharing settings"}</button>
          {isPublic === true && <a href={`/showcase/${encodeURIComponent(teamId)}`} className="secondaryButton">Preview public page</a>}
        </div>
        {message && <p className="consoleStatus" role="status">{message}</p>}
      </form>
    </section>
  );
}
