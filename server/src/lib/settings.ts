import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { db } from "../db.js";

// Encryption for secrets kept in the database (Meta app secret, Page tokens). AES-256-GCM with a key made from
// SETTINGS_KEY (or JWT_SECRET when that isn't set), so a copy of the database alone can't post to anyone's Page.
const key = () => createHash("sha256").update(`vidora-settings:${process.env.SETTINGS_KEY || process.env.JWT_SECRET || ""}`).digest();

export function seal(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return `v1.${iv.toString("base64url")}.${c.getAuthTag().toString("base64url")}.${body.toString("base64url")}`;
}

export function unseal(sealed: string): string {
  const [v, iv, tag, body] = sealed.split(".");
  if (v !== "v1" || !iv || !tag || body === undefined) throw new Error("settings: not a sealed value");
  const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(body, "base64url")), d.final()]).toString("utf8");
}

// Settings are read often (every request to auto-post), so they are remembered for 30 seconds.
let cache: { at: number; map: Map<string, string> } | null = null;
async function all(): Promise<Map<string, string>> {
  if (cache && Date.now() - cache.at < 30_000) return cache.map;
  const rows = await db.appSetting.findMany();
  cache = { at: Date.now(), map: new Map(rows.map((r) => [r.key, r.value])) };
  return cache.map;
}

export async function getSetting(name: string): Promise<string | null> {
  return (await all()).get(name) ?? null;
}
export async function getSecret(name: string): Promise<string | null> {
  const v = await getSetting(name);
  if (!v) return null;
  try { return unseal(v); } catch { return null; }
}
export async function setSetting(name: string, value: string | null, secret = false): Promise<void> {
  cache = null;
  if (value === null || value === "") { await db.appSetting.deleteMany({ where: { key: name } }); return; }
  const stored = secret ? seal(value) : value;
  await db.appSetting.upsert({ where: { key: name }, create: { key: name, value: stored }, update: { value: stored } });
}
export const forgetSettings = () => { cache = null; };
