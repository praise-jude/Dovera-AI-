import { useEffect, useState } from "react";
import * as api from "../lib/api";
import { Button } from "../components/ui";
import { useStore } from "../lib/store";

// Auto-post: connected Facebook Pages, Instagram accounts and YouTube channels, and every planned, posted or failed post.
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const STATUS: Record<api.SocialPost["status"], { label: string; color: string }> = {
  scheduled: { label: "Planned", color: "var(--text-dim)" },
  posting: { label: "Posting now…", color: "var(--accent, #19C29B)" },
  posted: { label: "Posted", color: "var(--accent, #19C29B)" },
  failed: { label: "Not posted", color: "var(--danger)" },
  cancelled: { label: "Cancelled", color: "var(--text-dim)" },
};
export const where = (p: api.SocialPlatform) => (p === "instagram" ? "Instagram" : p === "youtube" ? "YouTube" : "Facebook");

export function connectMessage(): { text: string; bad?: boolean } | null {
  const q = new URLSearchParams(window.location.search);
  const r = q.get("autopost");
  if (!r && q.get("screen") !== "autopost") return null;
  window.history.replaceState(null, "", window.location.pathname);
  if (r === "connected") return { text: `Connected. ${q.get("n") ?? ""} account(s) are ready for posting.`.replace("  ", " ") };
  if (r === "error") return { text: q.get("why") || "The account wasn't connected. Please try again.", bad: true };
  return null;
}

export function AccountRow({ a, onRemove }: { a: api.SocialAccount; onRemove?: () => void }) {
  return (
    <div className="social-account">
      {a.picture ? <img src={a.picture} alt="" referrerPolicy="no-referrer" /> : <span className="social-avatar">{a.name.replace("@", "").slice(0, 1).toUpperCase()}</span>}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="social-name">{a.name}</div>
        <div className="billing-plan-meta">{a.platform === "instagram" ? "Instagram · posts as a Reel" : a.platform === "youtube" ? "YouTube channel · uploads the video (9:16 under 3 minutes becomes a Short)" : "Facebook Page · posts as a video"}</div>
      </div>
      {onRemove && <button className="link-btn" onClick={onRemove}>Disconnect</button>}
    </div>
  );
}

export function Autopost() {
  const { go } = useStore();
  const [s, setS] = useState<api.SocialStatus | null>(null);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(() => connectMessage());
  const [busy, setBusy] = useState(false);

  const load = () => api.ensureAuth().then(api.getSocialStatus).then(setS).catch(() => setMsg({ text: "Couldn't load Auto-post. Check your connection.", bad: true }));
  useEffect(() => { load(); }, []);
  useEffect(() => {
    if (!s?.available || !s.posts.some((p) => p.status === "posting" || (p.status === "scheduled" && new Date(p.at).getTime() < Date.now() + 120_000))) return;
    const t = setTimeout(load, 8000);
    return () => clearTimeout(t);
  }, [s]);

  const connect = async (yt = false) => {
    setBusy(true); setMsg(null);
    try { const { url } = await (yt ? api.connectYouTube() : api.connectFacebook()); window.location.href = url; }
    catch (err) { setBusy(false); setMsg({ text: err instanceof api.ApiError ? err.message : "Couldn't start connecting. Please try again.", bad: true }); }
  };
  const act = async (fn: () => Promise<unknown>, okText?: string) => {
    try { await fn(); if (okText) setMsg({ text: okText }); await load(); }
    catch (err) { setMsg({ text: err instanceof api.ApiError ? err.message : "That didn't work. Please try again.", bad: true }); }
  };

  if (!s) return <div className="screen vup"><p className="disclaimer-note">{msg?.text ?? "Loading…"}</p></div>;
  if (!s.available) {
    return (
      <div className="screen vup">
        <div className="card"><div className="billing-offer-title">Auto-post is coming soon</div>
          <div className="billing-plan-meta">Soon VIDORA will post your adverts to your Facebook Page and Instagram for you. Until then, use Download and the ready captions under each video.</div></div>
        <Button variant="secondary" full onClick={() => go("projects")}>Open my videos</Button>
      </div>
    );
  }

  const upcoming = s.posts.filter((p) => p.status === "scheduled" || p.status === "posting").sort((a, b) => +new Date(a.at) - +new Date(b.at));
  const past = s.posts.filter((p) => p.status !== "scheduled" && p.status !== "posting");
  return (
    <div className="screen vup" style={{ display: "grid", gap: 12 }}>
      {msg && <p className="disclaimer-note" style={{ margin: 0, color: msg.bad ? "var(--danger)" : undefined }}>{msg.text}</p>}

      <div className="section-label" style={{ margin: 0 }}>Your accounts</div>
      {!s.ready && !s.youtubeReady && <p className="disclaimer-note" style={{ margin: 0 }}>Auto-post is being set up. Please check back soon.</p>}
      {s.accounts.length > 0 && (
        <div className="card" style={{ margin: 0, display: "grid", gap: 10 }}>
          {s.accounts.map((a) => (
            <AccountRow key={a.id} a={a} onRemove={() => { if (window.confirm(`Disconnect ${a.name}? Its planned posts are removed too.`)) void act(() => api.disconnectSocial(a.id), `${a.name} was disconnected.`); }} />
          ))}
        </div>
      )}
      {s.ready && <Button variant={s.accounts.length ? "secondary" : "primary"} full disabled={busy} onClick={() => connect()}>
        {busy ? "Opening…" : s.accounts.some((a) => a.platform !== "youtube") ? "Connect another Page / update" : "Connect Facebook & Instagram"}
      </Button>}
      {s.youtubeReady && <Button variant="secondary" full disabled={busy} onClick={() => connect(true)}>
        {busy ? "Opening…" : s.accounts.some((a) => a.platform === "youtube") ? "Connect another YouTube channel / update" : "Connect YouTube"}
      </Button>}
      <p className="disclaimer-note" style={{ margin: 0 }}>
        Log in to Facebook and tick the Pages to use (an Instagram professional account linked to a Page is added with it), or sign in to Google to add your YouTube channel. VIDORA only posts the adverts you choose, at the time you choose.
      </p>

      <div className="section-label" style={{ margin: 0 }}>Planned ({upcoming.length})</div>
      {upcoming.length ? upcoming.map((p) => (
        <PostRow key={p.id} p={p} onCancel={p.status === "scheduled" ? () => act(() => api.cancelPost(p.id), "Cancelled.") : undefined} />
      )) : <p className="disclaimer-note" style={{ margin: 0 }}>Nothing planned. Open a finished advert and use "Post it for me".</p>}

      {past.length > 0 && <>
        <div className="section-label" style={{ margin: 0 }}>Done</div>
        {past.map((p) => <PostRow key={p.id} p={p} onRetry={p.status === "failed" ? () => act(() => api.retryPost(p.id), "Trying again now.") : undefined} />)}
      </>}
      <Button variant="secondary" full onClick={() => go("projects")}>Open my videos</Button>
    </div>
  );
}

function PostRow({ p, onCancel, onRetry }: { p: api.SocialPost; onCancel?: () => void; onRetry?: () => void }) {
  const st = STATUS[p.status];
  return (
    <div className="card" style={{ margin: 0, display: "grid", gap: 4 }}>
      <div style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
        <b style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{where(p.platform)} · {p.account}</b>
        <span style={{ color: st.color, fontWeight: 600, fontSize: 13 }}>{st.label}</span>
      </div>
      <div className="billing-plan-meta">{p.status === "posted" && p.postedAt ? `Posted ${when(p.postedAt)}` : when(p.at)}</div>
      <div className="billing-plan-meta" style={{ whiteSpace: "pre-wrap", maxHeight: 60, overflow: "hidden" }}>{p.caption || "(no caption)"}</div>
      {p.error && p.status !== "posted" && <div className="billing-plan-meta" style={{ color: p.status === "failed" ? "var(--danger)" : undefined }}>{p.error}</div>}
      <div style={{ display: "flex", gap: 14 }}>
        {p.permalink && <a className="link-btn" href={p.permalink} target="_blank" rel="noreferrer">View the post ↗</a>}
        {onCancel && <button className="link-btn" onClick={onCancel}>Cancel</button>}
        {onRetry && <button className="link-btn" onClick={onRetry}>Try again</button>}
      </div>
    </div>
  );
}
