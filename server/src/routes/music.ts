import { Router } from "express";
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { db } from "../db.js";
import { requireAuth, type AuthedRequest } from "../lib/auth.js";
import { saveFile, storagePathFor } from "../lib/storage.js";

// VIDORA's built-in music: original tracks made by scripts/make-music.mjs, owned by Royalman Cloud and free for every
// VIDORA user to use in their videos. Anyone can listen; "Use" copies a track into the user's own music library, so
// slideshows and the Director use it exactly like music they uploaded themselves.
const DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "assets", "music");
interface Track { id: string; title: string; mood: string; bpm: number; seconds: number }
function catalog(): Track[] {
  try {
    const c = JSON.parse(readFileSync(join(DIR, "catalog.json"), "utf8"));
    return (c.tracks as Track[]).filter((t) => /^[a-z0-9-]+$/.test(t.id) && existsSync(join(DIR, `${t.id}.mp3`)));
  } catch {
    return [];
  }
}
const libraryName = (t: Track) => `${t.title} (VIDORA music).mp3`;

export const musicRouter = Router();

musicRouter.get("/stock", (_req, res) => {
  res.setHeader("Cache-Control", "public, max-age=3600");
  res.json({ tracks: catalog().map((t) => ({ ...t, previewUrl: `/music/stock/${t.id}/file` })) });
});

// Listening before choosing (range requests work, so the player can skip ahead).
musicRouter.get("/stock/:id/file", (req, res) => {
  const t = catalog().find((x) => x.id === req.params.id);
  if (!t) { res.status(404).json({ error: "Track not found." }); return; }
  res.sendFile(join(DIR, `${t.id}.mp3`), { maxAge: "7d", headers: { "Content-Type": "audio/mpeg" } });
});

musicRouter.post("/stock/:id/use", requireAuth, async (req: AuthedRequest, res) => {
  const t = catalog().find((x) => x.id === req.params.id);
  if (!t) { res.status(404).json({ error: "Track not found." }); return; }
  const existing = await db.asset.findFirst({ where: { userId: req.userId!, kind: "AUDIO", filename: libraryName(t) } });
  if (existing) { res.json({ asset: existing, alreadyAdded: true }); return; }
  const data = await readFile(join(DIR, `${t.id}.mp3`));
  const storagePath = storagePathFor(req.userId!, `music-${t.id}.mp3`);
  await saveFile(storagePath, data, "audio/mpeg");
  const asset = await db.asset.create({
    data: { userId: req.userId!, kind: "AUDIO", category: "MUSIC", filename: libraryName(t), storagePath, mimeType: "audio/mpeg", sizeBytes: data.length, durationSec: t.seconds },
  });
  res.status(201).json({ asset, alreadyAdded: false });
});
