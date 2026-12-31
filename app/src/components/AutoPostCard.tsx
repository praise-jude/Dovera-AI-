import { useEffect, useMemo, useState } from "react";
import * as api from "../lib/api";
import { useStore } from "../lib/store";
import { Button } from "./ui";

// "Post it for me" under a finished advert: pick connected Facebook Pages / Instagram accounts / YouTube channels, check the captions
// (filled in from the ready posts), and post now or at a chosen time. Hidden when Auto-post isn't open to this account.
const tags = (t: string[]) => t.map((h) => (h.startsWith("#") ? h : "#" + h)).join(" ");
const pad = (n: number) => String(n).padStart(2, "0");
const localInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

export function AutoPostCard({ jobId, posts }: { jobId: string; posts: api.PlatformPosts | null }) {
  const { go } = useStore();
  const [s, setS] = useState<api.SocialStatus | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [captions, setCaptions] = useState<Record<api.SocialPlatform, string>>(() => ({
    facebook: posts?.facebook.caption ?? "",
    instagram: posts ? posts.instagram.caption + (posts.instagram.hashtags.length ? "\n\n" + tags(posts.instagram.hashtags) : "") : "",
    // YouTube: the first line is the title, the rest the description (hashtags become the video's tags).
    youtube: posts ? [posts.youtube.title, posts.youtube.description, posts.youtube.tags.length ? tags(posts.youtube.tags) : ""].filter(Boolean).join("\n\n") : "",
  }));
  const [later, setLater] = useState(false);
  const [at, setAt] = useState(() => { const d = new Date(Date.now() + 60 * 60_000); d.setMinutes(0, 0, 0); return localInput(d); });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean; done?: boolean } | null>(null);

  useEffect(() => {
    api.ensureAuth().then(api.getSocialStatus).then((r) => {
      setS(r);
      if (r.available) setPicked(new Set(r.accounts.map((a) => a.id)));
    }).catch(() => setS({ available: false }));
  }, []);
  const chosen = useMemo(() => (s?.available ? s.accounts.filter((a) => picked.has(a.id)) : []), [s, picked]);
  if (!s?.available) return null;
  const platforms = new Set(chosen.map((a) => a.platform));

  const connect = async (yt = false) => {
    setBusy(true);
    try { const { url } = await (yt ? api.connectYouTube() : api.connectFacebook()); window.location.href = url; }
    catch (err) { setBusy(false); setMsg({ text: err instanceof api.ApiError ? err.message : "Couldn't start connecting.", bad: true }); }
  };
  const submit = async () => {
    if (!chosen.length) { setMsg({ text: "Tick at least one account.", bad: true }); return; }
    let when: string | null = null;
    if (later) {
      const d = new Date(at);
      if (Number.isNaN(+d) || d.getTime() < Date.now() + 60_000) { setMsg({ text: "Pick a time in the future.", bad: true }); return; }
      when = d.toISOString();
    }
    setBusy(true); setMsg(null);
    try {
      await api.schedulePosts(jobId, chosen.map((a) => ({ accountId: a.id, caption: captions[a.platform] })), when);
      setMsg({ done: true, text: when ? `Planned for ${new Date(when).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}. VIDORA will post it then, even if this app is closed.` : "Posting now. It takes a minute or two (Instagram can take a few minutes)." });
    } catch (err) {
      setMsg({ text: err instanceof api.ApiError ? err.message : "Couldn't plan the post. Please try again.", bad: true });
    } finally { setBusy(false); }
  };

  return (
    <div className="plan-card" style={{ margin: "12px 0" }}>
      <div className="plan-card-header"><span>Post it for me</span><span className="mono plan-badge">{s.youtubeReady ? "FACEBOOK · INSTAGRAM · YOUTUBE" : "FACEBOOK · INSTAGRAM"}</span></div>
      <div style={{ display: "grid", gap: 10, padding: "4px 2px 2px" }}>
        {!s.accounts.length ? (
          <>
            <p className="plan-row-desc" style={{ margin: 0, whiteSpace: "normal" }}>Connect your Facebook Page (and its Instagram){s.youtubeReady ? " or your YouTube channel" : ""} once, then VIDORA posts your adverts for you, now or at the time you pick.</p>
            {(s.ready || !s.youtubeReady) && <Button variant="primary" full disabled={busy || !s.ready} onClick={() => connect()}>{busy ? "Opening…" : s.ready ? "Connect Facebook & Instagram" : "Being set up, check back soon"}</Button>}
            {s.youtubeReady && <Button variant={s.ready ? "secondary" : "primary"} full disabled={busy} onClick={() => connect(true)}>{busy ? "Opening…" : "Connect YouTube"}</Button>}
          </>
        ) : msg?.done ? (
          <>
            <p className="plan-row-desc" style={{ margin: 0, whiteSpace: "normal" }}>{msg.text}</p>
            <Button variant="secondary" full onClick={() => go("autopost")}>See my posts</Button>
          </>
        ) : (
          <>
            <div style={{ display: "grid", gap: 6 }}>
              {s.accounts.map((a) => (
                <label key={a.id} className="social-pick">
                  <input type="checkbox" checked={picked.has(a.id)} onChange={(e) => setPicked((p) => { const n = new Set(p); e.target.checked ? n.add(a.id) : n.delete(a.id); return n; })} />
                  <span>{a.platform === "instagram" ? "Instagram" : a.platform === "youtube" ? "YouTube" : "Facebook"} · {a.name}</span>
                </label>
              ))}
            </div>
            {(["facebook", "instagram", "youtube"] as const).filter((p) => platforms.has(p)).map((p) => (
              <label key={p} style={{ display: "grid", gap: 4 }}>
                <span className="plan-row-name">{p === "instagram" ? "Instagram caption" : p === "youtube" ? "YouTube title (first line) and description" : "Facebook caption"}</span>
                <textarea className="textarea-input" rows={4} maxLength={p === "instagram" ? 2200 : 5000} value={captions[p]} onChange={(e) => setCaptions((c) => ({ ...c, [p]: e.target.value }))} />
              </label>
            ))}
            {platforms.has("youtube") && <p className="plan-row-desc" style={{ margin: 0, whiteSpace: "normal" }}>A 9:16 video up to 3 minutes shows on YouTube as a Short; 16:9 as a normal video.</p>}
            {platforms.has("instagram") && <p className="plan-row-desc" style={{ margin: 0, whiteSpace: "normal" }}>Instagram shows it as a Reel; the tall 9:16 size looks best there (make it free under Every size).</p>}
            <div className="social-when">
              <label><input type="radio" checked={!later} onChange={() => setLater(false)} /> Post now</label>
              <label><input type="radio" checked={later} onChange={() => setLater(true)} /> Plan a time</label>
            </div>
            {later && <input className="text-input" type="datetime-local" value={at} min={localInput(new Date())} onChange={(e) => setAt(e.target.value)} aria-label="When to post" />}
            <Button variant="primary" full disabled={busy || !chosen.length} onClick={submit}>
              {busy ? "Saving…" : later ? `Plan ${chosen.length} post${chosen.length === 1 ? "" : "s"}` : `Post to ${chosen.length} account${chosen.length === 1 ? "" : "s"} now`}
            </Button>
            <button className="link-btn" style={{ justifySelf: "start" }} onClick={() => go("autopost")}>Manage accounts and planned posts</button>
          </>
        )}
        {msg && !msg.done && <p className="plan-row-desc" style={{ margin: 0, whiteSpace: "normal", color: msg.bad ? "var(--danger)" : undefined }}>{msg.text}</p>}
      </div>
    </div>
  );
}
