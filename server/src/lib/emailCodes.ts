import { createHash, randomInt, timingSafeEqual } from "node:crypto";
import { db } from "../db.js";
import { mailConfigured, sendMail } from "./mail.js";

// Six-digit email codes. "reset": forgot password. "claim": prove an email is yours before it's saved to an account.
// Only a keyed hash is stored; a code works for 15 minutes and 5 tries, and at most 3 are sent per email in 15 minutes.
export type CodePurpose = "reset" | "claim";
const TTL_MS = 15 * 60 * 1000;
const MAX_TRIES = 5;
const MAX_SENT = 3;

const hashOf = (email: string, purpose: CodePurpose, code: string) =>
  createHash("sha256").update(`${process.env.JWT_SECRET}|${purpose}|${email.toLowerCase()}|${code}`).digest("hex");

export async function issueCode(email: string, purpose: CodePurpose, userId: string): Promise<"sent" | "limited" | "failed" | "off"> {
  if (!mailConfigured()) return "off";
  const e = email.toLowerCase();
  const recent = await db.emailCode.count({ where: { email: e, purpose, createdAt: { gte: new Date(Date.now() - TTL_MS) } } });
  if (recent >= MAX_SENT) return "limited";
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const row = await db.emailCode.create({ data: { email: e, purpose, userId, codeHash: hashOf(e, purpose, code), expiresAt: new Date(Date.now() + TTL_MS) } });
  const what = purpose === "reset" ? "reset your VIDORA password" : "save this email to your VIDORA account";
  const sent = await sendMail(e, `Your VIDORA code: ${code}`,
    `Your VIDORA code is ${code}\n\nUse it to ${what}. It works for 15 minutes.\n\n` +
    `If you didn't ask for this, you can ignore this email; nothing changes without the code.\n\n` +
    `Need help? info@royalmancloud.com\nVIDORA by Royalman Cloud · https://vidora.royalmancloud.com`);
  if (!sent.ok) {
    console.error("[email code]", sent.error);
    await db.emailCode.delete({ where: { id: row.id } }).catch(() => {});
    return "failed";
  }
  return "sent";
}

// True when the code is right for this email, purpose and account. A right code is used up; a wrong one counts a try.
export async function checkCode(email: string, purpose: CodePurpose, userId: string, code: string): Promise<boolean> {
  const e = email.toLowerCase();
  if (!/^\d{6}$/.test(code.trim())) return false;
  const row = await db.emailCode.findFirst({ where: { email: e, purpose, userId, expiresAt: { gt: new Date() } }, orderBy: { createdAt: "desc" } });
  if (!row || row.attempts >= MAX_TRIES) return false;
  const want = Buffer.from(row.codeHash, "hex"), got = Buffer.from(hashOf(e, purpose, code.trim()), "hex");
  if (want.length !== got.length || !timingSafeEqual(want, got)) {
    await db.emailCode.update({ where: { id: row.id }, data: { attempts: { increment: 1 } } }).catch(() => {});
    return false;
  }
  await db.emailCode.deleteMany({ where: { email: e, purpose } });
  return true;
}

// Simple in-memory counters (one Vidora process): how often something happened recently, per key.
export function counter(max: number, windowMs: number) {
  const seen = new Map<string, number[]>();
  const recent = (key: string) => (seen.get(key) ?? []).filter((t) => Date.now() - t < windowMs);
  return {
    full: (key: string) => recent(key).length >= max,
    add: (key: string) => { const r = recent(key); r.push(Date.now()); seen.set(key, r); if (seen.size > 50_000) seen.clear(); },
    clear: (key: string) => { seen.delete(key); },
  };
}
