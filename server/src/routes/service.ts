import crypto from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import { db } from "../db.js";
import { falInfo, overview } from "./admin.js";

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
