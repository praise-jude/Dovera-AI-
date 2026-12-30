import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { db } from "../db.js";

// Royalman Cloud (royalmancloud.com) is where customers sign in and pay. Vidora credits are bought from the Royalman
// wallet, and "Open Vidora" on royalmancloud.com signs the customer in here with the same email. Both sides share
// VIDORA_SERVICE_TOKEN; the sign-in key is derived from it so the token itself is never put in a link.
export const PAY_AT = (process.env.ROYALMAN_PAY_URL || "https://royalmancloud.com/account/vidora").replace(/\/$/, "");

function signInKey(): Buffer | null {
  const t = process.env.VIDORA_SERVICE_TOKEN ?? "";
  return t.length >= 32 ? crypto.createHmac("sha256", t).update("vidora-sign-in").digest() : null;
}

// A ticket is used once and lives a few minutes: base64url(JSON {e: email, n: name, x: expires ms, j: random id}).sig
const used = new Map<string, number>();
export function readTicket(ticket: string): { email: string; name: string } | null {
  const key = signInKey();
  if (!key || typeof ticket !== "string" || ticket.length > 2000) return null;
  const [body, sig] = ticket.split(".");
  if (!body || !sig) return null;
  const want = crypto.createHmac("sha256", key).update(body).digest();
  const got = Buffer.from(sig, "base64url");
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
  let p: { e?: unknown; n?: unknown; x?: unknown; j?: unknown };
  try { p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")); } catch { return null; }
  if (typeof p.e !== "string" || typeof p.x !== "number" || typeof p.j !== "string") return null;
  const now = Date.now();
  if (p.x < now || p.x > now + 10 * 60_000) return null;
  for (const [j, x] of used) if (x < now) used.delete(j);
  if (used.has(p.j)) return null;
  used.set(p.j, p.x);
  const email = p.e.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.endsWith("@vidora.local")) return null;
  return { email, name: typeof p.n === "string" ? p.n.slice(0, 80) : "" };
}

// The Vidora account for a Royalman customer's (confirmed) email: found, or made with no credits. It gets a random
// password; the customer can always come in through royalmancloud.com, or set one with Forgot password.
export async function userForEmail(email: string, name?: string) {
  const found = await db.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } } });
  if (found) return found.emailVerified ? found : db.user.update({ where: { id: found.id }, data: { emailVerified: true } });
  const passwordHash = await bcrypt.hash(crypto.randomBytes(24).toString("hex"), 10);
  try {
    return await db.user.create({ data: { email: email.toLowerCase(), passwordHash, name: name || null, credits: 0, emailVerified: true } });
  } catch {
    // Made at the same moment by another request.
    return db.user.findFirstOrThrow({ where: { email: { equals: email, mode: "insensitive" } } });
  }
}
