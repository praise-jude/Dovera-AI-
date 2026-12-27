import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { db } from "../db.js";
import { signToken, requireAuth, type AuthedRequest } from "../lib/auth.js";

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
});

authRouter.post("/register", async (req, res) => {
  const parsed = credentialsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid input." });
    return;
  }
  const { email, password, name } = parsed.data;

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

  let user = await db.user.findUnique({ where: { email } });
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    res.status(401).json({ error: "Incorrect email or password." });
    return;
  }
  user = await topUpOwner(user);

  res.json({
    token: signToken(user.id),
    user: { id: user.id, email: user.email, name: user.name, plan: user.plan, credits: user.credits },
  });
});

function isDeviceAccount(email: string): boolean {
  return email.endsWith("@vidora.local");
}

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
    isDeviceAccount: isDeviceAccount(user.email),
  });
});

// Lets a user turn this device's auto-created account into one they can log
// into elsewhere (or just change their email/password on a real account).
// Deliberately does not require the account to currently be a device
// account — this is ordinary "update my credentials" behavior either way.
authRouter.patch("/credentials", requireAuth, async (req: AuthedRequest, res) => {
  const parsed = credentialsSchema.pick({ email: true, password: true }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid input." });
    return;
  }
  const { email, password } = parsed.data;

  const existing = await db.user.findUnique({ where: { email } });
  if (existing && existing.id !== req.userId) {
    res.status(409).json({ error: "An account with this email already exists." });
    return;
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const user = await topUpOwner(await db.user.update({
    where: { id: req.userId! },
    data: { email, passwordHash },
  }));

  res.json({
    id: user.id,
    email: user.email,
    name: user.name,
    plan: user.plan,
    credits: user.credits,
    isDeviceAccount: isDeviceAccount(user.email),
  });
});
