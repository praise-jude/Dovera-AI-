import { randomInt } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { db } from "../db.js";

// Invite a friend. Each person has a link (…/?ref=CODE). A friend who opens it gets an account that remembers who
// invited them. Nothing is given for just joining (new accounts are free to make, so that would be free credits for
// anyone); when the friend's FIRST payment goes through, the inviter gets REFERRAL_PERCENT of the pack in credits and
// the friend gets REFERRAL_FRIEND_PERCENT extra. An inviter is rewarded for at most REFERRAL_MONTHLY_CAP friends in 30 days.
const num = (v: string | undefined, d: number, max: number) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : d;
};
export const referralSettings = () => ({
  percent: num(process.env.REFERRAL_PERCENT, 20, 100),
  friendPercent: num(process.env.REFERRAL_FRIEND_PERCENT, 10, 100),
  monthlyCap: num(process.env.REFERRAL_MONTHLY_CAP, 30, 10_000),
  joinDays: 7, // an account can add who invited it only in its first 7 days, and only before it has paid
});

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I/L
const newCode = () => Array.from({ length: 6 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
export const cleanCode = (code: unknown) => (typeof code === "string" ? code.trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12) : "");

// This person's code, made the first time it's asked for.
export async function referralCodeFor(userId: string): Promise<string> {
  const u = await db.user.findUnique({ where: { id: userId }, select: { referralCode: true } });
  if (u?.referralCode) return u.referralCode;
  for (let i = 0; i < 6; i++) {
    const code = newCode();
    const r = await db.user.updateMany({ where: { id: userId, referralCode: null }, data: { referralCode: code } }).catch(() => null);
    if (r?.count === 1) return code;
    const again = await db.user.findUnique({ where: { id: userId }, select: { referralCode: true } });
    if (again?.referralCode) return again.referralCode;
  }
  throw new Error("Couldn't make an invite code");
}

export type JoinResult = "ok" | "unknown" | "self" | "already" | "too-late";

// Remembers who invited this account. Only once, only in its first days and before its first payment, never itself.
export async function joinWithCode(userId: string, rawCode: unknown): Promise<JoinResult> {
  const code = cleanCode(rawCode);
  if (code.length < 4) return "unknown";
  const [me, inviter] = await Promise.all([
    db.user.findUnique({ where: { id: userId }, select: { id: true, referredById: true, createdAt: true, referralCode: true } }),
    db.user.findUnique({ where: { referralCode: code }, select: { id: true, referredById: true } }),
  ]);
  if (!me || !inviter) return "unknown";
  if (inviter.id === me.id) return "self";
  if (inviter.referredById === me.id) return "self"; // two accounts inviting each other
  if (me.referredById) return "already";
  if (Date.now() - me.createdAt.getTime() > referralSettings().joinDays * 86_400_000) return "too-late";
  const paid = await db.payment.count({ where: { userId: me.id, status: "success" } });
  if (paid > 0) return "too-late";
  const r = await db.user.updateMany({ where: { id: me.id, referredById: null }, data: { referredById: inviter.id } });
  return r.count === 1 ? "ok" : "already";
}

// Called inside the transaction that adds a payment's credits. Gives the referral credits once per invited friend.
export async function rewardReferral(tx: Prisma.TransactionClient, userId: string, packCredits: number): Promise<{ friendBonus: number; inviterBonus: number; inviterId?: string }> {
  const none = { friendBonus: 0, inviterBonus: 0 };
  const me = await tx.user.findUnique({ where: { id: userId }, select: { referredById: true, referralRewardedAt: true } });
  if (!me?.referredById || me.referralRewardedAt) return none;
  const s = referralSettings();
  const claimed = await tx.user.updateMany({ where: { id: userId, referralRewardedAt: null }, data: { referralRewardedAt: new Date() } });
  if (claimed.count !== 1) return none;
  const friendBonus = Math.floor((packCredits * s.friendPercent) / 100);
  let inviterBonus = Math.floor((packCredits * s.percent) / 100);
  const recent = await tx.user.count({ where: { referredById: me.referredById, referralRewardedAt: { gte: new Date(Date.now() - 30 * 86_400_000) }, NOT: { id: userId } } });
  if (recent >= s.monthlyCap) inviterBonus = 0;
  if (friendBonus > 0) await tx.user.update({ where: { id: userId }, data: { credits: { increment: friendBonus } } });
  if (inviterBonus > 0) {
    const inv = await tx.user.updateMany({ where: { id: me.referredById }, data: { credits: { increment: inviterBonus }, referralEarned: { increment: inviterBonus } } });
    if (inv.count !== 1) inviterBonus = 0; // the inviter's account was deleted
  }
  return { friendBonus, inviterBonus, inviterId: me.referredById };
}

// What the Invite friends card shows.
export async function referralStats(userId: string) {
  const [code, me, joined, bought] = await Promise.all([
    referralCodeFor(userId),
    db.user.findUnique({ where: { id: userId }, select: { referralEarned: true, referredById: true, referralRewardedAt: true } }),
    db.user.count({ where: { referredById: userId } }),
    db.user.count({ where: { referredById: userId, referralRewardedAt: { not: null } } }),
  ]);
  const s = referralSettings();
  return {
    code, percent: s.percent, friendPercent: s.friendPercent,
    joined, bought, earned: me?.referralEarned ?? 0,
    invited: !!me?.referredById, invitedRewarded: !!me?.referralRewardedAt,
  };
}
