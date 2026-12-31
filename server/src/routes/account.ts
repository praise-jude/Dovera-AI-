import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { db } from "../db.js";
import { requireAuth, type AuthedRequest } from "../lib/auth.js";
import { isOwner } from "./auth.js";
import { deleteUserFiles } from "../lib/storage.js";
import { mailConfigured, sendMail } from "../lib/mail.js";

// Account deletion and reporting videos, both from inside the app (Google Play requires them).
export const accountRouter = Router();
accountRouter.use(requireAuth);

const isDevice = (email: string) => email.endsWith("@vidora.local");
const BUSY = ["QUEUED", "ANALYZING", "GENERATING", "PROCESSING", "ADDING_AUDIO", "RENDERING", "EXPORTING"] as const;

// Deletes the account with its projects, videos, uploads, social connections and files. Saved accounts confirm with
// their password; guest (device) accounts have none, so typing DELETE is enough.
accountRouter.post("/delete", async (req: AuthedRequest, res, next) => {
  try {
    const b = z.object({ confirm: z.string(), password: z.string().max(200).optional() }).safeParse(req.body ?? {});
    if (!b.success || b.data.confirm.trim().toUpperCase() !== "DELETE") { res.status(400).json({ error: "Type DELETE to confirm." }); return; }
    const user = await db.user.findUnique({ where: { id: req.userId! } });
    if (!user) { res.status(404).json({ error: "Account not found." }); return; }
    if (isOwner(user.email)) { res.status(403).json({ error: "Owner accounts can't be deleted from the app." }); return; }
    if (!isDevice(user.email) && !(b.data.password && await bcrypt.compare(b.data.password, user.passwordHash))) {
      res.status(400).json({ error: "That password is wrong." }); return;
    }
    const busy = await db.job.count({ where: { project: { userId: user.id }, status: { in: [...BUSY] } } });
    if (busy) { res.status(409).json({ error: "A video is still being made. Wait until it finishes, then delete your account." }); return; }
    await deleteUserFiles(user.id);
    await db.emailCode.deleteMany({ where: { userId: user.id } }).catch(() => {});
    await db.user.delete({ where: { id: user.id } }); // projects, jobs, assets, payments and social accounts go with it
    console.log(`[account] ${user.id} deleted their account`);
    if (!isDevice(user.email) && mailConfigured()) {
      await sendMail(user.email, "Your VIDORA account was deleted",
        "Your VIDORA AI account has been deleted, with its videos, uploads and connected social accounts.\n\nIf you didn't do this, contact us at info@royalmancloud.com.\n\nVIDORA by Royalman Cloud").catch(() => {});
    }
    res.json({ ok: true });
  } catch (err) { next(err); }
});

// Reporting a video: the team gets an email at once. At most 10 reports a day from one account.
const REASONS = { offensive: "Offensive or hateful", sexual: "Sexual or not family-friendly", violent: "Violent or scary", wrong: "Not what I asked for", other: "Something else" } as const;
const reportsToday = new Map<string, { day: string; n: number }>();
accountRouter.post("/report", async (req: AuthedRequest, res, next) => {
  try {
    const b = z.object({ jobId: z.string().min(1).max(60), reason: z.enum(Object.keys(REASONS) as [keyof typeof REASONS]), note: z.string().max(1000).default("") }).safeParse(req.body ?? {});
    if (!b.success) { res.status(400).json({ error: "Choose a reason." }); return; }
    const day = new Date().toISOString().slice(0, 10);
    const r = reportsToday.get(req.userId!);
    const n = r?.day === day ? r.n : 0;
    if (n >= 10) { res.status(429).json({ error: "You've sent a lot of reports today. Please email info@royalmancloud.com." }); return; }
    reportsToday.set(req.userId!, { day, n: n + 1 });
    const job = await db.job.findFirst({ where: { id: b.data.jobId, project: { userId: req.userId! } }, select: { id: true, type: true, createdAt: true, params: true, project: { select: { id: true, name: true } } } });
    if (!job) { res.status(404).json({ error: "Video not found." }); return; }
    const user = await db.user.findUnique({ where: { id: req.userId! }, select: { email: true } });
    const prompt = JSON.stringify(job.params ?? {}).slice(0, 1500);
    const to = (process.env.REPORT_EMAIL || "info@royalmancloud.com").split(",").map((e) => e.trim()).filter(Boolean);
    const text = `A VIDORA video was reported.\n\nReason: ${REASONS[b.data.reason]}\nNote: ${b.data.note.trim() || "(none)"}\n\nVideo: ${job.project.name} (job ${job.id}, ${job.type}, made ${job.createdAt.toISOString()})\nAccount: ${user?.email ?? req.userId}\n\nWhat was asked for (first part):\n${prompt}\n\nOpen the control center to look at the account.`;
    console.log(`[report] ${req.userId} reported job ${job.id}: ${b.data.reason}`);
    if (mailConfigured()) for (const t of to) await sendMail(t, `VIDORA report: ${REASONS[b.data.reason]}`, text).catch(() => {});
    res.json({ ok: true });
  } catch (err) { next(err); }
});
