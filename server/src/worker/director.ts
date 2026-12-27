import ffmpegPath from "@ffmpeg-installer/ffmpeg";
import ffmpeg from "fluent-ffmpeg";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { db } from "../db.js";
import { downloadToLocalFile, storagePathFor, uploadLocalFile } from "../lib/storage.js";
import { FalError, type FalResolution } from "../lib/fal.js";
import { SCENE_SECONDS, type PlatformPosts, type Scene } from "../lib/planner.js";
import { generateViaFal, UserFacingError } from "./textToVideo.js";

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
  scenes: Scene[];
  ratio: "9:16" | "16:9" | "1:1";
  resolution?: FalResolution;
  endCard?: { text: string; sub?: string; brandImage?: string };
  musicAssetId?: string;
  posts?: PlatformPosts;
  creditsPerScene: number;
}

const SIZE: Record<DirectorParams["ratio"], { w: number; h: number }> = { "9:16": { w: 720, h: 1280 }, "16:9": { w: 1280, h: 720 }, "1:1": { w: 1080, h: 1080 } };
const END_SECONDS = 3;

const filterPath = (p: string) => p.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");

async function setJob(jobId: string, data: Parameters<typeof db.job.update>[0]["data"]) {
  await db.job.update({ where: { id: jobId }, data });
}

function caption(textFile: string, w: number, h: number, y: string, size: number) {
  return `drawtext=fontfile='${filterPath(FONT_PATH)}':textfile='${filterPath(textFile)}':expansion=none:fontcolor=white:fontsize=${size}:` +
    `box=1:boxcolor=black@0.5:boxborderw=${Math.round(size * 0.45)}:x=(w-text_w)/2:y=${y}`;
}

// The ffmpeg graph that joins the clips: each one cropped to the format, captioned, then the end card.
// A caption is sized to fit the width (bold DejaVu is about 0.62 of its size per character, plus the box padding).
export const fitSize = (chars: number, w: number, base: number) => Math.max(18, Math.min(base, Math.floor((w * 0.86) / (Math.max(1, chars) * 0.62 + 0.9))));
export type CapFile = { file: string; chars: number } | null;
export function joinGraph(n: number, sz: { w: number; h: number }, captions: CapFile[], end: { image: boolean; text: CapFile; sub: CapFile } | null) {
  const { w, h } = sz;
  const size = Math.round(Math.min(w, h) * 0.06);
  const parts: string[] = [];
  const labels: string[] = [];
  for (let i = 0; i < n; i++) {
    const c = captions[i];
    const cap = c ? `,${caption(c.file, w, h, "h*0.78", fitSize(c.chars, w, size))}` : "";
    parts.push(`[${i}:v]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1,fps=30,trim=duration=${SCENE_SECONDS},setpts=PTS-STARTPTS${cap}[v${i}]`);
    labels.push(`[v${i}]`);
  }
  if (end) {
    const src = end.image ? `[${n}:v]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1,fps=30,boxblur=8:2,eq=brightness=-0.35` : `color=c=0x0A0B0D:s=${w}x${h}:r=30`;
    const t = end.text ? `,${caption(end.text.file, w, h, "(h-text_h)/2", fitSize(end.text.chars, w, Math.round(size * 1.35)))}` : "";
    const s = end.sub ? `,${caption(end.sub.file, w, h, "h*0.6", fitSize(end.sub.chars, w, size))}` : "";
    parts.push(`${src},trim=duration=${END_SECONDS},setpts=PTS-STARTPTS${t}${s}[vend]`);
    labels.push("[vend]");
  }
  parts.push(`${labels.join("")}concat=n=${labels.length}:v=1:a=0[out]`);
  return parts.join(";");
}

export async function runDirectorJob(jobId: string): Promise<void> {
  const job = await db.job.findUnique({ where: { id: jobId }, include: { project: true } });
  if (!job) return;
  const p = job.params as unknown as DirectorParams;
  const userId = job.project.userId;
  const workDir = await mkdtemp(join(tmpdir(), "vidora-dir-"));
  const made: { file: string; caption: string }[] = [];
  try {
    // 1. One real clip per scene, 3 scenes filmed at the same time, kept in order. A scene that fails is tried once
    // more, then skipped (and not charged). A payment or key problem stops everything and gives all credits back.
    const clips: ({ file: string; caption: string } | null)[] = p.scenes.map(() => null);
    let done = 0, next = 0, stop: unknown = null;
    const filmOne = async (i: number) => {
      const sc = p.scenes[i];
      let url: string | null = null;
      for (let attempt = 0; attempt < 2 && !url && !stop; attempt++) {
        try {
          url = (await generateViaFal(jobId, "text", { prompt: sc.shot, negativePrompt: "text, letters, watermark, logo, subtitles, blurry, distorted faces, extra fingers", ratio: p.ratio, duration: SCENE_SECONDS, resolution: p.resolution ?? "480p" })).videoUrl;
        } catch (err) {
          console.error(`[director ${jobId}] scene ${i + 1} attempt ${attempt + 1}:`, err);
          if (err instanceof FalError && (err.status === 401 || err.status === 403 || /balance|credit|payment/i.test(err.message))) throw new UserFacingError("The video service can't take orders right now. Your credits were given back — please try again later.");
        }
      }
      if (url) {
        const res = await fetch(url).catch(() => null);
        if (res?.ok) {
          const file = join(workDir, `scene-${i}.mp4`);
          await writeFile(file, Buffer.from(await res.arrayBuffer()));
          clips[i] = { file, caption: sc.caption };
        }
      }
      done++;
      await setJob(jobId, { status: "GENERATING", progress: Math.round(5 + (done / p.scenes.length) * 80), statusMessage: `Filmed ${done} of ${p.scenes.length} scenes` }).catch(() => {});
    };
    await setJob(jobId, { status: "GENERATING", progress: 5, statusMessage: `Filming ${p.scenes.length} scenes` });
    await Promise.all(Array.from({ length: Math.min(3, p.scenes.length) }, async () => {
      while (!stop && next < p.scenes.length) {
        const i = next++;
        try { await filmOne(i); } catch (err) { stop = err; }
      }
    }));
    if (stop) throw stop;
    for (const c of clips) if (c) made.push(c);
    if (!made.length) throw new UserFacingError("None of the scenes could be filmed. Your credits were given back — try again, maybe with a simpler idea.");

    // 2. Join them: captions, the end card, music.
    await setJob(jobId, { status: "EXPORTING", progress: 88, statusMessage: "Putting your advert together" });
    const sz = SIZE[p.ratio] ?? SIZE["9:16"];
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
    let music: string | null = null;
    if (p.musicAssetId) {
      const a = await db.asset.findFirst({ where: { id: p.musicAssetId, userId, kind: "AUDIO" } });
      if (a) { music = join(workDir, "music"); await downloadToLocalFile(a.storagePath, music); }
    }
    const total = made.length * SCENE_SECONDS + (end ? END_SECONDS : 0);
    const out = join(workDir, "advert.mp4");
    await new Promise<void>((resolve, reject) => {
      const cmd = ffmpeg();
      for (const m of made) cmd.input(m.file);
      if (endImage) cmd.input(endImage).inputOptions(["-loop 1", `-t ${END_SECONDS}`]);
      // Music loops if it is shorter than the advert (it never shortens the video), then fades out at the end.
      if (music) cmd.input(music).inputOptions(["-stream_loop -1"]);
      let graph = joinGraph(made.length, sz, capFiles, end);
      const maps = ["-map [out]"];
      if (music) {
        const mi = made.length + (endImage ? 1 : 0);
        graph += `;[${mi}:a]atrim=duration=${total},afade=t=out:st=${Math.max(0, total - 1.5)}:d=1.5,volume=0.8[aout]`;
        maps.push("-map [aout]");
      }
      cmd.complexFilter(graph)
        .outputOptions([...maps, "-c:v libx264", "-preset veryfast", "-crf 23", "-pix_fmt yuv420p", "-movflags +faststart", ...(music ? ["-c:a aac", "-b:a 128k", "-shortest"] : []), "-threads 2"])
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
    const charged = made.length * p.creditsPerScene;
    const refund = job.creditsEstimated - charged;
    if (refund > 0) await db.user.update({ where: { id: userId }, data: { credits: { increment: refund } } });
    await setJob(jobId, {
      status: "COMPLETED", progress: 100, resultAssetId: asset.id, thumbnailAssetId, creditsCharged: charged,
      statusMessage: made.length < p.scenes.length ? `Done — ${p.scenes.length - made.length} scene(s) couldn't be filmed and weren't charged` : "Done",
    });
  } catch (err) {
    console.error(`[director ${jobId}] failed:`, err);
    await db.user.update({ where: { id: userId }, data: { credits: { increment: job.creditsEstimated } } }).catch(() => {});
    await setJob(jobId, { status: "FAILED", creditsCharged: 0, error: err instanceof UserFacingError ? err.message : "VIDORA couldn't finish this advert. Your credits were given back — please try again." }).catch(() => {});
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}
