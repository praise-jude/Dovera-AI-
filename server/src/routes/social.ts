import express, { Router } from "express";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { db } from "../db.js";
import { requireAuth, type AuthedRequest } from "../lib/auth.js";
import { isOwner } from "./auth.js";
import { readFile } from "../lib/storage.js";
import { getSetting, seal } from "../lib/settings.js";
import { PUBLIC_URL, callbackUrl, hmac, same, youtubeCallbackUrl } from "../lib/socialLinks.js";
import { friendlyMetaError, listPages, loginUrl, metaApp, metaUser, parseSignedRequest, userTokenFromCode } from "../lib/meta.js";
import { kickAutopost } from "../worker/autopost.js";
import { friendlyYouTubeError, googleApp, loginUrl as youtubeLoginUrl, myChannels, tokensFromCode } from "../lib/youtube.js";

// Auto-posting finished adverts to the customer's own Facebook Pages, Instagram accounts and YouTube channels.
// Until Meta approves the app, only owners see it; the owner switches it on for everyone in the control center.
export const socialRouter = Router();

export async function autopostOpenTo(userId: string): Promise<boolean> {
  if ((await getSetting("autopost_public")) === "1") return true;
  const u = await db.user.findUnique({ where: { id: userId }, select: { email: true } });
  return !!u && isOwner(u.email);
}

socialRouter.get("/video/:postId/:exp/:sig.mp4", async (req, res) => {
  const { postId, exp, sig } = req.params as Record<string, string>;
  if (!/^\d+$/.test(exp) || Number(exp) * 1000 < Date.now() || !same(sig, hmac(`${postId}.${exp}`))) { res.status(404).end(); return; }
  const post = await db.socialPost.findUnique({ where: { id: postId }, select: { assetId: true, userId: true } });
  const asset = post && await db.asset.findFirst({ where: { id: post.assetId, userId: post.userId } });
  const file = asset && await readFile(asset.storagePath, req.headers.range);
  if (!file) { res.status(404).end(); return; }
  res.status(file.status);
  res.setHeader("Content-Type", asset!.mimeType || "video/mp4");
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Cache-Control", "private, no-store");
  if (file.contentRange) res.setHeader("Content-Range", file.contentRange);
  if (file.contentLength) res.setHeader("Content-Length", file.contentLength);
  const { Readable } = await import("node:stream");
  Readable.fromWeb(file.stream as import("node:stream/web").ReadableStream).pipe(res);
});

// ---- Connecting Facebook (the browser goes to Facebook and comes back here) ----
const back = (res: express.Response, q: Record<string, string>) => res.redirect(302, `${PUBLIC_URL()}/?${new URLSearchParams(q)}`);

socialRouter.get("/facebook/callback", async (req, res) => {
  const state = String(req.query.state ?? "");
  const [userId, exp, nonce, sig] = state.split(".");
  if (!userId || !exp || !nonce || !sig || !same(sig, hmac(`${userId}.${exp}.${nonce}`)) || Number(exp) * 1000 < Date.now()) {
    back(res, { autopost: "error", why: "That connection link expired. Please press Connect Facebook again." }); return;
  }
  if (req.query.error || !req.query.code) {
    back(res, { autopost: "error", why: "Facebook wasn't connected (it was cancelled)." }); return;
  }
  try {
    const app = await metaApp();
    if (!app) { back(res, { autopost: "error", why: "Auto-posting isn't set up yet." }); return; }
    const userToken = await userTokenFromCode(app, String(req.query.code), callbackUrl());
    const [me, pages] = await Promise.all([metaUser(userToken), listPages(userToken)]);
    if (!pages.length) { back(res, { autopost: "error", why: "No Facebook Page was shared with VIDORA. Connect again and tick your Page." }); return; }
    let n = 0;
    for (const p of pages) {
      const sealed = seal(p.token);
      const rows = [{ platform: "facebook", accountId: p.id, name: p.name, pictureUrl: p.picture ?? null }];
      if (p.instagram) rows.push({ platform: "instagram", accountId: p.instagram.id, name: `@${p.instagram.username}`, pictureUrl: p.instagram.picture ?? null });
      for (const r of rows) {
        await db.socialAccount.upsert({
          where: { userId_platform_accountId: { userId, platform: r.platform, accountId: r.accountId } },
          create: { userId, ...r, pageId: p.id, metaUserId: me.id, tokenSealed: sealed },
          update: { name: r.name, pictureUrl: r.pictureUrl, pageId: p.id, metaUserId: me.id, tokenSealed: sealed },
        });
        n++;
      }
    }
    console.log(`[autopost] ${userId} connected ${n} account(s)`);
    back(res, { autopost: "connected", n: String(n) });
  } catch (err) {
    console.error("[autopost] connect:", err instanceof Error ? err.message : err);
    back(res, { autopost: "error", why: friendlyMetaError(err) });
  }
});

// ---- Connecting YouTube (the browser goes to Google and comes back here) ----
socialRouter.get("/youtube/callback", async (req, res) => {
  const state = String(req.query.state ?? "");
  const [userId, exp, nonce, sig] = state.split(".");
  if (!userId || !exp || !nonce || !sig || !same(sig, hmac(`yt.${userId}.${exp}.${nonce}`)) || Number(exp) * 1000 < Date.now()) {
    back(res, { autopost: "error", why: "That connection link expired. Please press Connect YouTube again." }); return;
  }
  if (req.query.error || !req.query.code) {
    back(res, { autopost: "error", why: "YouTube wasn't connected (it was cancelled)." }); return;
  }
  try {
    const app = await googleApp();
    if (!app) { back(res, { autopost: "error", why: "YouTube posting isn't set up yet." }); return; }
    const t = await tokensFromCode(app, String(req.query.code), youtubeCallbackUrl());
    if (!t.refresh) { back(res, { autopost: "error", why: "Google didn't give VIDORA lasting access. Connect YouTube again and allow it." }); return; }
    const channels = await myChannels(t.access);
    if (!channels.length) { back(res, { autopost: "error", why: "This Google account has no YouTube channel yet. Create one on youtube.com, then connect again." }); return; }
    const sealed = seal(t.refresh);
    for (const c of channels) {
      await db.socialAccount.upsert({
        where: { userId_platform_accountId: { userId, platform: "youtube", accountId: c.id } },
        create: { userId, platform: "youtube", accountId: c.id, name: c.title, pictureUrl: c.picture ?? null, pageId: c.id, metaUserId: `google:${c.id}`, tokenSealed: sealed },
        update: { name: c.title, pictureUrl: c.picture ?? null, tokenSealed: sealed },
      });
    }
    console.log(`[autopost] ${userId} connected ${channels.length} YouTube channel(s)`);
    back(res, { autopost: "connected", n: String(channels.length) });
  } catch (err) {
    console.error("[autopost] youtube connect:", err instanceof Error ? err.message : err);
    back(res, { autopost: "error", why: friendlyYouTubeError(err) });
  }
});

// Meta calls these when someone removes VIDORA from their Facebook settings or asks for their data to be deleted:
// every Page and Instagram account they connected (and its saved key) is deleted.
const form = express.urlencoded({ extended: false, limit: "16kb" });
async function forgetMetaUser(signed: unknown): Promise<string | null> {
  const app = await metaApp();
  const data = app ? parseSignedRequest(String(signed ?? ""), app.secret) : null;
  if (!data?.user_id) return null;
  const r = await db.socialAccount.deleteMany({ where: { metaUserId: String(data.user_id) } });
  console.log(`[autopost] Meta asked to remove a user's data: ${r.count} account(s) deleted`);
  return String(data.user_id);
}
socialRouter.post("/facebook/deauthorize", form, async (req, res) => {
  await forgetMetaUser(req.body?.signed_request).catch(() => null);
  res.json({ ok: true });
});
socialRouter.post("/facebook/data-deletion", form, async (req, res) => {
  const who = await forgetMetaUser(req.body?.signed_request).catch(() => null);
  if (!who) { res.status(400).json({ error: "invalid request" }); return; }
  const code = randomBytes(8).toString("hex");
  res.json({ url: `${PUBLIC_URL()}/data-deletion.html?code=${code}`, confirmation_code: code });
});

// ---- Signed-in customers ----
const authed = Router();
authed.use(requireAuth);
socialRouter.use(authed);

const accountView = (a: { id: string; platform: string; name: string; pictureUrl: string | null }) => ({ id: a.id, platform: a.platform, name: a.name, picture: a.pictureUrl });
const postView = (p: any) => ({ id: p.id, platform: p.account?.platform, account: p.account?.name, jobId: p.jobId, caption: p.caption, at: p.scheduledAt, status: p.status, error: p.error, permalink: p.permalink, postedAt: p.postedAt });

authed.get("/status", async (req: AuthedRequest, res, next) => {
  try {
    const open = await autopostOpenTo(req.userId!);
    if (!open) { res.json({ available: false }); return; }
    const [app, yt, accounts, posts] = await Promise.all([
      metaApp(), googleApp(),
      db.socialAccount.findMany({ where: { userId: req.userId! }, orderBy: [{ platform: "asc" }, { name: "asc" }] }),
      db.socialPost.findMany({ where: { userId: req.userId! }, orderBy: { scheduledAt: "desc" }, take: 40, include: { account: { select: { platform: true, name: true } } } }),
    ]);
    res.json({ available: true, ready: !!app, youtubeReady: !!yt, accounts: accounts.map(accountView), posts: posts.map(postView) });
  } catch (err) { next(err); }
});

authed.post("/connect", async (req: AuthedRequest, res, next) => {
  try {
    if (!(await autopostOpenTo(req.userId!))) { res.status(404).json({ error: "Not found." }); return; }
    const exp = String(Math.floor(Date.now() / 1000) + 15 * 60), nonce = randomBytes(9).toString("base64url");
    if (req.body?.platform === "youtube") {
      const g = await googleApp();
      if (!g) { res.status(503).json({ error: "YouTube posting is being set up. Please check back soon." }); return; }
      const state = `${req.userId}.${exp}.${nonce}.${hmac(`yt.${req.userId}.${exp}.${nonce}`)}`;
      res.json({ url: youtubeLoginUrl(g.clientId, youtubeCallbackUrl(), state) }); return;
    }
    const app = await metaApp();
    if (!app) { res.status(503).json({ error: "Auto-posting is being set up. Please check back soon." }); return; }
    const state = `${req.userId}.${exp}.${nonce}.${hmac(`${req.userId}.${exp}.${nonce}`)}`;
    res.json({ url: loginUrl(app.appId, callbackUrl(), state) });
  } catch (err) { next(err); }
});

authed.delete("/accounts/:id", async (req: AuthedRequest, res) => {
  const r = await db.socialAccount.deleteMany({ where: { id: String(req.params.id), userId: req.userId! } });
  if (!r.count) { res.status(404).json({ error: "Account not found." }); return; }
  res.json({ ok: true });
});

const LIMITS: Record<string, number> = { facebook: 5000, instagram: 2200, youtube: 5000 };
const NAMES: Record<string, string> = { facebook: "Facebook", instagram: "Instagram", youtube: "YouTube" };
const scheduleSchema = z.object({
  jobId: z.string().min(1).max(60),
  when: z.string().datetime({ offset: true }).nullable().optional(),
  items: z.array(z.object({ accountId: z.string().min(1).max(60), caption: z.string().max(5000) })).min(1).max(20),
});
authed.post("/posts", async (req: AuthedRequest, res, next) => {
  try {
    if (!(await autopostOpenTo(req.userId!))) { res.status(404).json({ error: "Not found." }); return; }
    const b = scheduleSchema.safeParse(req.body ?? {});
    if (!b.success) { res.status(400).json({ error: "Choose at least one account." }); return; }
    const { jobId, items } = b.data;
    const when = b.data.when ? new Date(b.data.when) : new Date();
    if (when.getTime() < Date.now() - 5 * 60_000) { res.status(400).json({ error: "That time has already passed. Pick a time in the future." }); return; }
    if (when.getTime() > Date.now() + 60 * 86_400_000) { res.status(400).json({ error: "Posts can be planned up to 60 days ahead." }); return; }
    const job = await db.job.findFirst({ where: { id: jobId, project: { userId: req.userId! } }, select: { id: true, status: true, resultAssetId: true } });
    if (!job) { res.status(404).json({ error: "Video not found." }); return; }
    if (job.status !== "COMPLETED" || !job.resultAssetId) { res.status(400).json({ error: "This video isn't finished yet." }); return; }
    const accounts = await db.socialAccount.findMany({ where: { userId: req.userId!, id: { in: items.map((i) => i.accountId) } } });
    if (accounts.length !== new Set(items.map((i) => i.accountId)).size) { res.status(404).json({ error: "One of those accounts isn't connected any more. Refresh and try again." }); return; }
    const byId = new Map(accounts.map((a) => [a.id, a]));
    for (const i of items) {
      const a = byId.get(i.accountId)!;
      if (i.caption.length > (LIMITS[a.platform] ?? 2200)) { res.status(400).json({ error: `The ${NAMES[a.platform] ?? a.platform} caption is too long (${LIMITS[a.platform]} letters at most).` }); return; }
      if (a.platform === "youtube" && !i.caption.trim()) { res.status(400).json({ error: "Give the YouTube video a title (the first line)." }); return; }
    }
    const pending = await db.socialPost.count({ where: { userId: req.userId!, status: "scheduled" } });
    if (pending + items.length > 100) { res.status(429).json({ error: "You have 100 posts waiting already. Cancel some first." }); return; }
    const made = await db.$transaction(items.map((i) => db.socialPost.create({
      data: { userId: req.userId!, accountId: i.accountId, jobId: job.id, assetId: job.resultAssetId!, caption: i.caption.trim(), scheduledAt: when },
      include: { account: { select: { platform: true, name: true } } },
    })));
    if (when.getTime() <= Date.now() + 30_000) kickAutopost();
    res.status(201).json({ posts: made.map(postView) });
  } catch (err) { next(err); }
});

authed.post("/posts/:id/cancel", async (req: AuthedRequest, res) => {
  const r = await db.socialPost.updateMany({ where: { id: String(req.params.id), userId: req.userId!, status: "scheduled" }, data: { status: "cancelled" } });
  if (!r.count) { res.status(400).json({ error: "This post can't be cancelled (it was already posted or is being posted)." }); return; }
  res.json({ ok: true });
});

authed.post("/posts/:id/retry", async (req: AuthedRequest, res) => {
  const r = await db.socialPost.updateMany({ where: { id: String(req.params.id), userId: req.userId!, status: "failed" }, data: { status: "scheduled", scheduledAt: new Date(), error: null, attempts: 0 } });
  if (!r.count) { res.status(400).json({ error: "Only a failed post can be tried again." }); return; }
  kickAutopost();
  res.json({ ok: true });
});
