import crypto from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import { db } from "../db.js";
import { falInfo, overview } from "./admin.js";
import { packs } from "./billing.js";
import { isOwner } from "./auth.js";
import { userForEmail } from "../lib/royalman.js";
import { rewardReferral } from "../lib/referrals.js";
import { z } from "zod";
import { waitUntil } from "@vercel/functions";
import { isFalConfigured } from "../lib/fal.js";
import { planVideo, SCENE_SECONDS } from "../lib/planner.js";
import { blockedReason } from "../lib/promptGuard.js";
import { runDirectorJob, type DirectorParams } from "../worker/director.js";
import { creditsPerScene } from "./director.js";
import { readFile } from "../lib/storage.js";
import { LANG_IDS, type LangId } from "../lib/languages.js";

// For the Royalman Cloud admin control center (royalmancloud.com admin → Vidora), server to server: a read-only
// summary of sales, users, videos and the fal.ai balance. Only a request with the shared token VIDORA_SERVICE_TOKEN
// (also in Royalman's .env.production) gets in; without the token set, this doesn't exist (404).
export const serviceRouter = Router();
serviceRouter.use((req: Request, res: Response, next: NextFunction) => {
  const want = process.env.VIDORA_SERVICE_TOKEN ?? "";
  const got = String(req.headers["x-royalman-token"] ?? "");
  const ok = want.length >= 32 && got.length === want.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
  if (!ok) { res.status(404).json({ error: "Not found." }); return; }
  next();
});

serviceRouter.get("/summary", async (_req, res) => {
  const [o, fal, pays] = await Promise.all([
    overview(),
    falInfo().catch(() => null),
    db.payment.findMany({ where: { status: "success" }, orderBy: { createdAt: "desc" }, take: 10, include: { user: { select: { email: true } } } }),
  ]);
  res.json({ ...o, fal, payments: pays.map((p) => ({ naira: Math.round(p.amountKobo / 100), purpose: p.purpose, at: p.createdAt, email: p.user.email })) });
});

// royalmancloud.com → My account → Vidora AI video: the packs and this customer's credits (null: no Vidora account yet).
serviceRouter.post("/account", async (req, res) => {
  const email = String(req.body?.email ?? "").trim().toLowerCase();
  if (!email.includes("@")) { res.status(400).json({ error: "email needed" }); return; }
  const user = await db.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } } });
  const bought = user ? await db.payment.findMany({ where: { userId: user.id, purpose: "credits", status: "success" }, orderBy: { createdAt: "desc" }, take: 10 }) : [];
  res.json({
    packs: packs(),
    credits: user ? (isOwner(user.email) ? null : user.credits) : 0,
    owner: user ? isOwner(user.email) : false,
    history: bought.map((p) => ({ naira: Math.round(p.amountKobo / 100), credits: (p.raw as { credits?: number } | null)?.credits ?? 0, at: p.createdAt })),
  });
});

// Royalman Cloud has taken the money from the customer's wallet: add the pack's credits to the Vidora account with
// that email (made if needed). Once per reference, so Royalman can safely ask again; the price must match the pack.
serviceRouter.post("/credit", async (req, res) => {
  const b = req.body ?? {};
  const email = String(b.email ?? "").trim().toLowerCase();
  const reference = String(b.reference ?? "");
  const pack = packs().find((p) => p.id === b.packId);
  if (!/^rc_[a-z0-9]{8,64}$/.test(reference) || !email.includes("@") || email.endsWith("@vidora.local")) { res.status(400).json({ error: "bad request" }); return; }
  if (!pack || Number(b.naira) !== pack.naira) { res.status(409).json({ error: "that pack or price has changed" }); return; }
  const done = await db.payment.findUnique({ where: { reference } });
  if (done) {
    const u = await db.user.findUnique({ where: { id: done.userId } });
    res.json({ ok: true, again: true, credits: pack.credits, balance: u?.credits ?? 0 });
    return;
  }
  const user = await userForEmail(email, typeof b.name === "string" ? b.name : "");
  const given = await db.$transaction(async (tx) => {
    await tx.payment.create({ data: { userId: user.id, reference, amountKobo: pack.naira * 100, currency: "NGN", status: "success", purpose: "credits", raw: { pack: pack.id, credits: pack.credits, via: "royalman-wallet" } } });
    const u = await tx.user.update({ where: { id: user.id }, data: { credits: { increment: pack.credits } } });
    const ref = await rewardReferral(tx, user.id, pack.credits);
    return { balance: u.credits + ref.friendBonus, bonus: ref.friendBonus };
  }).catch(async (err) => {
    // The same reference at the same moment: the other request added the credits.
    if (await db.payment.findUnique({ where: { reference } })) return null;
    throw err;
  });
  if (!given) { res.json({ ok: true, again: true, credits: pack.credits }); return; }
  res.json({ ok: true, credits: pack.credits + given.bonus, balance: given.balance });
});

// Did a credit with this reference go through? (Royalman asks when an answer was lost, before giving money back.)
serviceRouter.get("/credit/:reference", async (req, res) => {
  const p = await db.payment.findUnique({ where: { reference: String(req.params.reference) } });
  res.json({ found: !!p && p.status === "success" });
});

// ---- Royalman AI API: videos (royalmancloud.com POST /api/v1/ai/videos) ----
// The developer has paid Royalman from their wallet. The Director films it in the Vidora account with their email
// (so it's in their Vidora app too). No Vidora credits move (creditsEstimated 0, so nothing is refunded here):
// Royalman gives back the naira for any scene that couldn't be filmed (scenes vs scenesFilmed below).
const videoSchema = z.object({
  email: z.string().email().max(200),
  name: z.string().max(80).optional(),
  reference: z.string().regex(/^rcv_[a-z0-9]{8,64}$/),
  idea: z.string().trim().min(5).max(3000),
  seconds: z.number().int().min(SCENE_SECONDS).max(60).refine((n) => n % SCENE_SECONDS === 0),
  ratio: z.enum(["9:16", "16:9", "1:1"]).default("9:16"),
  resolution: z.enum(["480p", "720p"]).default("480p"),
  language: z.enum(LANG_IDS as [LangId, ...LangId[]]).default("en"),
  voice: z.boolean().default(true),
});
const apiJob = (reference: string) => db.job.findFirst({ where: { params: { path: ["apiRef"], equals: reference } }, include: { resultAsset: true } });
function videoOut(job: NonNullable<Awaited<ReturnType<typeof apiJob>>>) {
  const p = job.params as unknown as DirectorParams & { apiRef: string };
  const scenes = p.scenes.length;
  const filmed = job.status === "COMPLETED" ? Math.min(scenes, Math.round((job.creditsCharged ?? 0) / (p.creditsPerScene || 1))) : 0;
  return { reference: p.apiRef, status: job.status, progress: job.progress ?? 0, message: job.statusMessage ?? "", error: job.status === "FAILED" ? (job.error ?? "failed") : null,
    title: p.title, scenes, scenesFilmed: filmed, seconds: scenes * SCENE_SECONDS, ready: job.status === "COMPLETED" && !!job.resultAsset, sizeBytes: job.resultAsset?.sizeBytes ?? null };
}

serviceRouter.post("/video", async (req, res) => {
  const b = videoSchema.safeParse(req.body ?? {});
  if (!b.success) { res.status(400).json({ error: "bad request" }); return; }
  const d = b.data;
  const had = await apiJob(d.reference);
  if (had) { res.json({ ...videoOut(had), again: true }); return; }
  if (!isFalConfigured()) { res.status(503).json({ error: "video isn't available right now" }); return; }
  const blocked = blockedReason(d.idea);
  if (blocked) { res.status(422).json({ error: blocked, refused: true }); return; }
  const plan = await planVideo(d.idea, d.seconds, { ratio: d.ratio, language: d.language });
  const scenes = plan.scenes.slice(0, d.seconds / SCENE_SECONDS);
  const blockedPlan = blockedReason(...scenes.map((s) => s.shot), ...scenes.map((s) => s.caption), ...scenes.map((s) => s.voice), plan.title);
  if (blockedPlan) { res.status(422).json({ error: blockedPlan, refused: true }); return; }
  const user = await userForEmail(d.email.toLowerCase(), d.name ?? "");
  const project = await db.project.create({ data: { userId: user.id, name: (plan.title || "API video").slice(0, 100) } });
  const params = { director: true, idea: d.idea, title: plan.title || "API video", scenes, ratio: d.ratio, resolution: d.resolution, language: d.language,
    ...(d.voice ? { voice: "deep" } : {}), creditsPerScene: creditsPerScene(d.resolution), apiRef: d.reference, via: "royalman-ai-api" };
  const job = await db.job.create({ data: { projectId: project.id, type: "TEXT_TO_VIDEO", provider: "fal", status: "QUEUED", statusMessage: "Waiting to start", params: params as object, creditsEstimated: 0 } });
  // No "your video is ready" email: the developer's app asks for the status.
  waitUntil(runDirectorJob(job.id));
  res.status(202).json(videoOut({ ...job, resultAsset: null }));
});

serviceRouter.get("/video/:reference", async (req, res) => {
  const job = await apiJob(String(req.params.reference));
  if (!job) { res.status(404).json({ error: "not found" }); return; }
  res.json(videoOut(job));
});

serviceRouter.get("/video/:reference/file", async (req, res) => {
  const job = await apiJob(String(req.params.reference));
  if (!job?.resultAsset) { res.status(404).json({ error: "not ready" }); return; }
  const result = await readFile(job.resultAsset.storagePath, req.headers.range);
  if (!result) { res.status(404).json({ error: "file missing" }); return; }
  res.status(result.status);
  res.setHeader("Content-Type", job.resultAsset.mimeType);
  res.setHeader("Accept-Ranges", "bytes");
  if (result.contentRange) res.setHeader("Content-Range", result.contentRange);
  if (result.contentLength) res.setHeader("Content-Length", result.contentLength);
  const { Readable } = await import("node:stream");
  Readable.fromWeb(result.stream as import("node:stream/web").ReadableStream).pipe(res);
});
