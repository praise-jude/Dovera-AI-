import { Router } from "express";
import { z } from "zod";
import { requireAuth, type AuthedRequest } from "../lib/auth.js";
import { counter } from "../lib/emailCodes.js";
import { joinWithCode, referralStats } from "../lib/referrals.js";

// Invite a friend: this person's link and what it has earned, and adding who invited this account.
export const referralRouter = Router();
referralRouter.use(requireAuth);

referralRouter.get("/", async (req: AuthedRequest, res, next) => {
  try { res.json(await referralStats(req.userId!)); } catch (err) { next(err); }
});

const tries = counter(20, 60 * 60 * 1000); // guessing codes is slowed down
const MESSAGES: Record<string, string> = {
  unknown: "That invite code isn't right. Check it and try again.",
  self: "You can't use your own invite code.",
  already: "This account already has an invite code.",
  "too-late": "Invite codes can only be added to a new account, before its first purchase.",
};
referralRouter.post("/join", async (req: AuthedRequest, res, next) => {
  try {
    const b = z.object({ code: z.string().trim().min(1).max(20) }).safeParse(req.body ?? {});
    if (!b.success) { res.status(400).json({ error: "Enter an invite code." }); return; }
    const k = req.userId!;
    if (tries.full(k)) { res.status(429).json({ error: "Too many tries. Please wait an hour." }); return; }
    tries.add(k);
    const r = await joinWithCode(k, b.data.code);
    if (r !== "ok") { res.status(r === "unknown" ? 404 : 400).json({ error: MESSAGES[r], reason: r }); return; }
    res.json({ ok: true, ...(await referralStats(k)) });
  } catch (err) { next(err); }
});
