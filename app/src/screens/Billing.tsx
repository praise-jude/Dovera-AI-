import { useEffect, useState } from "react";
import * as api from "../lib/api";
import { Button } from "../components/ui";
import { useStore } from "../lib/store";
import { SaveAccountReminder } from "../components/SaveAccount";
import { InviteFriends } from "../components/InviteFriends";
import { inPlayApp } from "../lib/storeMode";

// Buy credits: packs are paid on royalmancloud.com from the Royalman Cloud wallet (one place for every payment).
// The credits go to the Vidora account with the customer's Royalman email, the one "Open Vidora" there signs in to.
const SUPPORT_EMAIL = "info@royalmancloud.com";
const SUPPORT_WHATSAPP = "2348036305562"; // 0803 630 5562
const naira = (n: number) => `₦${n.toLocaleString()}`;

export function Billing() {
  const { go, setCredits } = useStore();
  const [data, setData] = useState<Awaited<ReturnType<typeof api.getPacks>> | null>(null);
  const [owner, setOwner] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const load = async () => {
    try {
      await api.ensureAuth();
      const [p, me] = await Promise.all([api.getPacks(), api.getMe().catch(() => null)]);
      setData(p); setOwner(!!me?.isOwner); setCredits(p.credits);
    } catch {
      setError("Couldn't load the credit packs. Check your connection and try again.");
    }
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const reference = params.get("reference");
    if (!reference) { load(); return; }
    // Back from Korapay: the server checks the payment with Korapay itself before adding credits.
    window.history.replaceState({}, "", window.location.pathname);
    setNote("Checking your payment…");
    const check = async (tries: number): Promise<void> => {
      const r = await api.verifyPayment(reference);
      if (r.status === "success") {
        setNote(`Payment received. ${r.creditsAdded.toLocaleString()} credits were added${r.inviteBonus ? `, including ${r.inviteBonus.toLocaleString()} extra because a friend invited you` : ""}.`);
        setCredits(r.credits); return;
      }
      if (r.status === "pending" && tries > 0) { await new Promise((res) => setTimeout(res, 4000)); return check(tries - 1); }
      setNote(r.status === "pending"
        ? "Your payment is still being confirmed. Your credits will appear in a few minutes; you can keep using VIDORA."
        : "That payment didn't go through, so nothing was charged. Please try again.");
    };
    api.ensureAuth().then(() => check(5)).catch(() => setNote(`Couldn't check that payment. If you were charged, contact us at ${SUPPORT_EMAIL}.`)).finally(load);
  }, []);

  const buy = (pack: api.CreditPack) => {
    if (!data) return;
    setBusy(pack.id); setError(null);
    window.open(`${data.payAt}?pack=${encodeURIComponent(pack.id)}`, "_blank", "noopener");
    setNote("Finish paying on royalmancloud.com, then come back and tap \"I've paid, refresh\".");
    setTimeout(() => setBusy(null), 1500);
  };

  return (
    <div className="screen billing-screen vup">
      <SaveAccountReminder why={inPlayApp ? "Your credits are kept on your account, which is only on this device right now." : "Credits you buy are kept on your account, which is only on this device right now."} />
      <div className="card billing-status-card">
        <div className="billing-plan-meta">Your balance</div>
        <div className="billing-plan-name">{data ? `${data.credits.toLocaleString()} credits` : "…"}</div>
        <div className="billing-plan-meta">{owner ? "Owner account: credits never run out" : "A 5-second scene costs 25 credits at 480p, 50 at 720p, 75 at 1080p"}</div>
      </div>

      {note && <p className="disclaimer-note" style={{ margin: "12px 2px" }}>{note}</p>}

      {!owner && data && inPlayApp && (
        <Button variant="secondary" full onClick={() => { setNote(null); load(); }} style={{ marginTop: 10 }}>Refresh my balance</Button>
      )}

      {!owner && data && !inPlayApp && (
        <>
          <div className="section-label">Buy credits</div>
          <div style={{ display: "grid", gap: 10 }}>
            {data.packs.map((p) => (
              <div key={p.id} className="card billing-offer-card" style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <div style={{ flex: 1 }}>
                  <div className="billing-offer-title">{p.name} · {p.credits.toLocaleString()} credits</div>
                  <div className="billing-plan-meta">{p.note}</div>
                </div>
                <Button variant={p.id === "creator" ? "primary" : "secondary"} disabled={!!busy || !data.ready} onClick={() => buy(p)}>
                  {busy === p.id ? "Opening…" : naira(p.naira)}
                </Button>
              </div>
            ))}
          </div>
          <p className="disclaimer-note" style={{ margin: "10px 2px 0" }}>
            You pay on royalmancloud.com from your Royalman Cloud wallet (top it up there with a card, bank transfer or USSD).
            {data.email
              ? ` Credits go to the Vidora account for the same email as your Royalman Cloud account; this account is ${data.email}.`
              : " Credits go to the Vidora account for your Royalman Cloud email: after paying, tap Open Vidora AI on royalmancloud.com (My account → Vidora AI video) to come back signed in."}
            {" "}Credits don't expire, and a scene that can't be filmed is given back.
          </p>
          <Button variant="secondary" full onClick={() => { setNote(null); load(); }} style={{ marginTop: 10 }}>I've paid, refresh</Button>
        </>
      )}

      {error && <p className="disclaimer-note" style={{ color: "var(--danger)", marginTop: 12 }}>{error}</p>}

      {!owner && data && !inPlayApp && <InviteFriends />}

      <div className="section-label">Need help?</div>
      <div style={{ display: "grid", gap: 8 }}>
        <a className="download-cta" href={`https://wa.me/${SUPPORT_WHATSAPP}?text=${encodeURIComponent("Hello Royalman Cloud, I need help with VIDORA AI.")}`} target="_blank" rel="noreferrer">
          WhatsApp 0803 630 5562
        </a>
        <a className="download-cta" href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("VIDORA AI")}`}>Email {SUPPORT_EMAIL}</a>
      </div>

      {owner && (
        <>
          <div className="section-label">Owner</div>
          <Button variant="primary" full onClick={() => go("admin")}>Open the control center</Button>
        </>
      )}

      <div className="section-label">Account</div>
      <Button variant="secondary" full onClick={() => go("account")}>Manage account &amp; login</Button>
    </div>
  );
}
