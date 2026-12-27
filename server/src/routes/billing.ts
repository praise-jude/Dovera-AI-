import { Router } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { db } from "../db.js";
import { requireAuth, type AuthedRequest } from "../lib/auth.js";
import { initializeCharge, isKorapayConfigured, verifyCharge, verifyWebhook } from "../lib/korapay.js";
import { rewardReferral } from "../lib/referrals.js";

// Credits are bought in packs with Korapay (the royalmancloud.com merchant account). No subscriptions.
// One credit pays for 0.2 s of 480p AI video (a 5-second scene is 25 credits at 480p, 50 at 720p, 75 at 1080p);
// fal.ai costs about $0.01 a credit, so these prices leave room for failed tries and Korapay's fee.
// The packs can be changed without code: VIDORA_PACKS='[{"id":"starter","credits":100,"naira":3000}, ...]'.
export interface Pack { id: string; name: string; credits: number; naira: number; note: string }
const DEFAULT_PACKS: Pack[] = [
  { id: "starter", name: "Starter", credits: 100, naira: 3000, note: "4 scenes · a 20-second video" },
  { id: "creator", name: "Creator", credits: 300, naira: 8500, note: "12 scenes · a 60-second video" },
  { id: "business", name: "Business", credits: 1000, naira: 27000, note: "40 scenes · about 3 minutes of video" },
  { id: "agency", name: "Agency", credits: 3000, naira: 75000, note: "120 scenes · about 10 minutes of video" },
];
function packs(): Pack[] {
  try {
    const raw = JSON.parse(process.env.VIDORA_PACKS ?? "null");
    if (Array.isArray(raw) && raw.length) {
      return raw
        .map((p: any) => ({ id: String(p.id), name: String(p.name ?? p.id), credits: Math.floor(Number(p.credits)), naira: Math.floor(Number(p.naira)), note: String(p.note ?? "") }))
        .filter((p) => /^[a-z0-9-]{1,30}$/.test(p.id) && p.credits > 0 && p.naira >= 100);
    }
  } catch { /* bad setting: use the defaults */ }
  return DEFAULT_PACKS;
}

const PUBLIC_URL = (process.env.PUBLIC_URL || process.env.CORS_ORIGIN?.split(",")[0] || "https://vidora.royalmancloud.com").replace(/\/$/, "");

// Gives the credits for a reference once, after Korapay itself says it was paid the right amount. Safe to call any
// number of times (the browser's return, the webhook, a refresh): only the first successful call adds credits.
export async function settlePayment(reference: string): Promise<{ status: string; credits?: number }> {
  const pay = await db.payment.findUnique({ where: { reference } });
  if (!pay) return { status: "unknown" };
  if (pay.status === "success") return { status: "success" };
  const v = await verifyCharge(reference);
  if (!v.paid) {
    const next = v.status === "failed" ? "failed" : "pending";
    if (next !== pay.status) await db.payment.update({ where: { reference }, data: { status: next } });
    return { status: next };
  }
  const stored = (pay.raw ?? {}) as { credits?: number; pack?: string };
  if (v.amountKobo !== pay.amountKobo || (v.currency && v.currency !== "NGN") || !stored.credits) {
    await db.payment.update({ where: { reference }, data: { status: "amount_mismatch", raw: { ...stored, verified: v.raw } } });
    console.error(`[billing] ${reference}: paid amount doesn't match the order`);
    return { status: "failed" };
  }
  const credits = stored.credits;
  const given = await db.$transaction(async (tx) => {
    const r = await tx.payment.updateMany({ where: { reference, status: { not: "success" } }, data: { status: "success", raw: { ...stored, verified: v.raw } } });
    if (r.count !== 1) return null;
    await tx.user.update({ where: { id: pay.userId }, data: { credits: { increment: credits } } });
    // A friend's first payment: extra credits for them and for whoever invited them (once).
    const ref = await rewardReferral(tx, pay.userId, credits);
    if (ref.friendBonus || ref.inviterBonus) {
      await tx.payment.update({ where: { reference }, data: { raw: { ...stored, verified: v.raw, referral: { friendBonus: ref.friendBonus, inviterBonus: ref.inviterBonus, inviterId: ref.inviterId } } } });
    }
    return ref;
  });
  if (given?.inviterBonus) console.log(`[referral] ${pay.userId}'s first payment gave ${given.inviterBonus} credits to ${given.inviterId} and ${given.friendBonus} to the friend`);
  return given ? { status: "success", credits: credits + given.friendBonus } : { status: "success" };
}

// Korapay calls this when a charge changes. Signature first; then the charge is checked with Korapay directly.
export const korapayWebhookRouter = Router();
korapayWebhookRouter.post("/", async (req, res) => {
  if (!verifyWebhook(req.header("x-korapay-signature"), req.body)) {
    res.status(401).json({ error: "Invalid signature." });
    return;
  }
  const reference = String(req.body?.data?.reference ?? "");
  if (!reference.startsWith("vidora_") || req.body?.event !== "charge.success") {
    res.json({ received: true });
    return;
  }
  try {
    const r = await settlePayment(reference);
    // Not confirmed yet: a non-2xx makes Korapay try again later.
    if (r.status === "pending") { res.status(503).json({ retry: true }); return; }
    res.json({ received: true });
  } catch (err) {
    console.error("[billing] webhook:", err);
    res.status(503).json({ retry: true });
  }
});

export const billingRouter = Router();
billingRouter.use(requireAuth);

billingRouter.get("/packs", async (req: AuthedRequest, res) => {
  const user = await db.user.findUniqueOrThrow({ where: { id: req.userId! } });
  res.json({ packs: packs(), credits: user.credits, ready: isKorapayConfigured() });
});

billingRouter.post("/buy", async (req: AuthedRequest, res) => {
  const body = z.object({ packId: z.string().max(30) }).safeParse(req.body);
  const pack = body.success ? packs().find((p) => p.id === body.data.packId) : undefined;
  if (!pack) { res.status(400).json({ error: "Choose a credit pack." }); return; }
  if (!isKorapayConfigured()) { res.status(503).json({ error: "Payments are being switched on. Please try again shortly." }); return; }
  const user = await db.user.findUniqueOrThrow({ where: { id: req.userId! } });
  // Device accounts have a made-up address; Korapay only needs one for the receipt.
  const email = user.email.endsWith("@vidora.local") ? "info@royalmancloud.com" : user.email;
  const reference = `vidora_${randomUUID().replace(/-/g, "")}`;
  const amountKobo = pack.naira * 100;
  await db.payment.create({ data: { userId: user.id, reference, amountKobo, currency: "NGN", status: "pending", purpose: "credits", raw: { pack: pack.id, credits: pack.credits } } });
  try {
    const { checkoutUrl } = await initializeCharge({
      amountKobo, reference, email,
      redirectUrl: `${PUBLIC_URL}/?reference=${reference}`,
      notificationUrl: `${PUBLIC_URL}/api/billing/korapay-webhook`,
      description: `VIDORA AI: ${pack.credits} credits`,
    });
    res.status(201).json({ checkoutUrl, reference });
  } catch (err) {
    console.error("[billing] start checkout:", err);
    await db.payment.update({ where: { reference }, data: { status: "failed" } }).catch(() => {});
    res.status(502).json({ error: "Couldn't start the payment. Please try again." });
  }
});

billingRouter.get("/verify/:reference", async (req: AuthedRequest, res) => {
  const reference = String(req.params.reference);
  const pay = await db.payment.findFirst({ where: { reference, userId: req.userId! } });
  if (!pay) { res.status(404).json({ error: "Payment not found." }); return; }
  try {
    const r = await settlePayment(reference);
    const [user, now] = await Promise.all([db.user.findUniqueOrThrow({ where: { id: req.userId! } }), db.payment.findUnique({ where: { reference } })]);
    const raw = (now?.raw ?? pay.raw ?? {}) as { credits?: number; referral?: { friendBonus?: number } };
    const bonus = raw.referral?.friendBonus ?? 0;
    res.json({ status: r.status, creditsAdded: (raw.credits ?? 0) + bonus, inviteBonus: bonus, credits: user.credits });
  } catch (err) {
    console.error("[billing] verify:", err);
    res.status(502).json({ error: "Couldn't check the payment right now. Please try again in a minute." });
  }
});

billingRouter.get("/history", async (req: AuthedRequest, res) => {
  const rows = await db.payment.findMany({ where: { userId: req.userId!, purpose: "credits", status: "success" }, orderBy: { createdAt: "desc" }, take: 20 });
  res.json({ payments: rows.map((p) => ({ reference: p.reference, naira: p.amountKobo / 100, credits: (p.raw as { credits?: number } | null)?.credits ?? 0, at: p.createdAt })) });
});
