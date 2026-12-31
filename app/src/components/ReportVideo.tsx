import { useState } from "react";
import * as api from "../lib/api";
import { Button } from "./ui";

// "Report this video": a quiet link under a finished video. The team gets the report by email at once.
const REASONS: [api.ReportReason, string][] = [
  ["offensive", "Offensive or hateful"], ["sexual", "Sexual or not family-friendly"], ["violent", "Violent or scary"], ["wrong", "Not what I asked for"], ["other", "Something else"],
];
export function ReportVideo({ jobId }: { jobId: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<api.ReportReason | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  if (!open) return <button className="link-btn" style={{ justifySelf: "start", margin: "6px 2px" }} onClick={() => setOpen(true)}>⚑ Report this video</button>;
  if (msg && !msg.bad) return <p className="disclaimer-note" style={{ margin: "8px 2px" }}>{msg.text}</p>;
  const send = async () => {
    if (!reason) { setMsg({ text: "Choose a reason.", bad: true }); return; }
    setBusy(true); setMsg(null);
    try { await api.reportVideo(jobId, reason, note); setMsg({ text: "Thank you. Our team will look at this video." }); }
    catch (err) { setMsg({ text: err instanceof api.ApiError ? err.message : "Couldn't send the report. Please try again.", bad: true }); }
    finally { setBusy(false); }
  };
  return (
    <div className="card" style={{ margin: "10px 0", display: "grid", gap: 8 }}>
      <div style={{ fontWeight: 700 }}>Report this video</div>
      <div style={{ display: "grid", gap: 6 }}>
        {REASONS.map(([id, label]) => (
          <label key={id} className="social-pick"><input type="radio" name={`report-${jobId}`} checked={reason === id} onChange={() => setReason(id)} /> <span>{label}</span></label>
        ))}
      </div>
      <textarea className="textarea-input" rows={2} maxLength={1000} placeholder="What's wrong with it? (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
      <Button variant="primary" full disabled={busy || !reason} onClick={send}>{busy ? "Sending…" : "Send report"}</Button>
      <button className="link-btn" style={{ justifySelf: "start" }} onClick={() => { setOpen(false); setMsg(null); }}>Cancel</button>
      {msg?.bad && <p className="disclaimer-note" style={{ margin: 0, color: "var(--danger)" }}>{msg.text}</p>}
    </div>
  );
}
