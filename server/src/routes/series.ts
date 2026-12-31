import { Router } from "express";
import { z } from "zod";
import { waitUntil } from "@vercel/functions";
import { randomUUID } from "node:crypto";
import { db } from "../db.js";
import { requireAuth, type AuthedRequest } from "../lib/auth.js";
import { isFalConfigured, makeFace, FalError } from "../lib/fal.js";
import { MAX_SCENES, SCENE_SECONDS } from "../lib/planner.js";
import { blockedReason } from "../lib/promptGuard.js";
import { CAST_VOICE_IDS, CAST_VOICES, type CastVoiceId } from "../lib/voice.js";
import { saveFile, storagePathFor } from "../lib/storage.js";
import { GENRES, loadSeries, MAX_CAST, MAX_EXTRAS, MAX_SERIES, newId, PICTURE_PRICES, picturePrice, planEpisode, saveSeries, type Series } from "../lib/series.js";
import { LANG_IDS, type LangId } from "../lib/languages.js";
import { runDirectorJob, type DirectorParams } from "../worker/director.js";
import { creditsPerPresenterScene, creditsPerScene } from "./director.js";
import { notifyJobDone } from "../lib/notify.js";

// VIDORA Series: short drama episodes with a fixed cast (see lib/series.ts). Prices, in credits:
// a scene picture with the characters' faces costs fal $0.04 (4 credits), added to the scene's filming price.
export const PICTURE_CREDITS = 4;
export const FACE_CREDITS = 5; // an AI-made face
const talkPrice = (r: Res) => creditsPerPresenterScene(r) + PICTURE_CREDITS;
const castPrice = (r: Res) => creditsPerScene(r) + PICTURE_CREDITS;
type Res = "480p" | "720p" | "1080p";

export const seriesRouter = Router();
seriesRouter.use(requireAuth);

const find = (all: Series[], id: string) => all.find((s) => s.id === id);
const prices = () => ({
  face: FACE_CREDITS,
  talk: { "480p": talkPrice("480p"), "720p": talkPrice("720p") },
  cast: { "480p": castPrice("480p"), "720p": castPrice("720p") },
  plain: { "480p": creditsPerScene("480p"), "720p": creditsPerScene("720p") },
  picture: PICTURE_PRICES, // picture drama: a picture with the characters, a plain picture, a picture shared with the scene before
});

seriesRouter.get("/", async (req: AuthedRequest, res) => {
  const user = await db.user.findUniqueOrThrow({ where: { id: req.userId! } });
  res.json({ series: await loadSeries(req.userId!), voices: CAST_VOICE_IDS.map((id) => ({ id, label: CAST_VOICES[id].label })), genres: GENRES, prices: prices(), credits: user.credits, ready: isFalConfigured() });
});

const seriesSchema = z.object({
  title: z.string().trim().min(2, "Give your series a name.").max(40, "Keep the name under 40 characters."),
  premise: z.string().trim().min(10, "Say in a sentence or two what the series is about.").max(1500),
  genre: z.string().trim().max(40).default("Family drama"),
  language: z.enum(LANG_IDS as [LangId, ...LangId[]]).default("en"),
  ratio: z.enum(["9:16", "16:9", "1:1"]).default("9:16"),
  handle: z.string().trim().max(40).default(""),
});
seriesRouter.post("/", async (req: AuthedRequest, res) => {
  const b = seriesSchema.safeParse(req.body ?? {});
  if (!b.success) { res.status(400).json({ error: b.error.issues[0]?.message ?? "Check your series." }); return; }
  const blocked = blockedReason(b.data.title, b.data.premise, b.data.handle);
  if (blocked) { res.status(400).json({ error: blocked }); return; }
  const all = await loadSeries(req.userId!);
  if (all.length >= MAX_SERIES) { res.status(400).json({ error: `You can have up to ${MAX_SERIES} series. Delete one first.` }); return; }
  const project = await db.project.create({ data: { userId: req.userId!, name: b.data.title } });
  const s: Series = { id: newId(), ...b.data, cast: [], episodes: [], projectId: project.id, createdAt: new Date().toISOString() };
  all.unshift(s);
  await saveSeries(req.userId!, all);
  res.status(201).json({ series: s });
});

seriesRouter.patch("/:id", async (req: AuthedRequest, res) => {
  const b = seriesSchema.partial().safeParse(req.body ?? {});
  if (!b.success) { res.status(400).json({ error: b.error.issues[0]?.message ?? "Check your series." }); return; }
  const all = await loadSeries(req.userId!);
  const s = find(all, String(req.params.id));
  if (!s) { res.status(404).json({ error: "Series not found." }); return; }
  const blocked = blockedReason(b.data.title, b.data.premise, b.data.handle);
  if (blocked) { res.status(400).json({ error: blocked }); return; }
  Object.assign(s, Object.fromEntries(Object.entries(b.data).filter(([, v]) => v !== undefined)));
  await saveSeries(req.userId!, all);
  res.json({ series: s });
});

seriesRouter.delete("/:id", async (req: AuthedRequest, res) => {
  const all = await loadSeries(req.userId!);
  const left = all.filter((s) => s.id !== String(req.params.id));
  if (left.length === all.length) { res.status(404).json({ error: "Series not found." }); return; }
  await saveSeries(req.userId!, left); // the episodes stay in My projects
  res.status(204).end();
});

// A character: their own photo (someone who agreed to be in it) or an AI-made face from the description.
const castSchema = z.object({
  name: z.string().trim().min(2, "Give the character a name.").max(30),
  role: z.string().trim().min(2, "Say who they are in the story (e.g. the strict boss).").max(80),
  look: z.string().trim().min(5, "Describe how they look (age, man or woman, hair, clothes).").max(300),
  voice: z.enum(CAST_VOICE_IDS as [CastVoiceId, ...CastVoiceId[]]),
  photoAssetId: z.string().optional(),
  consent: z.boolean().optional(),
});
async function aiFace(userId: string, projectId: string | undefined, look: string, name: string): Promise<string> {
  const url = await makeFace(look);
  const got = await fetch(url);
  if (!got.ok) throw new Error(`face download ${got.status}`);
  const buf = Buffer.from(await got.arrayBuffer());
  const storagePath = storagePathFor(userId, `${randomUUID()}.jpg`);
  const { size } = await saveFile(storagePath, buf, "image/jpeg");
  const a = await db.asset.create({ data: { userId, projectId: projectId ?? null, kind: "IMAGE", filename: `${name} (AI face).jpg`, storagePath, mimeType: "image/jpeg", sizeBytes: size } });
  return a.id;
}
// Takes the face's credits, makes it, and gives them back if it fails.
async function chargedFace(userId: string, s: Series, look: string, name: string): Promise<{ id?: string; error?: string; status?: number }> {
  if (!isFalConfigured()) return { error: "AI faces aren't switched on yet. Please upload a photo instead.", status: 503 };
  const took = await db.user.updateMany({ where: { id: userId, credits: { gte: FACE_CREDITS } }, data: { credits: { decrement: FACE_CREDITS } } });
  if (took.count !== 1) return { error: `You need ${FACE_CREDITS} credits to make an AI face.`, status: 402 };
  try { return { id: await aiFace(userId, s.projectId, look, name) }; } catch (err) {
    console.error("[series face]", err);
    await db.user.update({ where: { id: userId }, data: { credits: { increment: FACE_CREDITS } } }).catch(() => {});
    return { error: err instanceof FalError && err.status === 422 ? "That description couldn't be made into a face. Try describing them differently." : "Couldn't make the face right now. Your credits were given back — please try again.", status: 502 };
  }
}

seriesRouter.post("/:id/cast", async (req: AuthedRequest, res) => {
  const b = castSchema.safeParse(req.body ?? {});
  if (!b.success) { res.status(400).json({ error: b.error.issues[0]?.message ?? "Check the character." }); return; }
  const d = b.data;
  const blocked = blockedReason(d.name, d.role, d.look);
  if (blocked) { res.status(400).json({ error: blocked }); return; }
  const all = await loadSeries(req.userId!);
  const s = find(all, String(req.params.id));
  if (!s) { res.status(404).json({ error: "Series not found." }); return; }
  if (s.cast.length >= MAX_CAST) { res.status(400).json({ error: `A series can have up to ${MAX_CAST} characters.` }); return; }
  let faceAssetId = "";
  if (d.photoAssetId) {
    if (d.consent !== true) { res.status(400).json({ error: "Confirm the photo is you, or someone who agreed to be in your series." }); return; }
    if (!(await db.asset.findFirst({ where: { id: d.photoAssetId, userId: req.userId!, kind: "IMAGE" } }))) { res.status(400).json({ error: "Choose the photo again." }); return; }
    faceAssetId = d.photoAssetId;
  } else {
    const f = await chargedFace(req.userId!, s, d.look, d.name);
    if (!f.id) { res.status(f.status ?? 502).json({ error: f.error }); return; }
    faceAssetId = f.id;
  }
  // The file may have changed while the face was being made: read it again before saving.
  const fresh = await loadSeries(req.userId!);
  const s2 = find(fresh, s.id);
  if (!s2) { res.status(404).json({ error: "Series not found." }); return; }
  const member = { id: newId(), name: d.name, role: d.role, look: d.look, voice: d.voice, faceAssetId, ...(d.photoAssetId ? { real: true } : {}) };
  s2.cast.push(member);
  await saveSeries(req.userId!, fresh);
  const user = await db.user.findUniqueOrThrow({ where: { id: req.userId! } });
  res.status(201).json({ series: s2, member, credits: user.credits });
});

seriesRouter.patch("/:id/cast/:cid", async (req: AuthedRequest, res) => {
  const b = castSchema.partial().extend({ newFace: z.boolean().optional() }).safeParse(req.body ?? {});
  if (!b.success) { res.status(400).json({ error: b.error.issues[0]?.message ?? "Check the character." }); return; }
  const blocked = blockedReason(b.data.name, b.data.role, b.data.look);
  if (blocked) { res.status(400).json({ error: blocked }); return; }
  const all = await loadSeries(req.userId!);
  const s = find(all, String(req.params.id));
  const c = s?.cast.find((x) => x.id === String(req.params.cid));
  if (!s || !c) { res.status(404).json({ error: "Character not found." }); return; }
  const { newFace, photoAssetId, consent, ...rest } = b.data;
  Object.assign(c, Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)));
  if (photoAssetId) {
    if (consent !== true) { res.status(400).json({ error: "Confirm the photo is you, or someone who agreed to be in your series." }); return; }
    if (!(await db.asset.findFirst({ where: { id: photoAssetId, userId: req.userId!, kind: "IMAGE" } }))) { res.status(400).json({ error: "Choose the photo again." }); return; }
    c.faceAssetId = photoAssetId; c.real = true;
  } else if (newFace) {
    const f = await chargedFace(req.userId!, s, c.look, c.name);
    if (!f.id) { res.status(f.status ?? 502).json({ error: f.error }); return; }
    c.faceAssetId = f.id; delete c.real;
  }
  await saveSeries(req.userId!, all);
  const user = await db.user.findUniqueOrThrow({ where: { id: req.userId! } });
  res.json({ series: s, credits: user.credits });
});

seriesRouter.delete("/:id/cast/:cid", async (req: AuthedRequest, res) => {
  const all = await loadSeries(req.userId!);
  const s = find(all, String(req.params.id));
  if (!s) { res.status(404).json({ error: "Series not found." }); return; }
  s.cast = s.cast.filter((c) => c.id !== String(req.params.cid));
  await saveSeries(req.userId!, all);
  res.json({ series: s });
});

// Write the next episode (or a given part again). The customer can change every scene before filming.
seriesRouter.post("/:id/plan", async (req: AuthedRequest, res) => {
  const b = z.object({ idea: z.string().trim().max(1500).default(""), seconds: z.number().int().min(10).max(MAX_SCENES * SCENE_SECONDS).default(60), part: z.number().int().min(1).max(999).optional() }).safeParse(req.body ?? {});
  if (!b.success) { res.status(400).json({ error: "Check the episode length." }); return; }
  const blocked = blockedReason(b.data.idea);
  if (blocked) { res.status(400).json({ error: blocked }); return; }
  const all = await loadSeries(req.userId!);
  const s = find(all, String(req.params.id));
  if (!s) { res.status(404).json({ error: "Series not found." }); return; }
  if (!s.cast.length) { res.status(400).json({ error: "Add at least one character first." }); return; }
  const part = b.data.part ?? (Math.max(0, ...s.episodes.map((e) => e.n)) + 1);
  const plan = await planEpisode(s, part, b.data.idea, b.data.seconds);
  res.json({ plan, part, prices: prices() });
});

const sceneSchema = z.object({
  shot: z.string().trim().min(10).max(900), caption: z.string().trim().max(60).default(""), voice: z.string().trim().max(120).default(""),
  speaker: z.string().max(20).default(""), cast: z.array(z.string().max(20)).max(3).default([]), mood: z.string().trim().max(40).default(""),
  extra: z.string().max(20).default(""), offCamera: z.boolean().default(false),
});
const extraSchema = z.object({ id: z.string().trim().min(1).max(20), name: z.string().trim().min(1).max(40), look: z.string().trim().max(300).default(""), voice: z.enum(CAST_VOICE_IDS as [CastVoiceId, ...CastVoiceId[]]) });
const renderSchema = z.object({
  part: z.number().int().min(1).max(999),
  title: z.string().trim().min(1).max(100),
  summary: z.string().trim().max(400).default(""),
  scenes: z.array(sceneSchema).min(1).max(MAX_SCENES),
  resolution: z.enum(["480p", "720p"]).default("480p"),
  musicAssetId: z.string().optional(),
  narrator: z.enum(["deep", "lively", "firm", "bright"]).default("deep"),
  extras: z.array(extraSchema).max(MAX_EXTRAS).default([]),
  posts: z.any().optional(),
  pictures: z.boolean().default(false), // a picture drama (still pictures with a slow camera move, no AI video)
});
seriesRouter.post("/:id/render", async (req: AuthedRequest, res) => {
  const b = renderSchema.safeParse(req.body ?? {});
  if (!b.success) { res.status(400).json({ error: b.error.issues[0]?.message ?? "Check your scenes." }); return; }
  if (!isFalConfigured()) { res.status(503).json({ error: "Real AI video isn't switched on yet. Please try again shortly." }); return; }
  const d = b.data;
  const blocked = blockedReason(d.title, ...d.scenes.flatMap((x) => [x.shot, x.caption, x.voice, x.mood]));
  if (blocked) { res.status(400).json({ error: blocked }); return; }
  const all = await loadSeries(req.userId!);
  const s = find(all, String(req.params.id));
  if (!s) { res.status(404).json({ error: "Series not found." }); return; }
  const ids = new Set(s.cast.map((c) => c.id));
  const extras = d.extras.filter((e) => !ids.has(e.id));
  const scenes = d.scenes.map((x) => {
    const speaker = x.voice && ids.has(x.speaker) ? x.speaker : "";
    const extra = x.voice && !speaker && extras.some((e) => e.id === x.extra) ? x.extra : "";
    const cast = [...new Set([...x.cast, speaker].filter((id) => ids.has(id)))].slice(0, 3);
    return { shot: x.shot, caption: x.caption, voice: x.voice, speaker, cast, mood: x.mood, ...(extra ? { extra } : {}), ...(speaker && x.offCamera ? { offCamera: true } : {}) };
  });
  const usedExtras = extras.filter((e) => scenes.some((x) => x.extra === e.id));
  const talk = talkPrice(d.resolution), withCast = castPrice(d.resolution), plain = creditsPerScene(d.resolution);
  const estimate = d.pictures
    ? picturePrice(scenes, ids)
    : scenes.reduce((sum, x) => sum + (x.speaker && !x.offCamera ? talk : x.cast.length ? withCast : plain), 0);
  const took = await db.user.updateMany({ where: { id: req.userId!, credits: { gte: estimate } }, data: { credits: { decrement: estimate } } });
  if (took.count !== 1) {
    const user = await db.user.findUniqueOrThrow({ where: { id: req.userId! } });
    res.status(402).json({ error: "Not enough credits for this episode.", creditsRequired: estimate, creditsAvailable: user.credits });
    return;
  }
  try {
    let project = s.projectId ? await db.project.findFirst({ where: { id: s.projectId, userId: req.userId! } }) : null;
    project ??= await db.project.create({ data: { userId: req.userId!, name: s.title } });
    const follow = s.handle ? `Follow ${s.handle.startsWith("@") ? s.handle : "@" + s.handle}` : "Follow for more";
    const params: DirectorParams = {
      director: true, idea: s.premise, title: d.title, scenes, ratio: s.ratio, resolution: d.resolution,
      endCard: { text: `Part ${d.part + 1} coming soon`, sub: follow },
      musicAssetId: d.musicAssetId, voice: d.narrator, language: s.language, posts: d.posts, creditsPerScene: plain,
      series: { seriesId: s.id, title: s.title, part: d.part, cast: s.cast, creditsTalk: talk, creditsCast: withCast, ...(usedExtras.length ? { extras: usedExtras } : {}), ...(d.pictures ? { pictures: true } : {}) },
    };
    const job = await db.job.create({ data: { projectId: project.id, type: "TEXT_TO_VIDEO", provider: "fal", status: "QUEUED", statusMessage: "Waiting to start", params: params as object, creditsEstimated: estimate } });
    // The episode is remembered (its summary is the next episode's "story so far"); filming the same part again replaces it.
    const fresh = await loadSeries(req.userId!);
    const s2 = find(fresh, s.id);
    if (s2) {
      s2.projectId = project.id;
      s2.episodes = [...s2.episodes.filter((e) => e.n !== d.part), { n: d.part, title: d.title, summary: d.summary, jobId: job.id, createdAt: new Date().toISOString() }].sort((a, b2) => a.n - b2.n);
      await saveSeries(req.userId!, fresh);
    }
    waitUntil(runDirectorJob(job.id).then(() => notifyJobDone(job.id)));
    res.status(202).json({ job, projectId: project.id, creditsEstimated: estimate });
  } catch (err) {
    await db.user.update({ where: { id: req.userId! }, data: { credits: { increment: estimate } } }).catch(() => {});
    throw err;
  }
});

// Each episode's state (being made, done with its video, or failed).
seriesRouter.get("/:id/episodes", async (req: AuthedRequest, res) => {
  const all = await loadSeries(req.userId!);
  const s = find(all, String(req.params.id));
  if (!s) { res.status(404).json({ error: "Series not found." }); return; }
  const jobs = await db.job.findMany({ where: { id: { in: s.episodes.map((e) => e.jobId!).filter(Boolean) }, project: { userId: req.userId! } } });
  res.json({ episodes: s.episodes.map((e) => { const j = jobs.find((x) => x.id === e.jobId); return { ...e, status: j?.status ?? "MISSING", progress: j?.progress ?? 0, resultAssetId: j?.resultAssetId ?? null, message: j?.statusMessage ?? j?.error ?? "" }; }) });
});
