import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { db } from "../db.js";
import { signToken, requireAuth, sessionsChanged, type AuthedRequest } from "../lib/auth.js";
import { checkCode, counter, issueCode } from "../lib/emailCodes.js";
import { joinWithCode } from "../lib/referrals.js";
import { readTicket, userForEmail } from "../lib/royalman.js";

export const authRouter = Router();

// The owner ("grandfather") accounts, from OWNER_EMAILS (comma separated): never run out of credits. Whenever one of
// them signs in or opens Vidora with fewer than 100,000 credits, the balance goes back up to 1,000,000.
const OWNERS = new Set((process.env.OWNER_EMAILS ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean));
export const isOwner = (email: string) => OWNERS.has(email.trim().toLowerCase());
async function topUpOwner<T extends { id: string; email: string; credits: number }>(user: T): Promise<T> {
  if (!isOwner(user.email) || user.credits >= 100_000) return user;
  return (await db.user.update({ where: { id: user.id }, data: { credits: 1_000_000 } })) as unknown as T;
}

const credentialsSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8, "Password must be at least 8 characters."),
  name: z.string().min(1).max(80).optional(),
  ref: z.string().max(20).optional(), // invite code from a friend's link
});

authRouter.post("/register", async (req, res) => {
  const parsed = credentialsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid input." });
    return;
  }
  const { email, password, name } = parsed.data;
  // Only this device's automatic account is made here. A real email is saved to an account later, with a code sent
  // to that email (Account screen), so nobody can take an email that isn't theirs.
  if (!isDeviceAccount(email)) {
    res.status(400).json({ error: "Save your email on the Account screen; VIDORA sends a code to prove it's yours." });
    return;
  }

  const existing = await db.user.findUnique({ where: { email } });
  if (existing) {
    res.status(409).json({ error: "An account with this email already exists." });
    return;
  }

  const passwordHash = await bcrypt.hash(password, 12);
  let user = await db.user.create({
    // New accounts start with SIGNUP_CREDITS (default 0): free credits on every new device would let anyone drain the
    // fal.ai balance by opening Vidora again and again. Credits are bought with Korapay.
    data: { email, passwordHash, name, credits: Math.max(0, Number(process.env.SIGNUP_CREDITS ?? 0) || 0) },
  });
  user = await topUpOwner(user);
  if (parsed.data.ref) await joinWithCode(user.id, parsed.data.ref).catch((err) => console.error("[referral] join:", err));

  res.status(201).json({
    token: signToken(user.id),
    user: { id: user.id, email: user.email, name: user.name, plan: user.plan, credits: user.credits },
  });
});

authRouter.post("/login", async (req, res) => {
  const parsed = credentialsSchema.pick({ email: true, password: true }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Enter a valid email and password." });
    return;
  }
  const { email, password } = parsed.data;
  // Password guessing is slowed down: 8 wrong tries for one email, or 30 from one connection, in 15 minutes.
  const ek = email.toLowerCase(), ik = req.ip ?? "?";
  if (loginFails.full(ek) || ipFails.full(ik)) {
    res.status(429).json({ error: "Too many wrong tries. Wait 15 minutes, or use Forgot password to get a code by email." });
    return;
  }

  let user = await db.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } } });
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    loginFails.add(ek); ipFails.add(ik);
    res.status(401).json({ error: "Incorrect email or password." });
    return;
  }
  loginFails.clear(ek);
  user = await topUpOwner(user);

  res.json({
    token: signToken(user.id),
    user: { id: user.id, email: user.email, name: user.name, plan: user.plan, credits: user.credits },
  });
});

// "Open Vidora" on royalmancloud.com: a one-time ticket signed by Royalman Cloud signs the customer in to the Vidora
// account with their Royalman email (made if it doesn't exist yet). Royalman only gives tickets for confirmed emails.
const ticketFails = counter(20, 15 * 60 * 1000);
authRouter.post("/royalman", async (req, res) => {
  const ik = req.ip ?? "?";
  if (ticketFails.full(ik)) { res.status(429).json({ error: "Too many tries. Please wait 15 minutes." }); return; }
  const who = readTicket(String(req.body?.ticket ?? ""));
  if (!who) {
    ticketFails.add(ik);
    res.status(400).json({ error: "That sign-in link has expired. Open Vidora again from your Royalman Cloud account." });
    return;
  }
  const user = await topUpOwner(await userForEmail(who.email, who.name));
  res.json({ token: signToken(user.id), user: publicUser(user) });
});

function isDeviceAccount(email: string): boolean {
  return email.endsWith("@vidora.local");
}
const loginFails = counter(8, 15 * 60 * 1000);
const ipFails = counter(30, 15 * 60 * 1000);
const codeAsks = counter(10, 60 * 60 * 1000);
const resetFails = counter(20, 15 * 60 * 1000);
const publicUser = (u: { id: string; email: string; name: string | null; plan: string; credits: number }) => ({ id: u.id, email: u.email, name: u.name, plan: u.plan, credits: u.credits });

// Sends a six-digit code by email. "reset" (forgot password) answers the same whether or not the email has an
// account, so nobody can use it to find out who has one. "claim" (saving an email to this account) needs to be signed in.
const codeSchema = z.object({ email: z.string().trim().email("Enter a valid email."), purpose: z.enum(["reset", "claim"]) });
authRouter.post("/code", async (req: AuthedRequest, res, next) => {
  const parsed = codeSchema.safeParse(req.body ?? {});
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Enter a valid email." }); return; }
  const { email, purpose } = parsed.data;
  if (isDeviceAccount(email)) { res.status(400).json({ error: "Enter your real email." }); return; }
  const ik = req.ip ?? "?";
  if (codeAsks.full(ik)) { res.status(429).json({ error: "Too many codes asked for. Please wait an hour." }); return; }
  codeAsks.add(ik);
  if (purpose === "reset") {
    const user = await db.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } } });
    const r = user ? await issueCode(user.email, "reset", user.id) : "sent";
    if (r === "off") { res.status(503).json({ error: "Email codes aren't switched on yet. Please contact info@royalmancloud.com." }); return; }
    if (r === "failed") { res.status(502).json({ error: "Couldn't send the email right now. Please try again in a minute." }); return; }
    res.json({ ok: true, message: "If this email has a VIDORA account, a code is on its way. Check your inbox (and spam). It works for 15 minutes." });
    return;
  }
  requireAuth(req, res, async () => {
    try {
      const taken = await db.user.findFirst({ where: { email: { equals: email, mode: "insensitive" }, NOT: { id: req.userId! } } });
      if (taken) { res.status(409).json({ error: "An account with this email already exists. Log in to it, or use Forgot password." }); return; }
      const r = await issueCode(email, "claim", req.userId!);
      if (r === "off") { res.status(503).json({ error: "Email codes aren't switched on yet. Please contact info@royalmancloud.com." }); return; }
      if (r === "limited") { res.status(429).json({ error: "Codes were already sent to this email. Please wait 15 minutes, or use the last code." }); return; }
      if (r === "failed") { res.status(502).json({ error: "Couldn't send the email right now. Please check the address and try again." }); return; }
      res.json({ ok: true, message: `A code is on its way to ${email}. Check your inbox (and spam). It works for 15 minutes.` });
    } catch (err) { next(err); }
  });
});

// Forgot password: the emailed code sets a new password and signs out every other device.
const resetSchema = z.object({ email: z.string().trim().email(), code: z.string().trim(), password: z.string().min(8, "Password must be at least 8 characters.") });
authRouter.post("/reset", async (req, res) => {
  const parsed = resetSchema.safeParse(req.body ?? {});
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Enter the code and a new password." }); return; }
  const { email, code, password } = parsed.data;
  const ik = req.ip ?? "?";
  if (resetFails.full(ik)) { res.status(429).json({ error: "Too many wrong codes. Please wait 15 minutes." }); return; }
  const user = await db.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } } });
  if (!user || !(await checkCode(user.email, "reset", user.id, code))) {
    resetFails.add(ik);
    res.status(400).json({ error: "That code is wrong or has expired. Ask for a new one." });
    return;
  }
  const now = new Date();
  const updated = await topUpOwner(await db.user.update({ where: { id: user.id }, data: { passwordHash: await bcrypt.hash(password, 12), passwordChangedAt: now, emailVerified: true } }));
  sessionsChanged(user.id, now);
  loginFails.clear(user.email.toLowerCase());
  res.json({ token: signToken(user.id), user: publicUser(updated) });
});

authRouter.get("/me", requireAuth, async (req: AuthedRequest, res) => {
  let user = await db.user.findUnique({ where: { id: req.userId! } });
  if (!user) {
    res.status(404).json({ error: "Account not found." });
    return;
  }
  user = await topUpOwner(user);
  res.json({
    isOwner: isOwner(user.email),
    id: user.id,
    email: user.email,
    name: user.name,
    plan: user.plan,
    credits: user.credits,
    emailVerified: user.emailVerified,
    isDeviceAccount: isDeviceAccount(user.email),
  });
});

// Lets a user turn this device's auto-created account into one they can log
// into elsewhere (or just change their email/password on a real account).
// Deliberately does not require the account to currently be a device
// account — this is ordinary "update my credentials" behavior either way.
authRouter.patch("/credentials", requireAuth, async (req: AuthedRequest, res) => {
  const parsed = credentialsSchema.pick({ email: true, password: true })
    .extend({ code: z.string().trim().optional(), currentPassword: z.string().optional() }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid input." });
    return;
  }
  const { password, code, currentPassword } = parsed.data;
  const email = parsed.data.email.trim();
  const me = await db.user.findUnique({ where: { id: req.userId! } });
  if (!me) { res.status(404).json({ error: "Account not found." }); return; }
  if (isDeviceAccount(email)) { res.status(400).json({ error: "Enter your real email." }); return; }

  // A new email needs the code that was sent to it. A real account changing only its password needs the old one.
  const changingEmail = email.toLowerCase() !== me.email.toLowerCase();
  if (changingEmail) {
    if (!code) { res.status(400).json({ error: "Enter the code we emailed you.", needCode: true }); return; }
    if (!(await checkCode(email, "claim", me.id, code))) { res.status(400).json({ error: "That code is wrong or has expired. Ask for a new one." }); return; }
  } else if (!isDeviceAccount(me.email) && !(currentPassword && (await bcrypt.compare(currentPassword, me.passwordHash)))) {
    res.status(400).json({ error: "Enter your current password." });
    return;
  }

  const existing = await db.user.findFirst({ where: { email: { equals: email, mode: "insensitive" }, NOT: { id: me.id } } });
  if (existing) {
    res.status(409).json({ error: "An account with this email already exists." });
    return;
  }

  const now = new Date();
  const user = await topUpOwner(await db.user.update({
    where: { id: me.id },
    data: { email: changingEmail ? email.toLowerCase() : me.email, passwordHash: await bcrypt.hash(password, 12), passwordChangedAt: now, emailVerified: changingEmail ? true : me.emailVerified },
  }));
  // Other devices signed in to this account are signed out; this one gets a fresh session.
  sessionsChanged(me.id, now);

  res.json({
    ...publicUser(user),
    token: signToken(user.id),
    emailVerified: user.emailVerified,
    isDeviceAccount: isDeviceAccount(user.email),
  });
});
