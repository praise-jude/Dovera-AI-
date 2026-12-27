import { Router } from "express";
import { randomBytes } from "node:crypto";
import { copyFile, mkdir, readdir, rm, stat } from "node:fs/promises";
import { join, resolve } from "node:path";

// Short-lived links for files fal.ai has to fetch (the presenter's photo and voice line). Each file gets a random
// 48-letter name that opens only that file, needs no login token, and is deleted when the advert is done (anything
// left over is removed after 2 hours). Nothing else in storage can be reached this way.
const DIR = () => resolve(process.env.STORAGE_DIR || "storage", "_shared");
const PUBLIC_API_BASE = () => process.env.PUBLIC_API_BASE || `${(process.env.PUBLIC_URL || "https://vidora.royalmancloud.com").replace(/\/$/, "")}/api`;
const NAME = /^[a-f0-9]{48}\.(jpg|wav)$/;
const TYPES: Record<string, string> = { jpg: "image/jpeg", wav: "audio/wav" };
const MAX_AGE_MS = 2 * 60 * 60 * 1000;

async function sweep() {
  const dir = DIR();
  for (const f of await readdir(dir).catch(() => [] as string[])) {
    const p = join(dir, f);
    const s = await stat(p).catch(() => null);
    if (s && Date.now() - s.mtimeMs > MAX_AGE_MS) await rm(p, { force: true }).catch(() => {});
  }
}

export async function shareFile(localPath: string, ext: "jpg" | "wav"): Promise<{ url: string; name: string }> {
  await mkdir(DIR(), { recursive: true });
  void sweep();
  const name = `${randomBytes(24).toString("hex")}.${ext}`;
  await copyFile(localPath, join(DIR(), name));
  return { url: `${PUBLIC_API_BASE()}/media/${name}`, name };
}

export async function unshareFiles(names: string[]): Promise<void> {
  await Promise.all(names.map((n) => (NAME.test(n) ? rm(join(DIR(), n), { force: true }).catch(() => {}) : null)));
}

export const sharedMediaRouter = Router();
sharedMediaRouter.get("/:name", async (req, res) => {
  const name = req.params.name;
  const p = NAME.test(name) ? join(DIR(), name) : null;
  const s = p ? await stat(p).catch(() => null) : null;
  if (!p || !s || Date.now() - s.mtimeMs > MAX_AGE_MS) { res.status(404).json({ error: "Not found." }); return; }
  res.set({ "content-type": TYPES[name.split(".")[1]], "cache-control": "no-store", "x-robots-tag": "noindex" });
  res.sendFile(p);
});
