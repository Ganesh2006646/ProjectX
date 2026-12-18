"use client";

import { useState } from "react";
import { apiFetch } from "../lib/api";
import { Button, Notice } from "./ui";

export type JoinCode = { joinCode: string; joinCodeEnabled: boolean; joinCodeExpiresAt: string | null };

export function JoinCodeSettings({ courseId, initialCode }: { courseId: string; initialCode: JoinCode }) {
  const [code, setCode] = useState(initialCode);
  const [days, setDays] = useState(30);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const expiry = code.joinCodeExpiresAt ? new Date(code.joinCodeExpiresAt) : null;

  async function change(patch: { rotate?: boolean; enabled?: boolean; expiresInDays?: number }) {
    setBusy(true);
    setStatus("");
    setError("");
    try {
      const result = await apiFetch<JoinCode>(`/courses/${encodeURIComponent(courseId)}/join-code`, {
        method: "PATCH", body: JSON.stringify(patch),
      });
      setCode(result);
      setStatus(patch.rotate ? "Join code rotated." : "Join code updated.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to update join code");
    } finally {
      setBusy(false);
    }
  }

  return <section className="showcaseSettings">
    <div className="panelHeading"><h2>Course join code</h2></div>
    <p><code className="joinCodeValue">{code.joinCode}</code></p>
    <p className="mutedText">{!code.joinCodeEnabled ? "Disabled" : expiry && expiry.getTime() <= Date.now() ? "Expired" : "Enabled"}
      {expiry && <> · {expiry.toLocaleString()}</>}
    </p>
    <form className="showcaseSettingsForm" onSubmit={(event) => { event.preventDefault(); void change({ expiresInDays: days }); }}>
      <label className="fieldLabel">Days until expiry<input type="number" min={1} max={365} step={1} required value={days || ""} onChange={(event) => setDays(Number(event.target.value))} /></label>
      <div className="formButtonRow">
        <Button variant="secondary" type="submit" disabled={busy}>Update expiry</Button>
        <Button type="button" variant="secondary" disabled={busy || days < 1 || days > 365} onClick={() => void change({ rotate: true, expiresInDays: days })}>Rotate join code</Button>
        <Button type="button" variant="secondary" disabled={busy} onClick={() => void change({ enabled: !code.joinCodeEnabled })}>{code.joinCodeEnabled ? "Disable joining" : "Enable joining"}</Button>
        <Button type="button" variant="ghost" onClick={() => void navigator.clipboard.writeText(code.joinCode).then(() => setStatus("Join code copied.")).catch(() => setError("Could not copy the join code"))}>Copy code</Button>
      </div>
    </form>
    {status && <p role="status">{status}</p>}
    {error && <Notice variant="error">{error}</Notice>}
  </section>;
}
