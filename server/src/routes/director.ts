import { Router } from "express";
import { z } from "zod";
import { waitUntil } from "@vercel/functions";
import { db } from "../db.js";
import { requireAuth, type AuthedRequest } from "../lib/auth.js";
import { falCreditMultiplierFor, isFalConfigured } from "../lib/fal.js";
import { MAX_SCENES, planVideo, SCENE_SECONDS } from "../lib/planner.js";
import { blockedReason } from "../lib/promptGuard.js";
import { speak, VOICE_IDS, VOICES, type VoiceId } from "../lib/voice.js";
import { runDirectorJob, type DirectorParams } from "../worker/director.js";
import { loadBrand } from "./brand.js";
import { notifyJobDone } from "../lib/notify.js";
import { templateList, templatePlan } from "../lib/templates.js";
import { LANG_IDS, LANGUAGES, type LangId } from "../lib/languages.js";
import { translatePlan } from "../lib/planner.js";
const langSchema = z.enum(LANG_IDS as [LangId, ...LangId[]]).default("en");

// VIDORA Director: paste an idea → a shot list (POST /director/plan, free) → edit it → a real advert made of AI
// video clips (POST /director/render, paid in credits, shown before anything is charged).
export const directorRouter = Router();
directorRouter.use(requireAuth);

// Same rate as a single AI clip (5 credits a second at 480p; 720p ×2, 1080p ×3), so prices stay consistent.
const CREDITS_PER_SECOND = 5;
export const creditsPerScene = (resolution: "480p" | "720p" | "1080p") => SCENE_SECONDS * CREDITS_PER_SECOND * falCreditMultiplierFor(resolution);
// "You on camera" (a talking photo) costs fal $0.08 a second at 480p and $0.15 at 720p, its best; same rate of 1 credit a cent.
export const creditsPerPresenterScene = (resolution: "480p" | "720p" | "1080p") => SCENE_SECONDS * (resolution === "480p" ? 8 : 15);
const presenterPrices = () => ({ "480p": creditsPerPresenterScene("480p"), "720p": creditsPerPresenterScene("720p"), "1080p": creditsPerPresenterScene("1080p") });

const planSchema = z.object({
  idea: z.string().trim().min(5, "Describe your video in a sentence or two.").max(8000, "That's very long — please keep the idea under 8,000 characters."),
  seconds: z.number().int().min(5).max(MAX_SCENES * SCENE_SECONDS).default(10),
  ratio: z.enum(["9:16", "16:9", "1:1"]).default("9:16"),
  language: langSchema,
  // An industry template: written scenes filled in with the business's details (see lib/templates.ts).
  template: z.object({
    id: z.string().max(30),
    name: z.string().trim().min(2, "Write your business name.").max(40, "Keep the business name under 40 characters."),
    offer: z.string().trim().min(3, "Write what you sell or offer.").max(120, "Keep what you offer under 120 characters.")
      .refine((s) => !/@|\b\d{7,}\b|\.(com|ng|net|org)\b/i.test(s), "Write what you sell here (e.g. web hosting and business email). Your email, phone or website goes in the last box."),
    city: z.string().trim().max(30).default("Lagos"),
    contact: z.string().trim().max(40, "Keep the phone or website under 40 characters.").default(""),
  }).optional(),
});

directorRouter.post("/plan", async (req: AuthedRequest, res) => {
  const b = planSchema.safeParse(req.body ?? {});
  if (!b.success) { res.status(400).json({ error: b.error.issues[0]?.message ?? "Describe your video." }); return; }
  const blockedIdea = blockedReason(b.data.idea);
  if (blockedIdea) { res.status(400).json({ error: blockedIdea }); return; }
  const t = b.data.template;
  if (t) {
    const blocked = blockedReason(t.name, t.offer, t.city, t.contact);
    if (blocked) { res.status(400).json({ error: blocked }); return; }
  }
  const language = b.data.language;
  const written = t ? await templatePlan(t.id, { name: t.name, offer: t.offer, city: t.city || "Lagos", contact: t.contact }, b.data.seconds, b.data.ratio, language) : null;
  const plan = written
    ? (written.by === "template" ? await translatePlan(written, language) : written)
    : await planVideo(b.data.idea, b.data.seconds, { ratio: b.data.ratio, language });
  const user = await db.user.findUniqueOrThrow({ where: { id: req.userId! } });
  res.json({ plan, ready: isFalConfigured(), credits: user.credits, prices: { "480p": creditsPerScene("480p"), "720p": creditsPerScene("720p"), "1080p": creditsPerScene("1080p") }, presenterPrices: presenterPrices(), sceneSeconds: SCENE_SECONDS, maxScenes: MAX_SCENES });
});

directorRouter.get("/templates", (_req, res) => { res.json({ templates: templateList() }); });
directorRouter.get("/languages", (_req, res) => { res.json({ languages: LANG_IDS.map((id) => ({ id, name: LANGUAGES[id].name, voiceBeta: LANGUAGES[id].voiceBeta })) }); });

// The voices, and a short free sample of one, so the customer hears it before filming.
directorRouter.get("/voices", (_req, res) => { res.json({ voices: VOICE_IDS.map((id) => ({ id, label: VOICES[id].label })) }); });
const previews = new Map<string, number[]>();
directorRouter.post("/voice-preview", async (req: AuthedRequest, res) => {
  const b = z.object({ voice: z.enum(VOICE_IDS as [VoiceId, ...VoiceId[]]), text: z.string().trim().min(2).max(160), language: langSchema }).safeParse(req.body ?? {});
  if (!b.success) { res.status(400).json({ error: "Choose a voice and a line to hear." }); return; }
  if (blockedReason(b.data.text)) { res.status(400).json({ error: "That line can't be read out." }); return; }
  // At most 10 samples a minute per person (the free Gemini voice has a daily limit shared by everyone).
  const now = Date.now(), recent = (previews.get(req.userId!) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= 10) { res.status(429).json({ error: "Please wait a minute before trying more voices." }); return; }
  previews.set(req.userId!, [...recent, now]);
  try {
    const wav = await speak(b.data.text, b.data.voice, fetch, b.data.language);
    res.set({ "content-type": "audio/wav", "cache-control": "no-store" }).send(wav);
  } catch (err) {
    console.error("[voice-preview]", err);
    res.status(503).json({ error: "The voice is busy right now — try again in a moment." });
  }
});

const sceneSchema = z.object({ shot: z.string().trim().min(10).max(900), caption: z.string().trim().max(60).default(""), voice: z.string().trim().max(160).default(""), presenter: z.boolean().optional() });
const renderSchema = z.object({
  projectId: z.string().optional(),
  idea: z.string().trim().max(8000).default(""),
  title: z.string().trim().min(1).max(100).default("My advert"),
  scenes: z.array(sceneSchema).min(1).max(MAX_SCENES),
  ratio: z.enum(["9:16", "16:9", "1:1"]).default("9:16"),
  resolution: z.enum(["480p", "720p", "1080p"]).default("480p"),
  endCard: z.object({ text: z.string().trim().min(1).max(60), sub: z.string().trim().max(80).optional(), brandImage: z.string().regex(/^[a-z-]{2,30}$/).optional() }).optional(),
  musicAssetId: z.string().optional(),
  voice: z.enum(VOICE_IDS as [VoiceId, ...VoiceId[]]).optional(),
  language: langSchema,
  presenterAssetId: z.string().optional(),
  presenterConsent: z.boolean().optional(),
  useBrand: z.boolean().optional(),
  posts: z.any().optional(),
});

directorRouter.post("/render", async (req: AuthedRequest, res) => {
  const b = renderSchema.safeParse(req.body ?? {});
  if (!b.success) { res.status(400).json({ error: b.error.issues[0]?.message ?? "Check your scenes." }); return; }
  if (!isFalConfigured()) { res.status(503).json({ error: "Real AI video isn't switched on yet. Please try again shortly." }); return; }
  const d = b.data;
  const blocked = blockedReason(...d.scenes.map((s) => s.shot), ...d.scenes.map((s) => s.caption), ...d.scenes.map((s) => s.voice), d.title);
  if (blocked) { res.status(400).json({ error: blocked }); return; }
  // "You on camera": a photo of the customer (or someone who said yes) speaks the scene's voice line.
  const presenting = d.scenes.some((s) => s.presenter);
  if (presenting) {
    if (!d.voice) { res.status(400).json({ error: "Choose a voice for your presenter scenes." }); return; }
    if (d.scenes.some((s) => s.presenter && !s.voice)) { res.status(400).json({ error: "Write what you say in every presenter scene." }); return; }
    if (d.presenterConsent !== true) { res.status(400).json({ error: "Confirm the photo is you, or someone who agreed to be in your advert." }); return; }
    const photo = d.presenterAssetId ? await db.asset.findFirst({ where: { id: d.presenterAssetId, userId: req.userId!, kind: "IMAGE" } }) : null;
    if (!photo) { res.status(400).json({ error: "Choose the photo for your presenter scenes." }); return; }
  }
  // Brand kit: read from the customer's saved kit (not from the request), copied into the order so later edits
  // to the kit don't change this advert or its re-filmed versions.
  const kit = d.useBrand ? await loadBrand(req.userId!) : null;
  const perScene = creditsPerScene(d.resolution);
  const perPresenter = creditsPerPresenterScene(d.resolution);
  const estimate = d.scenes.reduce((sum, s) => sum + (s.presenter ? perPresenter : perScene), 0);
  let project = d.projectId ? await db.project.findFirst({ where: { id: d.projectId, userId: req.userId! } }) : null;
  if (d.projectId && !project) { res.status(404).json({ error: "Project not found." }); return; }
  // Credits are taken now (so two adverts at once can't spend the same credits) and given back for any scene that fails.
  const took = await db.user.updateMany({ where: { id: req.userId!, credits: { gte: estimate } }, data: { credits: { decrement: estimate } } });
  if (took.count !== 1) {
    const user = await db.user.findUniqueOrThrow({ where: { id: req.userId! } });
    res.status(402).json({ error: "Not enough credits for this advert.", creditsRequired: estimate, creditsAvailable: user.credits });
    return;
  }
  try {
    project ??= await db.project.create({ data: { userId: req.userId!, name: d.title } });
    const params: DirectorParams = { director: true, idea: d.idea, title: d.title, scenes: d.scenes, ratio: d.ratio, resolution: d.resolution, endCard: d.endCard, musicAssetId: d.musicAssetId, voice: d.voice, language: d.language, posts: d.posts, creditsPerScene: perScene,
      ...(presenting ? { presenterAssetId: d.presenterAssetId, creditsPerPresenterScene: perPresenter } : {}),
      ...(kit ? { brand: { color: kit.color, ...(kit.logoAssetId ? { logoAssetId: kit.logoAssetId } : {}) } } : {}) };
    const job = await db.job.create({ data: { projectId: project.id, type: "TEXT_TO_VIDEO", provider: "fal", status: "QUEUED", statusMessage: "Waiting to start", params: params as object, creditsEstimated: estimate } });
    waitUntil(runDirectorJob(job.id).then(() => notifyJobDone(job.id)));
    res.status(202).json({ job, projectId: project.id, creditsEstimated: estimate });
  } catch (err) {
    await db.user.update({ where: { id: req.userId! }, data: { credits: { increment: estimate } } }).catch(() => {});
    throw err;
  }
});

// Re-film one scene of a finished advert: only that scene is filmed (and paid for) again, at the advert's own price;
// the other scenes, voices, music and end card are reused, and the result is saved as a new version.
const refilmSchema = z.object({
  jobId: z.string().min(1),
  scene: z.number().int().min(0),
  shot: z.string().trim().min(10, "Describe the scene in a few words (at least 10 letters).").max(900),
  caption: z.string().trim().max(60).default(""),
  voice: z.string().trim().max(160).default(""),
});
directorRouter.post("/refilm", async (req: AuthedRequest, res) => {
  const b = refilmSchema.safeParse(req.body ?? {});
  if (!b.success) { res.status(400).json({ error: b.error.issues[0]?.message ?? "Check the scene." }); return; }
  if (!isFalConfigured()) { res.status(503).json({ error: "Real AI video isn't switched on yet. Please try again shortly." }); return; }
  const d = b.data;
  const orig = await db.job.findFirst({ where: { id: d.jobId, status: "COMPLETED", project: { userId: req.userId! } } });
  const op = orig?.params as unknown as DirectorParams | undefined;
  if (!orig || !op?.director || !op.kept?.length) { res.status(404).json({ error: "This advert can't be re-filmed. Only adverts made from now on keep their scenes." }); return; }
  if (d.scene >= op.kept.length) { res.status(400).json({ error: "That scene isn't in this advert." }); return; }
  const blocked = blockedReason(d.shot, d.caption, d.voice);
  if (blocked) { res.status(400).json({ error: blocked }); return; }
  const presenter = !!op.kept[d.scene].presenter && !!op.presenterAssetId && !!op.voice;
  if (presenter && !d.voice) { res.status(400).json({ error: "Write what you say in this scene." }); return; }
  const k0 = op.kept[d.scene];
  const price = op.series && k0.speaker && d.voice && !k0.offCamera ? op.series.creditsTalk : op.series && k0.cast?.length ? op.series.creditsCast
    : presenter ? (op.creditsPerPresenterScene ?? op.creditsPerScene) : op.creditsPerScene;
  const took = await db.user.updateMany({ where: { id: req.userId!, credits: { gte: price } }, data: { credits: { decrement: price } } });
  if (took.count !== 1) {
    const user = await db.user.findUniqueOrThrow({ where: { id: req.userId! } });
    res.status(402).json({ error: "Not enough credits to re-film this scene.", creditsRequired: price, creditsAvailable: user.credits });
    return;
  }
  try {
    const who = (k: (typeof op.kept)[number]) => ({ ...(k.speaker ? { speaker: k.speaker } : {}), ...(k.cast ? { cast: k.cast } : {}), ...(k.mood ? { mood: k.mood } : {}),
      ...(k.extra ? { extra: k.extra } : {}), ...(k.offCamera ? { offCamera: true } : {}) });
    const scenes = op.kept.map((k, i) => (i === d.scene
      ? { shot: d.shot, caption: d.caption, voice: d.voice, ...(presenter && !op.series ? { presenter: true } : {}), ...who(k) }
      : { shot: k.shot, caption: k.caption, voice: k.line, ...(k.presenter && !op.series ? { presenter: true } : {}), ...who(k) }));
    // A re-filmed version is a new cut, so it starts its own family of sizes (resize is dropped).
    const { resize: _s, ...base } = op;
    const params: DirectorParams = { ...base, scenes, kept: op.kept, refilm: { scene: d.scene, fromJobId: orig.id } };
    const job = await db.job.create({ data: { projectId: orig.projectId, type: "TEXT_TO_VIDEO", provider: "fal", status: "QUEUED", statusMessage: "Waiting to start", params: params as object, creditsEstimated: price } });
    waitUntil(runDirectorJob(job.id).then(() => notifyJobDone(job.id)));
    res.status(202).json({ job, projectId: orig.projectId, creditsEstimated: price });
  } catch (err) {
    await db.user.update({ where: { id: req.userId! }, data: { credits: { increment: price } } }).catch(() => {});
    throw err;
  }
});

// Every size from one advert: the same scenes, voice, music and brand put into another shape (tall, square or wide).
// Nothing is filmed again, so it's free. All the sizes of one advert hang off the first one (the "original").
const RUNNING = ["QUEUED", "GENERATING", "EXPORTING"] as const;
type Ratio = DirectorParams["ratio"];
async function sizeFamily(userId: string, jobId: string) {
  const job = await db.job.findFirst({ where: { id: jobId, project: { userId } } });
  const jp = job?.params as unknown as DirectorParams | undefined;
  if (!job || !jp?.director) return null;
  const originalId = jp.resize?.fromJobId ?? job.id;
  const original = originalId === job.id ? job : await db.job.findFirst({ where: { id: originalId, project: { userId } } });
  if (!original) return null;
  const siblings = await db.job.findMany({ where: { projectId: original.projectId, createdAt: { gte: original.createdAt } }, orderBy: { createdAt: "desc" } });
  const sizes = siblings.filter((j) => j.id === original.id || (j.params as unknown as DirectorParams)?.resize?.fromJobId === original.id);
  return { original, sizes };
}
const sizeView = (j: { id: string; status: string; resultAssetId: string | null; params: unknown }) => ({ jobId: j.id, ratio: (j.params as DirectorParams).ratio, status: j.status, resultAssetId: j.resultAssetId });

directorRouter.get("/sizes/:jobId", async (req: AuthedRequest, res) => {
  const f = await sizeFamily(req.userId!, String(req.params.jobId));
  if (!f) { res.status(404).json({ error: "Advert not found." }); return; }
  const op = f.original.params as unknown as DirectorParams;
  // Newest of each shape first; failed tries are left out.
  const seen = new Set<string>();
  const sizes = f.sizes.filter((j) => j.status !== "FAILED" && j.status !== "CANCELLED").map(sizeView).filter((s) => !seen.has(s.ratio) && !!seen.add(s.ratio));
  res.json({ originalJobId: f.original.id, canResize: f.original.status === "COMPLETED" && !!op.kept?.length, sizes });
});

const resizeSchema = z.object({ jobId: z.string().min(1), ratio: z.enum(["9:16", "16:9", "1:1"]) });
directorRouter.post("/resize", async (req: AuthedRequest, res) => {
  const b = resizeSchema.safeParse(req.body ?? {});
  if (!b.success) { res.status(400).json({ error: "Choose tall, square or wide." }); return; }
  const f = await sizeFamily(req.userId!, b.data.jobId);
  const op = f?.original.params as unknown as DirectorParams | undefined;
  if (!f || !op || f.original.status !== "COMPLETED" || !op.kept?.length) {
    res.status(404).json({ error: "This advert can't be made in other sizes. Only adverts made from 27 Dec 2026 keep their scenes." });
    return;
  }
  const ratio = b.data.ratio as Ratio;
  // Already made (or being made) in that shape: show that one instead of making it twice.
  const have = f.sizes.find((j) => (j.params as unknown as DirectorParams).ratio === ratio && (j.status === "COMPLETED" || (RUNNING as readonly string[]).includes(j.status)));
  if (have) { res.json({ job: have, projectId: have.projectId, existing: true }); return; }
  // One new size at a time for each account, so the server isn't asked for many at once.
  const busy = await db.job.findMany({ where: { status: { in: [...RUNNING] }, project: { userId: req.userId! } }, select: { params: true } });
  if (busy.some((j) => (j.params as unknown as DirectorParams)?.resize)) {
    res.status(429).json({ error: "Another size is being made. Please wait for it to finish." });
    return;
  }
  const kept = op.kept.map((k) => ({ ...k, ratio: k.ratio ?? op.ratio }));
  const scenes = kept.map((k) => ({ shot: k.shot, caption: k.caption, voice: k.line, ...(k.presenter && !op.series ? { presenter: true } : {}), ...(k.speaker ? { speaker: k.speaker } : {}), ...(k.cast ? { cast: k.cast } : {}), ...(k.mood ? { mood: k.mood } : {}) }));
  const { refilm: _r, ...rest } = op;
  const params: DirectorParams = { ...rest, ratio, scenes, kept, resize: { fromJobId: f.original.id } };
  const job = await db.job.create({ data: { projectId: f.original.projectId, type: "TEXT_TO_VIDEO", provider: "fal", status: "QUEUED", statusMessage: "Waiting to start", params: params as object, creditsEstimated: 0 } });
  waitUntil(runDirectorJob(job.id).then(() => notifyJobDone(job.id)));
  res.status(202).json({ job, projectId: f.original.projectId, existing: false });
});
