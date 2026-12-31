import ffmpegPath from "@ffmpeg-installer/ffmpeg";
import ffmpeg from "fluent-ffmpeg";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { chmod, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { db } from "../db.js";
import { downloadToLocalFile, storagePathFor, uploadLocalFile } from "../lib/storage.js";
import { createTalkingPhotoTask, FalError, getTaskResult, getTaskStatus, plainScenePicture, sceneWithCharacters, type FalResolution, type FalTaskHandle } from "../lib/fal.js";
import { PICTURE_PRICES, pictureCast, picturePlan, scenePicturePrompt, type CastMember, type Extra, type PictureKind } from "../lib/series.js";
import { shareFile, unshareFiles } from "../lib/sharedMedia.js";
import { SCENE_SECONDS, type PlatformPosts, type Scene } from "../lib/planner.js";
import { generateViaFal, UserFacingError } from "./textToVideo.js";
import { speak, type CastVoiceId, type VoiceId } from "../lib/voice.js";
import type { LangId } from "../lib/languages.js";

// VIDORA Director: a shot list becomes one advert. Each scene is a real AI video clip from fal.ai, made one after the
// other; the clips are joined with their captions, an optional end card (the business's website) and optional music,
// then saved like any other video. Credits are taken before the first clip is paid for and given back for every scene
// that couldn't be made, so a customer never pays for a failed shot.

ffmpeg.setFfmpegPath(ffmpegPath.path);
void chmod(ffmpegPath.path, 0o755).catch(() => {});
const require = createRequire(import.meta.url);
const FONT_PATH = join(dirname(require.resolve("dejavu-fonts-ttf/package.json")), "ttf", "DejaVuSans-Bold.ttf");
const BRAND_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "assets", "brand");

export interface DirectorParams {
  director: true;
  idea: string;
  title: string;
  scenes: (Scene & { speaker?: string; cast?: string[]; mood?: string; extra?: string; offCamera?: boolean })[];
  ratio: "9:16" | "16:9" | "1:1";
  resolution?: FalResolution;
  endCard?: { text: string; sub?: string; brandImage?: string };
  musicAssetId?: string;
  voice?: VoiceId; // read each scene's line aloud (free Gemini voice)
  language?: LangId; // the language of the captions and voice lines (English when missing)
  posts?: PlatformPosts;
  creditsPerScene: number;
  presenterAssetId?: string; // the photo that speaks in scenes marked presenter
  creditsPerPresenterScene?: number;
  brand?: { color: string; logoAssetId?: string }; // the customer's brand kit, copied in when the advert was ordered
  kept?: KeptScene[]; // every scene of the finished advert, saved so one scene can be re-filmed later
  refilm?: { scene: number; fromJobId: string }; // film only this scene again; the others come from `kept`
  resize?: { fromJobId: string }; // the same advert in another shape: every scene comes from `kept`, nothing is filmed
  // A series episode: the cast (face pictures and voices), its part number, and the price of a scene where a character
  // speaks on camera (creditsTalk) or is just in the shot (creditsCast). extras: people in this part who aren't in the
  // cast (filmed from their description; their lines are heard in their own voice).
  // pictures: a picture drama (each scene a still picture with a slow camera move, no AI video; see lib/series.ts).
  series?: { seriesId: string; title: string; part: number; cast: CastMember[]; creditsTalk: number; creditsCast: number; extras?: Extra[]; pictures?: boolean };
}

// One scene of a finished advert, kept in storage: its clip and its fitted voice line (lipSync: said on camera,
// so the voice starts with the scene; otherwise it's voice-over that starts a moment in).
// ratio: the shape the clip was filmed in (missing on adverts kept before sizes existed: the advert's own shape).
export interface KeptScene { clip: string; voice?: string; lipSync?: boolean; shot: string; caption: string; line: string; presenter?: boolean; ratio?: DirectorParams["ratio"]; speaker?: string; cast?: string[]; mood?: string; extra?: string; offCamera?: boolean }

const SIZE: Record<DirectorParams["ratio"], { w: number; h: number }> = { "9:16": { w: 720, h: 1280 }, "16:9": { w: 1280, h: 720 }, "1:1": { w: 1080, h: 1080 } };
const END_SECONDS = 3;
export const SHAPE_NAME: Record<DirectorParams["ratio"], string> = { "9:16": "tall", "1:1": "square", "16:9": "wide" };

const filterPath = (p: string) => p.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");

async function setJob(jobId: string, data: Parameters<typeof db.job.update>[0]["data"]) {
  await db.job.update({ where: { id: jobId }, data });
}

// Caption colours: white on a see-through black box, or the customer's brand colour (dark text on a light colour).
export interface Look { box: string; text: string }
const PLAIN: Look = { box: "black@0.5", text: "white" };
export function brandLook(color: string): Look {
  const hex = /^#?([0-9a-f]{6})$/i.exec(color)?.[1];
  if (!hex) return PLAIN;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.6;
  return { box: `0x${hex.toUpperCase()}@0.9`, text: light ? "0x111111" : "white" };
}
function caption(textFile: string, w: number, h: number, y: string, size: number, look: Look = PLAIN) {
  return `drawtext=fontfile='${filterPath(FONT_PATH)}':textfile='${filterPath(textFile)}':expansion=none:fontcolor=${look.text}:fontsize=${size}:` +
    `box=1:boxcolor=${look.box}:boxborderw=${Math.round(size * 0.45)}:x=(w-text_w)/2:y=${y}`;
}

// The ffmpeg graph that joins the clips: each one cropped to the format, captioned, then the end card.
// A caption is sized to fit the width (bold DejaVu is about 0.62 of its size per character, plus the box padding).
export const fitSize = (chars: number, w: number, base: number) => Math.max(18, Math.min(base, Math.floor((w * 0.86) / (Math.max(1, chars) * 0.62 + 0.9))));
export type CapFile = { file: string; chars: number } | null;
// brand (optional): caption colours; a logo input shown in the top corner of every scene; the end card's background
// colour and a bigger logo input centred above its text.
export interface BrandStyle { look: Look; logo?: number; endColor?: string; endLogo?: number }
// fills[i]: scene i was filmed in another shape, so it is shown whole over a blurred, darker copy of itself that fills
// the frame (cropping a tall clip to wide would cut off heads and most of the picture).
export function joinGraph(n: number, sz: { w: number; h: number }, captions: CapFile[], end: { image: boolean; text: CapFile; sub: CapFile } | null, brand?: BrandStyle, fills: boolean[] = []) {
  const { w, h } = sz;
  const look = brand?.look ?? PLAIN;
  const size = Math.round(Math.min(w, h) * 0.06);
  const parts: string[] = [];
  const labels: string[] = [];
  for (let i = 0; i < n; i++) {
    const c = captions[i];
    const cap = c ? `,${caption(c.file, w, h, "h*0.78", fitSize(c.chars, w, size), look)}` : "";
    const tail = `setsar=1,fps=30,trim=duration=${SCENE_SECONDS},setpts=PTS-STARTPTS${cap}[v${i}]`;
    if (fills[i]) {
      parts.push(`[${i}:v]setsar=1,split=2[s${i}a][s${i}b]`);
      parts.push(`[s${i}a]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},boxblur=20:2,eq=brightness=-0.12[bg${i}]`);
      parts.push(`[s${i}b]scale=${w}:${h}:force_original_aspect_ratio=decrease[fg${i}]`);
      parts.push(`[bg${i}][fg${i}]overlay=(W-w)/2:(H-h)/2,${tail}`);
    } else parts.push(`[${i}:v]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},${tail}`);
    labels.push(`[v${i}]`);
  }
  if (end) {
    const bg = brand?.endColor && /^#[0-9a-f]{6}$/i.test(brand.endColor) ? `0x${brand.endColor.slice(1)}` : "0x0A0B0D";
    const src = end.image ? `[${n}:v]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1,fps=30,boxblur=8:2,eq=brightness=-0.35` : `color=c=${bg}:s=${w}x${h}:r=30`;
    // On a brand-colour card the text sits on a dark box so it reads on any colour.
    const endLook = end.image ? look : PLAIN;
    const t = end.text ? `,${caption(end.text.file, w, h, "(h-text_h)/2", fitSize(end.text.chars, w, Math.round(size * 1.35)), endLook)}` : "";
    const s = end.sub ? `,${caption(end.sub.file, w, h, "h*0.6", fitSize(end.sub.chars, w, size), endLook)}` : "";
    if (brand?.endLogo != null) {
      parts.push(`${src},trim=duration=${END_SECONDS},setpts=PTS-STARTPTS[endbg]`);
      parts.push(`[${brand.endLogo}:v]format=rgba,fps=30,trim=duration=${END_SECONDS},setpts=PTS-STARTPTS[endlogo]`);
      parts.push(`[endbg][endlogo]overlay=(W-w)/2:H*0.42-h:shortest=1${t}${s}[vend]`);
    } else parts.push(`${src},trim=duration=${END_SECONDS},setpts=PTS-STARTPTS${t}${s}[vend]`);
    labels.push("[vend]");
  }
  if (brand?.logo != null) {
    // The corner logo is shown on the scenes only (the end card has its own, bigger one).
    parts.push(`${labels.join("")}concat=n=${labels.length}:v=1:a=0[joined]`);
    parts.push(`[${brand.logo}:v]format=rgba,colorchannelmixer=aa=0.9[logo]`);
    const m = Math.round(Math.min(w, h) * 0.035);
    parts.push(`[joined][logo]overlay=W-w-${m}:${m}:shortest=1:enable='lt(t,${n * SCENE_SECONDS})'[out]`);
  } else parts.push(`${labels.join("")}concat=n=${labels.length}:v=1:a=0[out]`);
  return parts.join(";");
}

// A series episode's labels over the joined picture: "TITLE · PART n" for the first 2.8 s and a small "AI-generated"
// mark in the corner all the way through. badgeFile and aiFile hold the two texts.
export function seriesLabels(graph: string, sz: { w: number; h: number }, title: string, badgeFile: string, aiFile: string): string {
  const small = Math.round(Math.min(sz.w, sz.h) * 0.03), big = Math.round(Math.min(sz.w, sz.h) * 0.05);
  const font = filterPath(FONT_PATH);
  return graph.replace(/\[out\]$/, "[pre]") +
    `;[pre]drawtext=fontfile='${font}':textfile='${filterPath(badgeFile)}':expansion=none:fontcolor=white:fontsize=${fitSize(Math.min(30, title.length) + 9, sz.w, big)}:box=1:boxcolor=0xC4643F@0.92:boxborderw=${Math.round(big * 0.4)}:x=(w-text_w)/2:y=h*0.07:enable='lt(t,2.8)'` +
    `,drawtext=fontfile='${font}':textfile='${filterPath(aiFile)}':expansion=none:fontcolor=white@0.85:fontsize=${small}:box=1:boxcolor=black@0.35:boxborderw=${Math.round(small * 0.4)}:x=w*0.03:y=h-text_h-h*0.025[out]`;
}

// The sound: each scene's own sound (the video maker films sound with the picture; softer under a voice line), music
// (looped, faded out, quieter under a voice) and each scene's voice line placed at its scene's start.
// Loud like other adverts on TikTok and YouTube: every voice line and the music are first brought to the same loudness
// (about -14 LUFS, so a quiet recording or a quiet song comes out as loud as any other), then a limiter stops clipping.
// Written for the 2018 ffmpeg on the server: every branch is padded to the advert's length, so amix's 1/n is undone by volume=n.
export const LOUD = { voice: -14, music: -14, scene: -16, underVoice: 0.3, musicUnderScenes: 0.5, ceiling: 0.97 };
export function audioGraph(total: number, music: number | null, voices: { input: number; start: number }[], scenes: { input: number; start: number; underVoice: boolean }[] = []): string | null {
  const fmt = "aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo";
  const norm = (lufs: number) => `loudnorm=I=${lufs}:TP=-1.5:LRA=11,aresample=44100,${fmt}`;
  const parts: string[] = [];
  const bus: string[] = [];
  if (music != null) {
    parts.push(`[${music}:a]${fmt},atrim=duration=${total},${norm(LOUD.music)},afade=t=out:st=${Math.max(0, total - 1.5)}:d=1.5,volume=${voices.length ? LOUD.underVoice : scenes.length ? LOUD.musicUnderScenes : 1}[mus]`);
    bus.push("[mus]");
  }
  scenes.forEach((c, k) => {
    const ms = Math.round(c.start * 1000);
    parts.push(`[${c.input}:a]${fmt},atrim=duration=${SCENE_SECONDS},${norm(LOUD.scene)},afade=t=in:d=0.08,afade=t=out:st=${SCENE_SECONDS - 0.12}:d=0.12,volume=${c.underVoice ? LOUD.underVoice : 1},adelay=${ms}|${ms},apad,atrim=duration=${total}[sc${k}]`);
    bus.push(`[sc${k}]`);
  });
  voices.forEach((v, k) => {
    const ms = Math.round(v.start * 1000);
    parts.push(`[${v.input}:a]${fmt},${norm(LOUD.voice)},adelay=${ms}|${ms},apad,atrim=duration=${total}[vo${k}]`);
    bus.push(`[vo${k}]`);
  });
  if (!bus.length) return null;
  const limit = `alimiter=limit=${LOUD.ceiling}:level=0`;
  if (bus.length === 1) parts.push(`${bus[0]}apad,atrim=duration=${total},${limit}[aout]`);
  else parts.push(`${bus.join("")}amix=inputs=${bus.length}:duration=longest:dropout_transition=0,volume=${bus.length},atrim=duration=${total},${limit}[aout]`);
  return parts.join(";");
}

// Whether a clip has a sound track (fal's clips usually do; an ffmpeg graph fails on a missing one).
export function hasAudio(file: string): Promise<boolean> {
  return new Promise((res) => execFile(ffmpegPath.path, ["-hide_banner", "-i", file], (_e, _o, err) => res(/Stream #\S+.*Audio:/.test(String(err)))));
}

// A voice line cut to its scene: silence trimmed off both ends, sped up a little (at most 1.15x, more sounds rushed)
// when it runs past the slot.
const VOICE_SLOT = SCENE_SECONDS - 0.3;
async function fitVoice(input: string, output: string): Promise<number> {
  const trimmed = output.replace(/\.wav$/, "-t.wav");
  const strip = "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.05,areverse,silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.05,areverse";
  const run = (inp: string, out: string, af: string) => new Promise<void>((res, rej) =>
    ffmpeg(inp).audioFilters(af).outputOptions(["-ac 1", "-ar 24000", "-c:a pcm_s16le", "-bitexact", "-map_metadata -1"]).output(out).on("end", () => res()).on("error", rej).run());
  await run(input, trimmed, strip);
  const secs = ((await stat(trimmed)).size - 44) / (24000 * 2);
  if (secs < 0.3) throw new Error("voice line came back silent");
  const speed = secs > VOICE_SLOT ? Math.min(1.15, secs / VOICE_SLOT) : 1;
  await run(trimmed, output, `atempo=${speed.toFixed(3)},atrim=duration=${VOICE_SLOT},afade=t=out:st=${VOICE_SLOT - 0.15}:d=0.15`);
  return Math.min(VOICE_SLOT, secs / speed);
}

// A presenter clip must last the whole scene, so its sound is padded to exactly the scene's length.
function padTo(input: string, output: string, secs: number) {
  return new Promise<void>((res, rej) => ffmpeg(input).audioFilters(`apad,atrim=duration=${secs}`)
    .outputOptions(["-ac 1", "-ar 24000", "-c:a pcm_s16le", "-bitexact", "-map_metadata -1"]).output(output).on("end", () => res()).on("error", rej).run());
}

// The presenter photo, cut to the advert's shape (kept towards the top, where the face usually is).
function preparePhoto(input: string, output: string, sz: { w: number; h: number }) {
  return new Promise<void>((res, rej) => ffmpeg(input)
    .outputOptions(["-vf", `scale=${sz.w}:${sz.h}:force_original_aspect_ratio=increase,crop=${sz.w}:${sz.h}:(iw-ow)/2:(ih-oh)/4,setsar=1`, "-frames:v 1", "-q:v 3"])
    .output(output).on("end", () => res()).on("error", rej).run());
}

// Picture drama: a still picture made into a scene-long clip by a slow camera move, done here with ffmpeg (no AI
// video). The picture is first made twice the frame's size so the move is smooth; the moves take turns scene by
// scene, so two scenes sharing one picture look different.
export const MOVES = ["in", "left", "out", "right"] as const;
export function motionFilter(sz: { w: number; h: number }, move: (typeof MOVES)[number], frames = SCENE_SECONDS * 30): string {
  const W = sz.w * 2, H = sz.h * 2;
  const z = move === "in" ? `1+0.12*on/${frames}` : move === "out" ? `1.12-0.12*on/${frames}` : "1.12";
  const x = move === "left" ? `(iw-iw/zoom)*(1-on/${frames})` : move === "right" ? `(iw-iw/zoom)*on/${frames}` : "(iw-iw/zoom)/2";
  return `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},zoompan=z='${z}':x='${x}':y='(ih-ih/zoom)/2':d=${frames}:s=${sz.w}x${sz.h}:fps=30,setsar=1`;
}
export function moveStill(still: string, out: string, sz: { w: number; h: number }, move: (typeof MOVES)[number]): Promise<void> {
  const frames = SCENE_SECONDS * 30;
  return new Promise<void>((res, rej) => ffmpeg(still)
    .outputOptions(["-vf", motionFilter(sz, move, frames), `-frames:v ${frames}`, "-an", "-c:v libx264", "-preset veryfast", "-crf 20", "-pix_fmt yuv420p", "-threads 1"])
    .output(out).on("end", () => res()).on("error", rej).run());
}

// Waits for a fal job (a talking photo takes a few minutes) and returns its video link.
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const FAL_WAIT = { pollMs: 5000, maxMs: 10 * 60 * 1000 };
async function waitForFal(task: FalTaskHandle): Promise<string> {
  const started = Date.now();
  while (Date.now() - started < FAL_WAIT.maxMs) {
    await sleep(FAL_WAIT.pollMs);
    const s = await getTaskStatus(task.statusUrl);
    if (s.status === "COMPLETED") {
      const r = await getTaskResult(task.responseUrl);
      if (!r.video?.url) throw new Error("fal returned no video");
      return r.video.url;
    }
    if (s.error) throw new Error(s.error);
  }
  throw new Error("talking photo took too long");
}

const isStopError = (err: unknown) => err instanceof FalError && (err.status === 401 || err.status === 403 || /balance|credit|payment/i.test(err.message));

export async function runDirectorJob(jobId: string): Promise<void> {
  const job = await db.job.findUnique({ where: { id: jobId }, include: { project: true } });
  if (!job) return;
  const p = job.params as unknown as DirectorParams;
  const userId = job.project.userId;
  const workDir = await mkdtemp(join(tmpdir(), "vidora-dir-"));
  type Clip = { file: string; caption: string; voice: string; voiceFile?: string; lipSync?: boolean; cost: number; keptClip?: string; keptVoice?: string; ratio: DirectorParams["ratio"] };
  const made: Clip[] = [];
  const shared: string[] = [];
  try {
    const sz = SIZE[p.ratio] ?? SIZE["9:16"];
    // "You on camera": the presenter photo is made ready once and given fal a short-lived link.
    let photoUrl: string | null = null;
    const target = p.refilm?.scene ?? -1;
    const filming = (i: number) => !p.resize && (!p.refilm || i === target);
    if (p.scenes.some((s, i) => s.presenter && filming(i))) {
      const a = p.presenterAssetId && p.voice ? await db.asset.findFirst({ where: { id: p.presenterAssetId, userId, kind: "IMAGE" } }) : null;
      if (!a) throw new UserFacingError("The presenter photo couldn't be found. Your credits were given back — please choose the photo again.");
      const src = join(workDir, "presenter-src"), jpg = join(workDir, "presenter.jpg");
      await downloadToLocalFile(a.storagePath, src);
      await preparePhoto(src, jpg, sz);
      const s = await shareFile(jpg, "jpg"); shared.push(s.name); photoUrl = s.url;
    }
    // Series: every character's face picture gets a short-lived link for fal (only when a scene with them is filmed).
    const faces = new Map<string, string>();
    const castOf = (id?: string) => p.series?.cast.find((c) => c.id === id);
    if (p.series && p.scenes.some((s, i) => filming(i) && ((s.cast?.length ?? 0) > 0 || s.speaker))) {
      for (const c of p.series.cast) {
        const a = await db.asset.findFirst({ where: { id: c.faceAssetId, userId, kind: "IMAGE" } });
        if (!a) continue;
        const src = join(workDir, `face-${c.id}-src`), jpg = join(workDir, `face-${c.id}.jpg`);
        try {
          await downloadToLocalFile(a.storagePath, src);
          await new Promise<void>((res, rej) => ffmpeg(src).outputOptions(["-vf", "scale='min(1024,iw)':-2", "-frames:v 1", "-q:v 3"]).output(jpg).on("end", () => res()).on("error", rej).run());
          const sh = await shareFile(jpg, "jpg"); shared.push(sh.name); faces.set(c.id, sh.url);
        } catch (err) { console.error(`[director ${jobId}] face ${c.id}:`, err); }
      }
    }
    // A series scene: a picture of the scene with the characters' own faces, then either the speaker says their line on
    // camera (lips moving, in their own voice and mood) or the picture is filmed. null: film it the normal way.
    const seriesOne = async (i: number): Promise<Clip | null> => {
      const sc = p.scenes[i];
      // (A line heard over the shot isn't said on camera: the picture is filmed and the voice added later.)
      const speaker = sc.voice?.trim() && !sc.offCamera ? castOf(sc.speaker) : undefined;
      const people = [...new Set([...(speaker ? [speaker.id] : []), ...(sc.cast ?? [])])].map(castOf).filter((c): c is CastMember => !!c && faces.has(c.id)).slice(0, 3);
      if (!people.length) return null;
      let still: string | null = null;
      for (let attempt = 0; attempt < 2 && !still; attempt++) {
        try { still = await sceneWithCharacters(people.map((c) => faces.get(c.id)!), scenePicturePrompt(sc.shot, people, speaker && faces.has(speaker.id) ? speaker : undefined), p.ratio); }
        catch (err) { console.error(`[director ${jobId}] scene ${i + 1} picture:`, err); if (isStopError(err)) throw err; }
      }
      if (!still) return null;
      const res4 = p.resolution === "480p" || !p.resolution ? "480p" : "720p";
      let voiceFile: string | undefined;
      if (speaker) {
        try {
          const raw = join(workDir, `voice-${i}-raw.wav`), fit = join(workDir, `voice-${i}.wav`), full = join(workDir, `pres-${i}.wav`);
          if (!existsSync(fit)) { await writeFile(raw, await speak(sc.voice, speaker.voice as CastVoiceId, fetch, p.language ?? "en", sc.mood || "natural")); await fitVoice(raw, fit); }
          voiceFile = fit;
          if (faces.has(speaker.id)) {
            await padTo(fit, full, SCENE_SECONDS);
            const snd = await shareFile(full, "wav"); shared.push(snd.name);
            const url = await waitForFal(await createTalkingPhotoTask({ imageUrl: still, audioUrl: snd.url, resolution: res4 }));
            const got = await fetch(url);
            if (got.ok) {
              const file = join(workDir, `scene-${i}.mp4`);
              await writeFile(file, Buffer.from(await got.arrayBuffer()));
              return { file, caption: sc.caption, voice: sc.voice, voiceFile: fit, lipSync: true, cost: p.series!.creditsTalk, ratio: p.ratio };
            }
          }
        } catch (err) { console.error(`[director ${jobId}] scene ${i + 1} talking:`, err); if (isStopError(err)) throw err; }
      }
      // Not said on camera: the scene picture is filmed, and the line (if any) is heard over it.
      try {
        const url = (await generateViaFal(jobId, "image", { prompt: sc.shot, imageUrl: still, duration: SCENE_SECONDS, resolution: p.resolution ?? "480p" })).videoUrl;
        const got = await fetch(url);
        if (!got.ok) return null;
        const file = join(workDir, `scene-${i}.mp4`);
        await writeFile(file, Buffer.from(await got.arrayBuffer()));
        const recorded = join(workDir, `voice-${i}.wav`);
        return { file, caption: sc.caption, voice: sc.voice ?? "", voiceFile: voiceFile ?? (sc.voice?.trim() && existsSync(recorded) ? recorded : undefined), cost: p.series!.creditsCast, ratio: p.ratio };
      } catch (err) { console.error(`[director ${jobId}] scene ${i + 1} filming the picture:`, err); if (isStopError(err)) throw err; return null; }
    };
    // A picture drama scene: its picture (the characters' faces, a plain picture, or the scene before's picture), moved
    // slowly. Its line is recorded later with the other voice lines, in the speaker's own voice. null: not made.
    const kinds: PictureKind[] = p.series?.pictures ? picturePlan(p.scenes, new Set(faces.keys())) : [];
    const stills = new Map<number, Promise<{ file: string; kind: PictureKind } | null>>();
    const stillFor = (i: number, own = false): Promise<{ file: string; kind: PictureKind } | null> => {
      const key = own ? -1 - i : i;
      if (!stills.has(key)) stills.set(key, (async () => {
        const sc = p.scenes[i];
        let kind = own && kinds[i] === "reuse" ? "cast" : kinds[i];
        // Re-filming one scene makes its own picture (the scene before isn't being made).
        if (kind === "reuse" && p.refilm) kind = "cast";
        if (kind === "reuse") {
          const before = await stillFor(i - 1);
          if (before?.kind === "cast") return { file: before.file, kind };
          return stillFor(i, true);
        }
        const people = pictureCast(sc, new Set(faces.keys())).map(castOf).filter((c): c is CastMember => !!c);
        const speaker = sc.voice?.trim() && !sc.offCamera ? people.find((c) => c.id === sc.speaker) : undefined;
        const extra = sc.extra ? p.series?.extras?.find((e) => e.id === sc.extra) : undefined;
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const url = kind === "cast" && people.length
              ? await sceneWithCharacters(people.map((c) => faces.get(c.id)!), scenePicturePrompt(sc.shot, people, speaker), p.ratio)
              : await plainScenePicture(extra?.look ? `${sc.shot} ${extra.name}: ${extra.look}.` : sc.shot, p.ratio);
            const got = await fetch(url);
            if (!got.ok) throw new Error(`picture download ${got.status}`);
            const file = join(workDir, `still-${i}.jpg`);
            await writeFile(file, Buffer.from(await got.arrayBuffer()));
            return { file, kind: kind === "cast" && people.length ? "cast" : "plain" };
          } catch (err) { console.error(`[director ${jobId}] scene ${i + 1} picture:`, err); if (isStopError(err)) throw err; }
        }
        return null;
      })());
      return stills.get(key)!;
    };
    const pictureOne = async (i: number): Promise<Clip | null> => {
      const sc = p.scenes[i];
      const still = await stillFor(i);
      if (!still) return null;
      const file = join(workDir, `scene-${i}.mp4`);
      await moveStill(still.file, file, sz, MOVES[i % MOVES.length]);
      const recorded = join(workDir, `voice-${i}.wav`);
      return { file, caption: sc.caption, voice: sc.voice ?? "", ...(sc.voice?.trim() && existsSync(recorded) ? { voiceFile: recorded } : {}), cost: PICTURE_PRICES[still.kind], ratio: p.ratio };
    };
    const presentOne = async (i: number): Promise<Clip> => {
      const sc = p.scenes[i];
      const raw = join(workDir, `voice-${i}-raw.wav`), fit = join(workDir, `voice-${i}.wav`), full = join(workDir, `pres-${i}.wav`);
      if (!existsSync(fit)) { await writeFile(raw, await speak(sc.voice, p.voice!, fetch, p.language ?? "en")); await fitVoice(raw, fit); }
      await padTo(fit, full, SCENE_SECONDS);
      const snd = await shareFile(full, "wav"); shared.push(snd.name);
      const url = await waitForFal(await createTalkingPhotoTask({ imageUrl: photoUrl!, audioUrl: snd.url, resolution: p.resolution === "480p" || !p.resolution ? "480p" : "720p" }));
      const res = await fetch(url);
      if (!res.ok) throw new Error(`talking photo download ${res.status}`);
      const file = join(workDir, `scene-${i}.mp4`);
      await writeFile(file, Buffer.from(await res.arrayBuffer()));
      return { file, caption: sc.caption, voice: sc.voice, voiceFile: fit, lipSync: true, cost: p.creditsPerPresenterScene ?? p.creditsPerScene, ratio: p.ratio };
    };
    let presenterFellBack = 0;
    // 1. One real clip per scene, 3 scenes filmed at the same time, kept in order. A scene that fails is tried once
    // more, then skipped (and not charged). A payment or key problem stops everything and gives all credits back.
    const clips: (Clip | null)[] = p.scenes.map(() => null);
    let done = 0, next = 0, stop: unknown = null;
    // Re-filming one scene: the other scenes (and their voices) are taken from the advert as it was. The re-filmed
    // scene keeps its recorded voice when its line didn't change, so no new voice is needed.
    // Another size: every scene (and voice) is taken from the advert as it was, and only the shape changes.
    if (p.refilm || p.resize) {
      if (!p.kept || p.kept.length !== p.scenes.length || (p.refilm && (target < 0 || target >= p.scenes.length))) throw new UserFacingError("This advert's scenes couldn't be found. Your credits were given back.");
      await Promise.all(p.kept.map(async (k, i) => {
        if (i === target) {
          if (k.voice && k.line.trim() === p.scenes[i].voice.trim()) await downloadToLocalFile(k.voice, join(workDir, `voice-${i}.wav`));
          return;
        }
        const file = join(workDir, `scene-${i}.mp4`);
        await downloadToLocalFile(k.clip, file);
        let voiceFile: string | undefined;
        if (k.voice) { voiceFile = join(workDir, `kept-voice-${i}.wav`); await downloadToLocalFile(k.voice, voiceFile); }
        clips[i] = { file, caption: p.scenes[i].caption, voice: p.scenes[i].voice, voiceFile, lipSync: k.lipSync, cost: 0, keptClip: k.clip, keptVoice: k.voice, ratio: k.ratio ?? p.ratio };
      }));
    }
    const filmOne = async (i: number) => {
      const sc = p.scenes[i];
      if (!filming(i)) return;
      if (p.series?.pictures) {
        try { clips[i] = await pictureOne(i); } catch (err) {
          console.error(`[director ${jobId}] scene ${i + 1} picture drama:`, err);
          if (isStopError(err)) throw new UserFacingError("The picture service can't take orders right now. Your credits were given back — please try again later.");
        }
        done++;
        await setJob(jobId, { status: "GENERATING", progress: Math.round(5 + (done / p.scenes.length) * 80), statusMessage: `Made ${done} of ${p.scenes.length} scenes` }).catch(() => {});
        return;
      }
      if (p.series) {
        let c: Clip | null = null;
        try { c = await seriesOne(i); } catch (err) {
          if (isStopError(err)) throw new UserFacingError("The video service can't take orders right now. Your credits were given back — please try again later.");
        }
        if (c) {
          clips[i] = c; done++;
          await setJob(jobId, { status: "GENERATING", progress: Math.round(5 + (done / p.scenes.length) * 80), statusMessage: `Filmed ${done} of ${p.scenes.length} scenes` }).catch(() => {});
          return;
        }
      }
      // A presenter scene is tried twice; if the photo can't be made to speak, the scene is filmed the normal way
      // (at the normal price) and its line is read as voice-over.
      if (sc.presenter && photoUrl && sc.voice.trim()) {
        for (let attempt = 0; attempt < 2 && !clips[i] && !stop; attempt++) {
          try { clips[i] = await presentOne(i); } catch (err) {
            console.error(`[director ${jobId}] presenter scene ${i + 1} attempt ${attempt + 1}:`, err);
            if (isStopError(err)) throw new UserFacingError("The video service can't take orders right now. Your credits were given back — please try again later.");
          }
        }
        if (clips[i]) {
          done++;
          await setJob(jobId, { status: "GENERATING", progress: Math.round(5 + (done / p.scenes.length) * 80), statusMessage: `Filmed ${done} of ${p.scenes.length} scenes` }).catch(() => {});
          return;
        }
        presenterFellBack++;
      }
      let url: string | null = null;
      for (let attempt = 0; attempt < 2 && !url && !stop; attempt++) {
        try {
          url = (await generateViaFal(jobId, "text", { prompt: sc.shot, negativePrompt: "text, letters, watermark, logo, subtitles, blurry, distorted faces, extra fingers", ratio: p.ratio, duration: SCENE_SECONDS, resolution: p.resolution ?? "480p" })).videoUrl;
        } catch (err) {
          console.error(`[director ${jobId}] scene ${i + 1} attempt ${attempt + 1}:`, err);
          if (isStopError(err)) throw new UserFacingError("The video service can't take orders right now. Your credits were given back — please try again later.");
        }
      }
      if (url) {
        const res = await fetch(url).catch(() => null);
        if (res?.ok) {
          const file = join(workDir, `scene-${i}.mp4`);
          await writeFile(file, Buffer.from(await res.arrayBuffer()));
          const fit = join(workDir, `voice-${i}.wav`); // already recorded for a presenter try, or kept from before
          clips[i] = { file, caption: sc.caption, voice: sc.voice ?? "", voiceFile: existsSync(fit) && sc.voice?.trim() ? fit : undefined, cost: p.creditsPerScene, ratio: p.ratio };
        }
      }
      done++;
      await setJob(jobId, { status: "GENERATING", progress: Math.round(5 + (done / p.scenes.length) * 80), statusMessage: `Filmed ${done} of ${p.scenes.length} scenes` }).catch(() => {});
    };
    // 0. Every voice line is recorded BEFORE anything is paid for: the free voice service has a small daily limit, and
    // a drama or advert with silent lines isn't worth the pictures. If a line can't be recorded, nothing is filmed and
    // every credit goes back. (Another size reuses the advert's voices, so nothing is recorded.)
    if ((p.voice || p.series) && !p.resize) {
      const need = p.scenes.map((sc, i) => ({ sc, i })).filter(({ sc, i }) => filming(i) && sc.voice?.trim() && !existsSync(join(workDir, `voice-${i}.wav`)));
      if (need.length) {
        await setJob(jobId, { status: "GENERATING", progress: 3, statusMessage: "Recording the voices" }).catch(() => {});
        let k = 0, failed = 0;
        await Promise.all(Array.from({ length: Math.min(2, need.length) }, async () => {
          while (k < need.length && !failed) {
            const { sc, i } = need[k++];
            const who = p.series ? (castOf(sc.speaker) ?? p.series.extras?.find((e) => e.id === sc.extra)) : undefined;
            const raw = join(workDir, `voice-${i}-raw.wav`), fit = join(workDir, `voice-${i}.wav`);
            try {
              await writeFile(raw, await speak(sc.voice, who ? (who.voice as CastVoiceId) : (p.voice ?? "deep"), fetch, p.language ?? "en", who ? sc.mood || "natural" : ""));
              await fitVoice(raw, fit);
            } catch (err) { failed++; console.error(`[director ${jobId}] voice line ${i + 1} (before filming):`, err); }
          }
        }));
        if (failed) throw new UserFacingError("The voices couldn't be recorded right now (the free voice service has a daily limit). Nothing was filmed and your credits were given back — please try again later, or make it with no voice.");
      }
    }
    await setJob(jobId, { status: "GENERATING", progress: 5, statusMessage: p.resize ? `Making the ${SHAPE_NAME[p.ratio]} version` : p.refilm ? `Re-filming scene ${target + 1}` : `Filming ${p.scenes.length} scenes` });
    await Promise.all(Array.from({ length: Math.min(3, p.scenes.length) }, async () => {
      while (!stop && next < p.scenes.length) {
        const i = next++;
        try { await filmOne(i); } catch (err) { stop = err; }
      }
    }));
    if (stop) throw stop;
    if (p.refilm && !clips[target]) throw new UserFacingError(`Scene ${target + 1} couldn't be filmed again. Your credits were given back — try describing it differently.`);
    for (const c of clips) if (c) made.push(c);
    if (!made.length) throw new UserFacingError("None of the scenes could be filmed. Your credits were given back — try again, maybe with a simpler idea.");

    // 2. Join them: captions, the end card, music.
    await setJob(jobId, { status: "EXPORTING", progress: 88, statusMessage: "Putting your advert together" });
    const capFiles: CapFile[] = [];
    for (let i = 0; i < made.length; i++) {
      if (!made[i].caption) { capFiles.push(null); continue; }
      const f = join(workDir, `cap-${i}.txt`); await writeFile(f, made[i].caption); capFiles.push({ file: f, chars: [...made[i].caption].length });
    }
    let end: { image: boolean; text: CapFile; sub: CapFile } | null = null;
    let endImage: string | null = null;
    if (p.endCard?.text) {
      const t = join(workDir, "end.txt"); await writeFile(t, p.endCard.text);
      const s = p.endCard.sub ? join(workDir, "end-sub.txt") : null; if (s) await writeFile(s, p.endCard.sub!);
      const shape = p.ratio === "16:9" ? "wide" : "tall";
      const img = p.endCard.brandImage && /^[a-z-]+$/.test(p.endCard.brandImage) ? join(BRAND_DIR, `${p.endCard.brandImage}-${shape}.jpg`) : null;
      endImage = img && existsSync(img) ? img : null;
      end = { image: !!endImage, text: { file: t, chars: [...p.endCard.text].length }, sub: s ? { file: s, chars: [...p.endCard.sub!].length } : null };
    }
    // Brand kit: the logo made ready in two sizes (corner and end card), transparent PNG.
    let logoSmall: string | null = null, logoBig: string | null = null;
    if (p.brand?.logoAssetId) {
      try {
        const a = await db.asset.findFirst({ where: { id: p.brand.logoAssetId, userId, kind: "IMAGE" } });
        if (a) {
          const src = join(workDir, "logo-src");
          await downloadToLocalFile(a.storagePath, src);
          const short = Math.min(sz.w, sz.h);
          const fit = (out: string, bw: number, bh: number) => new Promise<void>((res, rej) => ffmpeg(src)
            .outputOptions(["-vf", `scale=${bw}:${bh}:force_original_aspect_ratio=decrease,format=rgba`, "-frames:v 1"]).output(out).on("end", () => res()).on("error", rej).run());
          logoSmall = join(workDir, "logo-small.png"); await fit(logoSmall, Math.round(short * 0.17), Math.round(short * 0.11));
          if (end && !endImage) { logoBig = join(workDir, "logo-big.png"); await fit(logoBig, Math.round(short * 0.42), Math.round(short * 0.24)); }
        }
      } catch (err) { logoSmall = logoBig = null; console.error(`[director ${jobId}] logo:`, err); }
    }
    let music: string | null = null;
    if (p.musicAssetId) {
      const a = await db.asset.findFirst({ where: { id: p.musicAssetId, userId, kind: "AUDIO" } });
      if (a) { music = join(workDir, "music"); await downloadToLocalFile(a.storagePath, music); }
    }
    // Voice-over: each line read by the chosen voice, two at a time. A line that can't be voiced is left out.
    const voiceFiles: { file: string; start: number }[] = [];
    let voiceMissed = 0;
    // (Not for another size: it is the same advert, so a line that couldn't be voiced before stays out.)
    if ((p.voice || p.series) && !p.resize) {
      await setJob(jobId, { status: "EXPORTING", progress: 89, statusMessage: "Recording the voice-over" }).catch(() => {});
      // (A series line is said in its character's own voice; made[] and the scenes line up except when re-filming.)
      const sceneOf = (m: Clip) => p.scenes[clips.indexOf(m)] ?? p.scenes[made.indexOf(m)];
      const lines = made.map((m, i) => ({ i, text: m.voiceFile ? "" : m.voice.trim() })).filter((l) => l.text);
      let k = 0;
      await Promise.all(Array.from({ length: Math.min(2, lines.length) }, async () => {
        while (k < lines.length) {
          const l = lines[k++];
          try {
            const raw = join(workDir, `vo-${l.i}-raw.wav`), fit = join(workDir, `vo-${l.i}.wav`);
            const sc = sceneOf(made[l.i]);
            const who = p.series ? (p.series.cast.find((c) => c.id === sc?.speaker) ?? p.series.extras?.find((e) => e.id === sc?.extra)) : undefined;
            await writeFile(raw, await speak(l.text, who ? (who.voice as CastVoiceId) : p.voice!, fetch, p.language ?? "en", who ? sc?.mood || "natural" : ""));
            await fitVoice(raw, fit);
            made[l.i].voiceFile = fit;
          } catch (err) { voiceMissed++; console.error(`[director ${jobId}] voice line ${l.i + 1}:`, err); }
        }
      }));
    }
    // A line said on camera starts with its scene so it matches the lips; voice-over starts a moment in.
    made.forEach((m, i) => { if (m.voiceFile) voiceFiles.push({ file: m.voiceFile, start: i * SCENE_SECONDS + (m.lipSync ? 0 : 0.15) }); });
    const total = made.length * SCENE_SECONDS + (end ? END_SECONDS : 0);
    // Each scene keeps its own filmed sound; a scene said on camera already has the voice in its clip's sound, which
    // is added separately as its voice line, so its clip sound is left out.
    const sceneSound = await Promise.all(made.map(async (m) => !m.lipSync && (await hasAudio(m.file))));
    const out = join(workDir, "advert.mp4");
    await new Promise<void>((resolve, reject) => {
      const cmd = ffmpeg();
      for (const m of made) cmd.input(m.file);
      if (endImage) cmd.input(endImage).inputOptions(["-loop 1", `-t ${END_SECONDS}`]);
      // Music loops if it is shorter than the advert (it never shortens the video), then fades out at the end.
      if (music) cmd.input(music).inputOptions(["-stream_loop -1"]);
      for (const v of voiceFiles) cmd.input(v.file);
      // Logos go last, so every other input keeps its number.
      let nextInput = made.length + (endImage ? 1 : 0) + (music ? 1 : 0) + voiceFiles.length;
      const logoIn = logoSmall ? nextInput++ : undefined;
      if (logoSmall) cmd.input(logoSmall).inputOptions(["-loop 1", "-framerate 30"]);
      const endLogoIn = logoBig ? nextInput++ : undefined;
      if (logoBig) cmd.input(logoBig).inputOptions(["-loop 1", "-framerate 30", `-t ${END_SECONDS}`]);
      const brand: BrandStyle | undefined = p.brand ? { look: brandLook(p.brand.color), logo: logoIn, endColor: p.brand.color, endLogo: endLogoIn } : undefined;
      let graph = joinGraph(made.length, sz, capFiles, end, brand, made.map((m) => m.ratio !== p.ratio));
      // A series episode: "PART n" at the start (viewers know it's a series) and a small "AI-generated" label all the
      // way through (TikTok, Facebook and YouTube ask for AI videos to be labelled).
      if (p.series) {
        const badge = join(workDir, "part.txt"), ai = join(workDir, "ai.txt");
        writeFileSync(badge, `${p.series.title.slice(0, 30)} · PART ${p.series.part}`); writeFileSync(ai, "AI-generated");
        graph = seriesLabels(graph, sz, p.series.title, badge, ai);
      }
      const maps = ["-map [out]"];
      const mi = made.length + (endImage ? 1 : 0);
      const firstVoice = mi + (music ? 1 : 0);
      const scenes = made.flatMap((m, i) => (sceneSound[i] ? [{ input: i, start: i * SCENE_SECONDS, underVoice: !!m.voiceFile }] : []));
      const sound = audioGraph(total, music ? mi : null, voiceFiles.map((v, k) => ({ input: firstVoice + k, start: v.start })), scenes);
      if (sound) { graph += ";" + sound; maps.push("-map [aout]"); }
      cmd.complexFilter(graph)
        .outputOptions([...maps, "-c:v libx264", "-preset veryfast", "-crf 23", "-pix_fmt yuv420p", "-movflags +faststart", ...(sound ? ["-c:a aac", "-b:a 128k", "-shortest"] : []), "-threads 2"])
        .output(out)
        .on("end", () => resolve())
        .on("error", (e) => reject(e))
        .run();
    });

    // 3. Save it, with a thumbnail, and charge only for the scenes that were made.
    const name = `${p.title || job.project.name}`.slice(0, 80);
    const storagePath = storagePathFor(userId, `${randomUUID()}.mp4`);
    const { size } = await uploadLocalFile(storagePath, out, "video/mp4");
    const asset = await db.asset.create({ data: { userId, projectId: job.projectId, kind: "VIDEO", filename: `${name}.mp4`, storagePath, mimeType: "video/mp4", sizeBytes: size, durationSec: total } });
    let thumbnailAssetId: string | null = null;
    try {
      const thumb = join(workDir, "thumb.jpg");
      await new Promise<void>((resolve, reject) => ffmpeg(out).seekInput(1).frames(1).outputOptions(["-vf", "scale=360:-2"]).output(thumb).on("end", () => resolve()).on("error", reject).run());
      const tp = storagePathFor(userId, `${randomUUID()}.jpg`);
      const { size: ts } = await uploadLocalFile(tp, thumb, "image/jpeg");
      thumbnailAssetId = (await db.asset.create({ data: { userId, projectId: job.projectId, kind: "IMAGE", filename: `${name} thumbnail.jpg`, storagePath: tp, mimeType: "image/jpeg", sizeBytes: ts } })).id;
    } catch (err) { console.error(`[director ${jobId}] thumbnail:`, err); }
    // Every scene is kept (clip and voice) so the customer can re-film one later without paying for the rest.
    let kept: KeptScene[] | undefined;
    try {
      kept = [];
      for (let i = 0; i < made.length; i++) {
        const m = made[i];
        const sc = p.refilm ? p.scenes[i] : p.scenes[clips.indexOf(m)];
        const clip = m.keptClip ?? storagePathFor(userId, `scenes/${randomUUID()}.mp4`);
        if (!m.keptClip) await uploadLocalFile(clip, m.file, "video/mp4");
        let voice = m.keptVoice;
        if (!voice && m.voiceFile) { voice = storagePathFor(userId, `scenes/${randomUUID()}.wav`); await uploadLocalFile(voice, m.voiceFile, "audio/wav"); }
        kept.push({ clip, ...(voice ? { voice } : {}), ...(m.lipSync ? { lipSync: true, presenter: true } : {}), shot: sc.shot, caption: m.caption, line: m.voice, ratio: m.ratio,
          ...(sc.speaker ? { speaker: sc.speaker } : {}), ...(sc.cast?.length ? { cast: sc.cast } : {}), ...(sc.mood ? { mood: sc.mood } : {}),
          ...(sc.extra ? { extra: sc.extra } : {}), ...(sc.offCamera ? { offCamera: true } : {}) });
      }
    } catch (err) { kept = undefined; console.error(`[director ${jobId}] keeping scenes:`, err); }
    const charged = made.reduce((sum, m) => sum + m.cost, 0);
    const refund = job.creditsEstimated - charged;
    if (refund > 0) await db.user.update({ where: { id: userId }, data: { credits: { increment: refund } } });
    await setJob(jobId, {
      status: "COMPLETED", progress: 100, resultAssetId: asset.id, thumbnailAssetId, creditsCharged: charged,
      ...(kept ? { params: { ...p, kept } as object } : {}),
      statusMessage: p.resize ? `Done — ${SHAPE_NAME[p.ratio]} version` : p.refilm ? `Done — scene ${target + 1} re-filmed` : [
        made.length < p.scenes.length ? `${p.scenes.length - made.length} scene(s) couldn't be filmed and weren't charged` : "",
        voiceMissed ? `${voiceMissed} voice line(s) couldn't be recorded` : "",
        presenterFellBack ? `${presenterFellBack} presenter scene(s) were filmed as normal scenes and charged less` : "",
      ].filter(Boolean).join(" · ").replace(/^(.+)$/, "Done — $1") || "Done",
    });
  } catch (err) {
    console.error(`[director ${jobId}] failed:`, err);
    await db.user.update({ where: { id: userId }, data: { credits: { increment: job.creditsEstimated } } }).catch(() => {});
    await setJob(jobId, { status: "FAILED", creditsCharged: 0, error: err instanceof UserFacingError ? err.message : "VIDORA couldn't finish this advert. Your credits were given back — please try again." }).catch(() => {});
  } finally {
    await unshareFiles(shared);
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}
