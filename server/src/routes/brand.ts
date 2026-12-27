import { Router } from "express";
import { z } from "zod";
import { db } from "../db.js";
import { requireAuth, type AuthedRequest } from "../lib/auth.js";
import { readText, saveFile, storagePathFor } from "../lib/storage.js";
import { blockedReason } from "../lib/promptGuard.js";

// Brand kit: a customer's logo, colour, name, website and tagline, saved once and put on every Director advert
// (logo in the corner, captions and end card in the brand colour). Kept as a small file next to their uploads.
export interface BrandKit { name: string; website: string; tagline: string; color: string; logoAssetId?: string }

const kitPath = (userId: string) => storagePathFor(userId, "brand.json");
export async function loadBrand(userId: string): Promise<BrandKit | null> {
  const t = await readText(kitPath(userId)).catch(() => null);
  if (!t) return null;
  try { return JSON.parse(t) as BrandKit; } catch { return null; }
}

const kitSchema = z.object({
  name: z.string().trim().max(60).default(""),
  website: z.string().trim().max(60).default(""),
  tagline: z.string().trim().max(80).default(""),
  color: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, "Choose a colour.").default("#10C98F"),
  logoAssetId: z.string().optional(),
});

export const brandRouter = Router();
brandRouter.use(requireAuth);
brandRouter.get("/", async (req: AuthedRequest, res) => { res.json({ brand: await loadBrand(req.userId!) }); });
brandRouter.put("/", async (req: AuthedRequest, res) => {
  const b = kitSchema.safeParse(req.body ?? {});
  if (!b.success) { res.status(400).json({ error: b.error.issues[0]?.message ?? "Check your brand kit." }); return; }
  const k = b.data;
  if (!k.name && !k.website) { res.status(400).json({ error: "Enter your business name or website." }); return; }
  const blocked = blockedReason(k.name, k.website, k.tagline);
  if (blocked) { res.status(400).json({ error: blocked }); return; }
  if (k.logoAssetId && !(await db.asset.findFirst({ where: { id: k.logoAssetId, userId: req.userId!, kind: "IMAGE" } }))) {
    res.status(400).json({ error: "Choose your logo again." }); return;
  }
  const kit: BrandKit = { name: k.name, website: k.website, tagline: k.tagline, color: k.color.toUpperCase(), ...(k.logoAssetId ? { logoAssetId: k.logoAssetId } : {}) };
  await saveFile(kitPath(req.userId!), Buffer.from(JSON.stringify(kit)), "application/json");
  res.json({ brand: kit });
});
