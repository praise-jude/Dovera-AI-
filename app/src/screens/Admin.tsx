import { useEffect, useState } from "react";
import * as api from "../lib/api";
import { Button, Chip } from "../components/ui";

// VIDORA admin control center (owner only): money in, users, videos, fal spend, payments, failed videos, and credit
// changes for a customer. Every number comes from the live database.
const ngn = (n: number) => "₦" + n.toLocaleString("en-NG");
const usd = (n: number) => "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const when = (iso: string) => new Date(iso).toLocaleString("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const dayName = (d: string) => new Date(d + "T12:00:00").toLocaleDateString("en-NG", { weekday: "short", day: "numeric", month: "short" });
const field: React.CSSProperties = { width: "100%", background: "var(--surface-raise, rgba(255,255,255,.04))", border: "1px solid var(--border, rgba(255,255,255,.08))", borderRadius: 11, color: "inherit", font: "inherit", padding: "8px 10px", boxSizing: "border-box" };
const good = "var(--accent, #19C29B)", bad = "var(--danger, #FF6B5B)", warn = "var(--warn, #F5B83D)";

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="card" style={{ padding: "10px 12px", margin: 0 }}>
      <div className="plan-row-desc" style={{ margin: 0 }}>{label}</div>
      <div style={{ fontSize: 20, fontWeight: 700, marginTop: 2 }}>{value}</div>
      {sub && <div className="plan-row-desc" style={{ margin: 0, whiteSpace: "normal" }}>{sub}</div>}
    </div>
  );
}
const statusColor = (s: string) => (s === "success" || s === "COMPLETED" ? good : s === "FAILED" || s === "failed" || s === "amount_mismatch" ? bad : warn);

type Tab = "overview" | "users" | "payments" | "failed";

export function Admin() {
  const [tab, setTab] = useState<Tab>("overview");
  const [o, setO] = useState<api.AdminOverview | null>(null);
  const [err, setErr] = useState("");
  const load = () => { setErr(""); api.adminOverview().then(setO, (e) => setErr(e instanceof api.ApiError && e.status === 404 ? "This page is for the owner account only." : "Couldn't load the numbers. Please try again.")); };
  useEffect(load, []);
  if (err) return <div className="screen vup"><p className="disclaimer-note" style={{ color: bad }}>{err}</p></div>;
  return (
    <div className="screen admin-screen vup" style={{ display: "grid", gap: 12 }}>
      <div className="answer-chips" style={{ marginLeft: 0 }}>
        {(["overview", "users", "payments", "failed"] as Tab[]).map((t) => (
          <Chip key={t} selected={tab === t} onClick={() => setTab(t)}>{t === "overview" ? "Overview" : t === "users" ? "Users" : t === "payments" ? "Payments" : "Failed videos"}</Chip>
        ))}
      </div>
      {tab === "overview" && (o ? <Overview o={o} onRefresh={load} /> : <p className="disclaimer-note">Loading…</p>)}
      {tab === "users" && <Users />}
      {tab === "payments" && <Payments />}
      {tab === "failed" && <Failed />}
    </div>
  );
}

function Overview({ o, onRefresh }: { o: api.AdminOverview; onRefresh: () => void }) {
  const falCost = (dollars: number) => (dollars > 0 ? `fal cost ${usd(dollars)}` : "no fal cost");
  const s = o.services;
  return (
    <>
      <div className="section-label" style={{ margin: 0 }}>Money in (paid with Korapay)</div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
        <Tile label="Today" value={ngn(o.sales.today.naira)} sub={`${o.sales.today.count} payment(s)`} />
        <Tile label="Last 7 days" value={ngn(o.sales.week.naira)} sub={`${o.sales.week.count} payment(s)`} />
        <Tile label="Last 30 days" value={ngn(o.sales.month.naira)} sub={`${o.sales.month.count} payment(s)`} />
        <Tile label="All time" value={ngn(o.sales.all.naira)} sub={`${o.users.payers} paying customer(s)`} />
      </div>
      {o.sales.notPaid7 > 0 && <p className="plan-row-desc" style={{ margin: 0, whiteSpace: "normal", color: warn }}>{o.sales.notPaid7} payment(s) started in the last 7 days weren't completed (see Payments).</p>}

      <div className="section-label" style={{ margin: 0 }}>Users</div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
        <Tile label="All accounts" value={o.users.total.toLocaleString()} sub={`${o.users.saved} signed up with email · ${o.users.verified} verified`} />
        <Tile label="New" value={`${o.users.new1} today`} sub={`${o.users.new7} this week · ${o.users.new30} this month`} />
      </div>

      <div className="section-label" style={{ margin: 0 }}>Videos and fal.ai spend</div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
        <Tile label="Last 7 days" value={`${o.usage.week.videos} videos`} sub={`${o.usage.week.failed} failed · ${falCost(o.usage.week.falDollars)}`} />
        <Tile label="Last 30 days" value={`${o.usage.month.videos} videos`} sub={`${o.usage.month.failed} failed · ${falCost(o.usage.month.falDollars)}`} />
      </div>
      <p className="plan-row-desc" style={{ margin: 0, whiteSpace: "normal" }}>
        fal cost is worked out from credits used (1 credit ≈ 1 US cent of video). It includes your own test videos. {o.usage.running > 0 ? `${o.usage.running} video(s) being made right now.` : ""}
      </p>

      <div className="section-label" style={{ margin: 0 }}>Last 14 days</div>
      <div className="card" style={{ padding: 0, margin: 0, overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}>
          <thead><tr style={{ textAlign: "left", color: "var(--text-muted)" }}>
            {["Day", "Money in", "New users", "Videos", "Failed", "fal cost"].map((h) => <th key={h} style={{ padding: "8px 10px", fontWeight: 600, whiteSpace: "nowrap" }}>{h}</th>)}
          </tr></thead>
          <tbody>
            {o.days.map((d) => (
              <tr key={d.day} style={{ borderTop: "1px solid var(--border, rgba(255,255,255,.08))" }}>
                <td style={{ padding: "7px 10px", whiteSpace: "nowrap" }}>{dayName(d.day)}</td>
                <td style={{ padding: "7px 10px", fontWeight: d.naira ? 700 : 400 }}>{d.naira ? ngn(d.naira) : "—"}</td>
                <td style={{ padding: "7px 10px" }}>{d.newUsers || "—"}</td>
                <td style={{ padding: "7px 10px" }}>{d.videos || "—"}</td>
                <td style={{ padding: "7px 10px", color: d.failed ? bad : undefined }}>{d.failed || "—"}</td>
                <td style={{ padding: "7px 10px" }}>{d.falDollars ? usd(d.falDollars) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="section-label" style={{ margin: 0 }}>Services</div>
      <div className="answer-chips" style={{ marginLeft: 0 }}>
        {([["video", "Video (fal.ai)"], ["ai", "AI writer & voice (Google)"], ["email", "Emails (Resend)"], ["payments", "Payments (Korapay)"]] as const).map(([k, label]) => (
          <span key={k} className="plan-row-desc" style={{ margin: 0, padding: "4px 10px", borderRadius: 999, border: `1px solid ${s[k] ? good : bad}`, color: s[k] ? good : bad }}>{s[k] ? "● " : "○ "}{label}{s[k] ? "" : " · off"}</span>
        ))}
      </div>
      <Button variant="secondary" full onClick={onRefresh}>Refresh numbers</Button>
    </>
  );
}

function Users() {
  const [q, setQ] = useState("");
  const [saved, setSaved] = useState(true);
  const [list, setList] = useState<api.AdminUser[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => { const t = setTimeout(() => api.adminUsers(q, saved).then(setList, () => setList([])), 300); return () => clearTimeout(t); }, [q, saved]);
  if (open) return <UserDetail key={open} id={open} onBack={() => setOpen(null)} onOpen={setOpen} />;
  return (
    <>
      <input style={field} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by email" aria-label="Search users by email" />
      <div className="answer-chips" style={{ marginLeft: 0 }}>
        <Chip selected={saved} onClick={() => setSaved(true)}>Signed up with email</Chip>
        <Chip selected={!saved} onClick={() => setSaved(false)}>Everyone (incl. phone-only)</Chip>
      </div>
      {!list ? <p className="disclaimer-note">Loading…</p> : !list.length ? <p className="disclaimer-note">No users found.</p> : (
        <div className="plan-card" style={{ margin: 0 }}>
          <div className="plan-rows">
            {list.map((u) => (
              <button key={u.id} className="plan-row" style={{ width: "100%", textAlign: "left", background: "none", border: 0, color: "inherit", font: "inherit", cursor: "pointer" }} onClick={() => setOpen(u.id)}>
                <div className="plan-row-body" style={{ flex: 1, minWidth: 0 }}>
                  <div className="plan-row-name" style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{u.saved ? u.email : "Phone-only account"}{u.owner ? " · owner" : ""}</div>
                  <div className="plan-row-desc">{u.credits.toLocaleString()} credits · {u.projects} project(s) · {u.paidNaira ? `paid ${ngn(u.paidNaira)}` : "not paid yet"} · joined {when(u.joined)}</div>
                </div>
                <span className="plan-row-edit">open</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

function UserDetail({ id, onBack, onOpen }: { id: string; onBack: () => void; onOpen: (id: string) => void }) {
  const [d, setD] = useState<Awaited<ReturnType<typeof api.adminUser>> | null>(null);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const load = () => api.adminUser(id).then(setD, () => setNote("Couldn't load this user."));
  useEffect(() => { load(); }, [id]);
  const change = async (sign: 1 | -1) => {
    const n = Math.floor(Number(amount));
    if (!n || n < 1) { setNote("Enter how many credits."); return; }
    if (reason.trim().length < 3) { setNote("Write a short reason (e.g. refund for failed video)."); return; }
    if (!window.confirm(`${sign > 0 ? "Add" : "Remove"} ${n} credits ${sign > 0 ? "to" : "from"} this account?`)) return;
    setBusy(true); setNote("");
    try { const r = await api.adminCredits(id, sign * n, reason.trim()); setNote(`Done. New balance: ${r.credits.toLocaleString()} credits.`); setAmount(""); setReason(""); load(); }
    catch (e) { setNote(e instanceof api.ApiError ? e.message : "Couldn't change the credits."); }
    finally { setBusy(false); }
  };
  if (!d) return <><button className="link-btn" onClick={onBack}>← All users</button><p className="disclaimer-note">{note || "Loading…"}</p></>;
  const u = d.user;
  return (
    <>
      <button className="link-btn" style={{ justifySelf: "start" }} onClick={onBack}>← All users</button>
      <div className="card" style={{ margin: 0 }}>
        <div style={{ fontWeight: 700, wordBreak: "break-all" }}>{u.saved ? u.email : "Phone-only account (no email yet)"}</div>
        <div className="plan-row-desc" style={{ whiteSpace: "normal" }}>{u.credits.toLocaleString()} credits · joined {when(u.createdAt)} · {u.verified ? "email verified" : "email not verified"}{u.owner ? " · owner" : ""}</div>
        {d.referral && (d.referral.invited > 0 || d.referral.invitedBy) && (
          <div className="plan-row-desc" style={{ whiteSpace: "normal" }}>
            {d.referral.invited > 0 && `Invited ${d.referral.invited} friend(s) · earned ${d.referral.earned.toLocaleString()} credits`}
            {d.referral.invited > 0 && d.referral.invitedBy && " · "}
            {d.referral.invitedBy && <>Invited by <button className="link-btn" style={{ padding: 0 }} onClick={() => onOpen(d.referral!.invitedBy!.id)}>{d.referral.invitedBy.email.endsWith("@vidora.local") ? "a phone-only account" : d.referral.invitedBy.email}</button>{d.referral.rewarded ? " (reward given)" : " (no purchase yet)"}</>}
          </div>
        )}
      </div>
      <div className="section-label" style={{ margin: 0 }}>Give or take back credits</div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 2fr", gap: 8 }}>
        <input style={field} inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ""))} placeholder="Credits" aria-label="Number of credits" />
        <input style={field} value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder="Reason, e.g. refund for failed video" aria-label="Reason" />
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
        <Button variant="primary" full disabled={busy} onClick={() => change(1)}>+ Add</Button>
        <Button variant="secondary" full disabled={busy} onClick={() => change(-1)}>− Remove</Button>
      </div>
      {note && <p className="plan-row-desc" style={{ margin: 0, whiteSpace: "normal" }}>{note}</p>}
      <div className="section-label" style={{ margin: 0 }}>Videos ({d.jobs.length})</div>
      {d.jobs.length ? <JobList jobs={d.jobs} /> : <p className="disclaimer-note">No videos yet.</p>}
      <div className="section-label" style={{ margin: 0 }}>Payments ({d.payments.length})</div>
      {d.payments.length ? <PayList pays={d.payments} /> : <p className="disclaimer-note">No payments yet.</p>}
    </>
  );
}

function JobList({ jobs, showWho }: { jobs: api.AdminJob[]; showWho?: boolean }) {
  return (
    <div className="plan-card" style={{ margin: 0 }}><div className="plan-rows">
      {jobs.map((j) => (
        <div key={j.id} className="plan-row" style={{ alignItems: "flex-start" }}>
          <div className="plan-row-body" style={{ flex: 1, minWidth: 0 }}>
            <div className="plan-row-name">{j.title}</div>
            <div className="plan-row-desc" style={{ whiteSpace: "normal" }}>
              <span style={{ color: statusColor(j.status ?? "FAILED") }}>{(j.status ?? "FAILED").toLowerCase()}</span> · {when(j.at)} · {j.credits} credits{showWho && j.email ? ` · ${j.email.endsWith("@vidora.local") ? "phone-only account" : j.email}` : ""}
            </div>
            {(j.error || j.note) && <div className="plan-row-desc" style={{ whiteSpace: "normal" }}>{j.error || j.note}</div>}
          </div>
          {j.resultAssetId && <a className="plan-row-edit" href={api.getAssetFileUrl(j.resultAssetId)} target="_blank" rel="noreferrer">watch</a>}
        </div>
      ))}
    </div></div>
  );
}
function PayList({ pays }: { pays: api.AdminPayment[] }) {
  return (
    <div className="plan-card" style={{ margin: 0 }}><div className="plan-rows">
      {pays.map((p) => (
        <div key={p.reference} className="plan-row">
          <div className="plan-row-body" style={{ flex: 1, minWidth: 0 }}>
            <div className="plan-row-name">{ngn(p.naira)} <span style={{ color: statusColor(p.status), fontWeight: 600, fontSize: 12 }}>{p.status}</span></div>
            <div className="plan-row-desc" style={{ whiteSpace: "normal" }}>{when(p.at)}{p.email ? ` · ${p.email.endsWith("@vidora.local") ? "phone-only account" : p.email}` : ""} · {p.reference}</div>
          </div>
        </div>
      ))}
    </div></div>
  );
}
function Payments() {
  const [list, setList] = useState<api.AdminPayment[] | null>(null);
  useEffect(() => { api.adminPayments().then(setList, () => setList([])); }, []);
  return !list ? <p className="disclaimer-note">Loading…</p> : list.length ? <PayList pays={list} /> : <p className="disclaimer-note">No payments yet.</p>;
}
function Failed() {
  const [list, setList] = useState<api.AdminJob[] | null>(null);
  useEffect(() => { api.adminFailed().then(setList, () => setList([])); }, []);
  return !list ? <p className="disclaimer-note">Loading…</p> : list.length ? (
    <>
      <p className="plan-row-desc" style={{ margin: 0, whiteSpace: "normal" }}>Credits for failed videos are given back automatically. Open a user under Users to add credits by hand.</p>
      <JobList jobs={list} showWho />
    </>
  ) : <p className="disclaimer-note">No failed videos.</p>;
}
