import { useEffect, useState } from "react";
import * as api from "../lib/api";
import { Button } from "./ui";

// Invite friends: your link, what it has earned, and a box for a friend's code if this account was made without the link.
export function InviteFriends() {
  const [info, setInfo] = useState<api.ReferralInfo | null>(null);
  const [copied, setCopied] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);

  useEffect(() => { api.ensureAuth().then(api.getReferral).then(setInfo).catch(() => {}); }, []);
  if (!info) return null;

  const link = api.inviteLink(info.code);
  const text = `I make video adverts for my business with VIDORA AI. Try it with my link: ${link}`;
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 2000); }
    catch { window.prompt("Copy your invite link:", link); }
  };
  const share = async () => {
    if (navigator.share) { try { await navigator.share({ title: "VIDORA AI", text, url: link }); return; } catch { /* closed */ } }
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener");
  };
  const join = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await api.joinInvite(code);
      setInfo(r); setCode("");
      setMsg({ text: `Done. You'll get ${r.friendPercent}% extra credits on your first purchase.` });
    } catch (err) {
      setMsg({ text: err instanceof api.ApiError ? err.message : "Couldn't add the code. Please try again.", bad: true });
    } finally { setBusy(false); }
  };

  return (
    <>
      <div className="section-label">Invite friends</div>
      <div className="card invite-card">
        <div className="billing-offer-title">Get {info.percent}% of your friend's first pack in credits</div>
        <div className="billing-plan-meta">
          Share your link. When a friend who joins with it buys credits for the first time, you get {info.percent}% of their pack
          (for example {Math.floor(300 * info.percent / 100)} credits when they buy Creator) and they get {info.friendPercent}% extra.
        </div>
        <div className="invite-link" aria-label="Your invite link">{link.replace("https://", "")}</div>
        <div className="invite-actions">
          <Button variant="primary" onClick={share}>Share on WhatsApp</Button>
          <Button variant="secondary" onClick={copy}>{copied ? "Copied" : "Copy link"}</Button>
        </div>
        <div className="invite-stats">
          <div><b>{info.joined}</b><span>joined</span></div>
          <div><b>{info.bought}</b><span>bought</span></div>
          <div><b>{info.earned.toLocaleString()}</b><span>credits earned</span></div>
        </div>
        {!info.invited ? (
          <details className="invite-have-code">
            <summary>Did a friend invite you?</summary>
            <div className="invite-actions">
              <input className="text-input" style={{ flex: 1, minWidth: 0 }} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="Their code, e.g. K7M2QX" maxLength={12} aria-label="Friend's invite code" />
              <Button variant="secondary" disabled={busy || code.trim().length < 4} onClick={join}>{busy ? "Adding…" : "Add"}</Button>
            </div>
          </details>
        ) : !info.invitedRewarded ? (
          <p className="disclaimer-note" style={{ margin: "10px 0 0" }}>A friend invited you: your first purchase comes with {info.friendPercent}% extra credits.</p>
        ) : null}
        {msg && <p className="disclaimer-note" style={{ margin: "10px 0 0", color: msg.bad ? "var(--danger)" : undefined }}>{msg.text}</p>}
      </div>
    </>
  );
}
