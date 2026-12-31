import { Router, type NextFunction, type Response } from "express";
import { z } from "zod";
import { db } from "../db.js";
import { requireAuth, type AuthedRequest } from "../lib/auth.js";
import { isFalConfigured } from "../lib/fal.js";
import { mailConfigured } from "../lib/mail.js";
import { isOwner } from "./auth.js";
import { getSecret, getSetting, setSetting } from "../lib/settings.js";
import { checkMetaApp } from "../lib/meta.js";
import { checkGoogleApp } from "../lib/youtube.js";
import { FAL_TOP_UP_URL, falBalance, falLowAt, saveFalBillingKey } from "../lib/falBalance.js";
import { PUBLIC_URL, callbackUrl, youtubeCallbackUrl } from "../lib/socialLinks.js";

// VIDORA admin control center: sales, users, videos and costs, for the owner accounts (OWNER_EMAILS) only. Everyone else
// gets 404, as if it didn't exist. Credits are worth about 1 US cent of fal.ai video each (25 credits = a 5-second 480p
// scene = $0.25), so fal spend is estimated from the credits charged.
export const adminRouter = Router();
adminRouter.use(requireAuth);
adminRouter.use(async (req: AuthedRequest, res: Response, next: NextFunction) => {
  const me = await db.user.findUnique({ where: { id: req.userId! }, select: { email: true } });
  if (!me || !isOwner(me.email)) { res.status(404).json({ error: "Not found." }); return; }
  next();
});

const DAY = 86_400_000;
const since = (days: number) => new Date(Date.now() - days * DAY);
const DEVICE = "@vidora.local";
const RUNNING = ["QUEUED", "ANALYZING", "GENERATING", "PROCESSING", "ADDING_AUDIO", "RENDERING", "EXPORTING"] as const;
const naira = (kobo: number | null | undefined) => Math.round((kobo ?? 0) / 100);
const dollarsFor = (credits: number | null | undefined) => Math.round((credits ?? 0)) / 100;
const dayKey = (d: Date) => new Date(d.getTime() + 3_600_000).toISOString().slice(0, 10); // Lagos day (UTC+1)

async function salesSince(from?: Date) {
  const a = await db.payment.aggregate({ where: { status: "success", ...(from ? { createdAt: { gte: from } } : {}) }, _sum: { amountKobo: true }, _count: true });
  return { naira: naira(a._sum.amountKobo), count: a._count };
}
async function usageSince(from: Date) {
  const [done, failed, credits] = await Promise.all([
    db.job.count({ where: { status: "COMPLETED", createdAt: { gte: from } } }),
    db.job.count({ where: { status: "FAILED", createdAt: { gte: from } } }),
    db.job.aggregate({ where: { status: "COMPLETED", createdAt: { gte: from } }, _sum: { creditsCharged: true } }),
  ]);
  const c = credits._sum.creditsCharged ?? 0;
  return { videos: done, failed, creditsUsed: c, falDollars: dollarsFor(c) };
}

adminRouter.get("/overview", async (_req, res) => { res.json(await overview()); });
export async function overview() {
  // Everything at once: the database is far away, so one round trip instead of five.
  const from = since(14);
  const [users, saved, verified, new1, new7, new30, today, week, month, all, use7, use30, running, payers, notPaid7, pays, joins, jobs] = await Promise.all([
    db.user.count(),
    db.user.count({ where: { NOT: { email: { endsWith: DEVICE } } } }),
    db.user.count({ where: { emailVerified: true } }),
    db.user.count({ where: { createdAt: { gte: since(1) } } }),
    db.user.count({ where: { createdAt: { gte: since(7) } } }),
    db.user.count({ where: { createdAt: { gte: since(30) } } }),
    salesSince(since(1)), salesSince(since(7)), salesSince(since(30)), salesSince(),
    usageSince(since(7)), usageSince(since(30)),
    db.job.count({ where: { status: { in: [...RUNNING] } } }),
    db.payment.groupBy({ by: ["userId"], where: { status: "success" } }).then((g) => g.length),
    db.payment.count({ where: { status: { not: "success" }, createdAt: { gte: since(7) } } }),
    // The last 14 days, day by day (Lagos time).
    db.payment.findMany({ where: { status: "success", createdAt: { gte: from } }, select: { createdAt: true, amountKobo: true } }),
    db.user.findMany({ where: { createdAt: { gte: from } }, select: { createdAt: true } }),
    db.job.findMany({ where: { createdAt: { gte: from }, status: { in: ["COMPLETED", "FAILED"] } }, select: { createdAt: true, status: true, creditsCharged: true } }),
  ]);
  const days = new Map<string, { day: string; naira: number; payments: number; newUsers: number; videos: number; failed: number; falDollars: number }>();
  for (let i = 13; i >= 0; i--) { const k = dayKey(new Date(Date.now() - i * DAY)); days.set(k, { day: k, naira: 0, payments: 0, newUsers: 0, videos: 0, failed: 0, falDollars: 0 }); }
  for (const p of pays) { const d = days.get(dayKey(p.createdAt)); if (d) { d.naira += naira(p.amountKobo); d.payments++; } }
  for (const u of joins) { const d = days.get(dayKey(u.createdAt)); if (d) d.newUsers++; }
  for (const j of jobs) { const d = days.get(dayKey(j.createdAt)); if (!d) continue; if (j.status === "COMPLETED") { d.videos++; d.falDollars = Math.round((d.falDollars + dollarsFor(j.creditsCharged)) * 100) / 100; } else d.failed++; }

  return {
    users: { total: users, saved, verified, new1, new7, new30, payers },
    sales: { today, week, month, all, notPaid7 },
    usage: { week: use7, month: use30, running },
    days: [...days.values()].reverse(),
    services: {
      video: isFalConfigured(), ai: !!process.env.GEMINI_API_KEY, email: mailConfigured(), payments: !!process.env.KORAPAY_SECRET_KEY,
    },
  };
}

adminRouter.get("/payments", async (_req, res) => {
  const list = await db.payment.findMany({ orderBy: { createdAt: "desc" }, take: 50, include: { user: { select: { email: true, id: true } } } });
  res.json({ payments: list.map((p) => ({ reference: p.reference, naira: naira(p.amountKobo), status: p.status, purpose: p.purpose, at: p.createdAt, userId: p.user.id, email: p.user.email })) });
});

adminRouter.get("/users", async (req, res) => {
  const q = String(req.query.q ?? "").trim().toLowerCase().slice(0, 80);
  const onlySaved = req.query.saved === "1";
  const where = {
    ...(q ? { email: { contains: q } } : {}),
    ...(onlySaved && !q ? { NOT: { email: { endsWith: DEVICE } } } : {}),
  };
  const users = await db.user.findMany({ where, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, email: true, credits: true, createdAt: true, emailVerified: true, _count: { select: { projects: true } } } });
  const paid = await db.payment.groupBy({ by: ["userId"], where: { status: "success", userId: { in: users.map((u) => u.id) } }, _sum: { amountKobo: true } });
  const paidBy = new Map(paid.map((p) => [p.userId, naira(p._sum.amountKobo)]));
  res.json({ users: users.map((u) => ({ id: u.id, email: u.email, saved: !u.email.endsWith(DEVICE), verified: u.emailVerified, credits: u.credits, joined: u.createdAt, projects: u._count.projects, paidNaira: paidBy.get(u.id) ?? 0, owner: isOwner(u.email) })) });
});

adminRouter.get("/users/:id", async (req, res) => {
  const u = await db.user.findUnique({ where: { id: String(req.params.id) }, select: { id: true, email: true, credits: true, createdAt: true, emailVerified: true, plan: true, referredById: true, referralEarned: true, referralRewardedAt: true } });
  if (!u) { res.status(404).json({ error: "User not found." }); return; }
  const [jobs, payments, invited, inviter] = await Promise.all([
    db.job.findMany({ where: { project: { userId: u.id } }, orderBy: { createdAt: "desc" }, take: 20, select: { id: true, type: true, status: true, createdAt: true, creditsCharged: true, creditsEstimated: true, error: true, statusMessage: true, resultAssetId: true, project: { select: { name: true } } } }),
    db.payment.findMany({ where: { userId: u.id }, orderBy: { createdAt: "desc" }, take: 20 }),
    db.user.count({ where: { referredById: u.id } }),
    u.referredById ? db.user.findUnique({ where: { id: u.referredById }, select: { id: true, email: true } }) : null,
  ]);
  res.json({
    user: { ...u, saved: !u.email.endsWith(DEVICE), owner: isOwner(u.email) },
    referral: { invited, earned: u.referralEarned, invitedBy: inviter ? { id: inviter.id, email: inviter.email } : null, rewarded: !!u.referralRewardedAt },
    jobs: jobs.map((j) => ({ id: j.id, type: j.type, status: j.status, at: j.createdAt, credits: j.status === "COMPLETED" ? j.creditsCharged : j.creditsEstimated, title: j.project.name, note: j.error ?? j.statusMessage, resultAssetId: j.resultAssetId })),
    payments: payments.map((p) => ({ reference: p.reference, naira: naira(p.amountKobo), status: p.status, at: p.createdAt })),
  });
});

// Give or take back credits (a refund, a gift, a correction). The balance never goes below 0. Each change is written to
// the server log with who did it and why.
const creditSchema = z.object({ change: z.number().int().min(-1_000_000).max(1_000_000).refine((n) => n !== 0, "Enter how many credits to add or remove."), reason: z.string().trim().min(3, "Write a short reason.").max(200) });
adminRouter.post("/users/:id/credits", async (req: AuthedRequest, res) => {
  const b = creditSchema.safeParse(req.body ?? {});
  if (!b.success) { res.status(400).json({ error: b.error.issues[0]?.message ?? "Check the amount." }); return; }
  const id = String(req.params.id);
  const u = await db.user.findUnique({ where: { id }, select: { credits: true, email: true } });
  if (!u) { res.status(404).json({ error: "User not found." }); return; }
  const next = Math.max(0, u.credits + b.data.change);
  const updated = await db.user.update({ where: { id }, data: { credits: next } });
  console.log(`[admin] ${req.userId} changed credits of ${id} by ${b.data.change} (${u.credits} → ${next}): ${b.data.reason}`);
  res.json({ credits: updated.credits });
});

adminRouter.get("/failed", async (_req, res) => {
  const jobs = await db.job.findMany({ where: { status: "FAILED" }, orderBy: { createdAt: "desc" }, take: 30, select: { id: true, type: true, createdAt: true, error: true, creditsEstimated: true, project: { select: { name: true, user: { select: { id: true, email: true } } } } } });
  res.json({ jobs: jobs.map((j) => ({ id: j.id, type: j.type, at: j.createdAt, error: j.error, credits: j.creditsEstimated, title: j.project.name, userId: j.project.user.id, email: j.project.user.email })) });
});

// ---- Auto-posting settings: the Meta app keys and whether every customer sees Auto-post ----
const autopostSchema = z.object({
  appId: z.string().trim().regex(/^\d{6,25}$/, "The App ID is the long number at the top of your Meta app.").optional(),
  secret: z.string().trim().regex(/^[a-f0-9]{32}$/i, "The App secret is 32 letters and numbers (Meta app → App settings → Basic → Show).").optional(),
  public: z.boolean().optional(),
  clear: z.boolean().optional(),
  googleClientId: z.string().trim().regex(/^[\w.-]{10,200}\.apps\.googleusercontent\.com$/, "The Client ID ends in .apps.googleusercontent.com (Google Cloud → APIs & Services → Credentials).").optional(),
  googleSecret: z.string().trim().min(10, "Paste the whole client secret.").max(200).optional(),
  clearGoogle: z.boolean().optional(),
});
async function autopostInfo() {
  const [appId, secretSet, pub, googleClientId, googleSecretSet, accounts, people, waiting, posted, failed] = await Promise.all([
    getSetting("meta_app_id"), getSecret("meta_app_secret").then((s) => !!s), getSetting("autopost_public"),
    getSetting("google_client_id"), getSecret("google_client_secret").then((s) => !!s),
    db.socialAccount.count(), db.socialAccount.groupBy({ by: ["userId"] }).then((r) => r.length),
    db.socialPost.count({ where: { status: "scheduled" } }), db.socialPost.count({ where: { status: "posted" } }), db.socialPost.count({ where: { status: "failed" } }),
  ]);
  const site = PUBLIC_URL();
  return {
    appId: process.env.META_APP_ID || appId, secretSet: !!process.env.META_APP_SECRET || secretSet, fromEnv: !!process.env.META_APP_ID,
    public: pub === "1",
    google: { clientId: process.env.GOOGLE_CLIENT_ID || googleClientId, secretSet: !!process.env.GOOGLE_CLIENT_SECRET || googleSecretSet, fromEnv: !!process.env.GOOGLE_CLIENT_ID, redirect: youtubeCallbackUrl(), origin: site },
    urls: { redirect: callbackUrl(), deauthorize: callbackUrl().replace(/callback$/, "deauthorize"), dataDeletion: callbackUrl().replace(/callback$/, "data-deletion"), privacy: `${site}/privacy.html`, terms: `${site}/terms.html`, site },
    stats: { accounts, people, waiting, posted, failed },
  };
}
adminRouter.get("/autopost", async (_req, res) => { res.json(await autopostInfo()); });
adminRouter.post("/autopost", async (req: AuthedRequest, res) => {
  const b = autopostSchema.safeParse(req.body ?? {});
  if (!b.success) { res.status(400).json({ error: b.error.issues[0]?.message ?? "Check the values." }); return; }
  const { appId, secret, public: pub, clear, googleClientId, googleSecret, clearGoogle } = b.data;
  if (clearGoogle) {
    await setSetting("google_client_id", null); await setSetting("google_client_secret", null);
    console.log(`[admin] ${req.userId} removed the Google (YouTube) keys`);
    res.json(await autopostInfo()); return;
  }
  if (googleClientId || googleSecret) {
    const id = googleClientId ?? (await getSetting("google_client_id")), sec = googleSecret ?? (await getSecret("google_client_secret"));
    if (!id || !sec) { res.status(400).json({ error: "Enter both the Client ID and the Client secret." }); return; }
    let ok = false;
    try { ok = await checkGoogleApp(id, sec, youtubeCallbackUrl()); } catch { /* answered below */ }
    if (!ok) { res.status(400).json({ error: "Google didn't accept that Client ID and secret together. Copy them again from Credentials → your OAuth client (type: Web application)." }); return; }
    await setSetting("google_client_id", id); await setSetting("google_client_secret", sec, true);
    console.log(`[admin] ${req.userId} saved the Google (YouTube) keys`);
  }
  if (clear) {
    await setSetting("meta_app_id", null); await setSetting("meta_app_secret", null); await setSetting("autopost_public", null);
    console.log(`[admin] ${req.userId} removed the Meta app keys`);
    res.json(await autopostInfo()); return;
  }
  if (appId || secret) {
    const id = appId ?? (await getSetting("meta_app_id")), sec = secret ?? (await getSecret("meta_app_secret"));
    if (!id || !sec) { res.status(400).json({ error: "Enter both the App ID and the App secret." }); return; }
    let name: string;
    try { name = await checkMetaApp(id, sec); }
    catch { res.status(400).json({ error: "Meta didn't accept that App ID and secret together. Copy them again from App settings → Basic." }); return; }
    await setSetting("meta_app_id", id); await setSetting("meta_app_secret", sec, true);
    console.log(`[admin] ${req.userId} saved the Meta app keys (${name})`);
  }
  if (pub !== undefined) {
    await setSetting("autopost_public", pub ? "1" : null);
    console.log(`[admin] ${req.userId} turned auto-posting ${pub ? "on for every customer" : "to owners only"}`);
  }
  res.json(await autopostInfo());
});

// ---- fal.ai balance ----
const falSchema = z.object({
  key: z.string().trim().min(10, "Paste the whole fal key.").max(300).optional(),
  lowAt: z.number().min(1).max(100_000).optional(),
  clear: z.boolean().optional(),
});
export async function falInfo(fresh = false) {
  const [b, lowAt, keySet] = await Promise.all([falBalance(fresh), falLowAt(), getSecret("fal_billing_key").then((k) => !!k)]);
  return { ...b, lowAt, low: b.ok && b.balance < lowAt, keySet, topUpUrl: FAL_TOP_UP_URL };
}
adminRouter.get("/fal", async (req, res) => { res.json(await falInfo(req.query.fresh === "1")); });
adminRouter.post("/fal", async (req: AuthedRequest, res) => {
  const b = falSchema.safeParse(req.body ?? {});
  if (!b.success) { res.status(400).json({ error: b.error.issues[0]?.message ?? "Check the values." }); return; }
  if (b.data.lowAt !== undefined) await setSetting("fal_low_at", String(b.data.lowAt));
  if (b.data.clear) { await saveFalBillingKey(null); console.log(`[admin] ${req.userId} removed the fal billing key`); }
  if (b.data.key) {
    const r = await saveFalBillingKey(b.data.key);
    if (!r.ok) {
      res.status(400).json({ error: r.why === "no-permission" ? "fal says this key can't read the balance. Make the key with the READONLY or BILLING scope." : r.why === "bad-key" ? "fal didn't accept that key. Copy it again (the whole key, with the : in the middle)." : "Couldn't reach fal.ai. Try again in a minute." });
      return;
    }
    console.log(`[admin] ${req.userId} saved a fal billing key`);
  }
  res.json(await falInfo());
});
