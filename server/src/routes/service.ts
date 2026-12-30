import crypto from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import { db } from "../db.js";
import { falInfo, overview } from "./admin.js";
import { packs } from "./billing.js";
import { isOwner } from "./auth.js";
import { userForEmail } from "../lib/royalman.js";
import { rewardReferral } from "../lib/referrals.js";

// For the Royalman Cloud admin control center (royalmancloud.com admin → Vidora), server to server: a read-only
// summary of sales, users, videos and the fal.ai balance. Only a request with the shared token VIDORA_SERVICE_TOKEN
// (also in Royalman's .env.production) gets in; without the token set, this doesn't exist (404).
export const serviceRouter = Router();
serviceRouter.use((req: Request, res: Response, next: NextFunction) => {
  const want = process.env.VIDORA_SERVICE_TOKEN ?? "";
  const got = String(req.headers["x-royalman-token"] ?? "");
  const ok = want.length >= 32 && got.length === want.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
  if (!ok) { res.status(404).json({ error: "Not found." }); return; }
  next();
});

serviceRouter.get("/summary", async (_req, res) => {
  const [o, fal, pays] = await Promise.all([
    overview(),
    falInfo().catch(() => null),
    db.payment.findMany({ where: { status: "success" }, orderBy: { createdAt: "desc" }, take: 10, include: { user: { select: { email: true } } } }),
  ]);
  res.json({ ...o, fal, payments: pays.map((p) => ({ naira: Math.round(p.amountKobo / 100), purpose: p.purpose, at: p.createdAt, email: p.user.email })) });
});

// royalmancloud.com → My account → Vidora AI video: the packs and this customer's credits (null: no Vidora account yet).
serviceRouter.post("/account", async (req, res) => {
  const email = String(req.body?.email ?? "").trim().toLowerCase();
  if (!email.includes("@")) { res.status(400).json({ error: "email needed" }); return; }
  const user = await db.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } } });
  const bought = user ? await db.payment.findMany({ where: { userId: user.id, purpose: "credits", status: "success" }, orderBy: { createdAt: "desc" }, take: 10 }) : [];
  res.json({
    packs: packs(),
    credits: user ? (isOwner(user.email) ? null : user.credits) : 0,
    owner: user ? isOwner(user.email) : false,
    history: bought.map((p) => ({ naira: Math.round(p.amountKobo / 100), credits: (p.raw as { credits?: number } | null)?.credits ?? 0, at: p.createdAt })),
  });
});

// Royalman Cloud has taken the money from the customer's wallet: add the pack's credits to the Vidora account with
// that email (made if needed). Once per reference, so Royalman can safely ask again; the price must match the pack.
serviceRouter.post("/credit", async (req, res) => {
  const b = req.body ?? {};
  const email = String(b.email ?? "").trim().toLowerCase();
  const reference = String(b.reference ?? "");
  const pack = packs().find((p) => p.id === b.packId);
  if (!/^rc_[a-z0-9]{8,64}$/.test(reference) || !email.includes("@") || email.endsWith("@vidora.local")) { res.status(400).json({ error: "bad request" }); return; }
  if (!pack || Number(b.naira) !== pack.naira) { res.status(409).json({ error: "that pack or price has changed" }); return; }
  const done = await db.payment.findUnique({ where: { reference } });
  if (done) {
    const u = await db.user.findUnique({ where: { id: done.userId } });
    res.json({ ok: true, again: true, credits: pack.credits, balance: u?.credits ?? 0 });
    return;
  }
  const user = await userForEmail(email, typeof b.name === "string" ? b.name : "");
  const given = await db.$transaction(async (tx) => {
    await tx.payment.create({ data: { userId: user.id, reference, amountKobo: pack.naira * 100, currency: "NGN", status: "success", purpose: "credits", raw: { pack: pack.id, credits: pack.credits, via: "royalman-wallet" } } });
    const u = await tx.user.update({ where: { id: user.id }, data: { credits: { increment: pack.credits } } });
    const ref = await rewardReferral(tx, user.id, pack.credits);
    return { balance: u.credits + ref.friendBonus, bonus: ref.friendBonus };
  }).catch(async (err) => {
    // The same reference at the same moment: the other request added the credits.
    if (await db.payment.findUnique({ where: { reference } })) return null;
    throw err;
  });
  if (!given) { res.json({ ok: true, again: true, credits: pack.credits }); return; }
  res.json({ ok: true, credits: pack.credits + given.bonus, balance: given.balance });
});

// Did a credit with this reference go through? (Royalman asks when an answer was lost, before giving money back.)
serviceRouter.get("/credit/:reference", async (req, res) => {
  const p = await db.payment.findUnique({ where: { reference: String(req.params.reference) } });
  res.json({ found: !!p && p.status === "success" });
});
