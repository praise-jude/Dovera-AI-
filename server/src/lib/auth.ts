import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { db } from "../db.js";

if (!process.env.JWT_SECRET) {
  throw new Error("JWT_SECRET environment variable is required");
}
const JWT_SECRET: string = process.env.JWT_SECRET;

export interface AuthedRequest extends Request {
  userId?: string;
}

export function signToken(userId: string): string {
  return jwt.sign({ sub: userId }, JWT_SECRET, { expiresIn: "30d" });
}

// A password change or reset signs out every session made before it. When each account last changed its password is
// remembered for a minute, so most requests don't need a database lookup.
const changed = new Map<string, { at: number; sec: number | null }>();
export function sessionsChanged(userId: string, when: Date) {
  changed.set(userId, { at: Date.now(), sec: Math.floor(when.getTime() / 1000) });
}
async function changedSec(userId: string): Promise<number | null | undefined> {
  const c = changed.get(userId);
  if (c && Date.now() - c.at < 60_000) return c.sec;
  const u = await db.user.findUnique({ where: { id: userId }, select: { passwordChangedAt: true } });
  if (!u) return undefined; // the account is gone
  const sec = u.passwordChangedAt ? Math.floor(u.passwordChangedAt.getTime() / 1000) : null;
  if (changed.size > 20_000) changed.clear();
  changed.set(userId, { at: Date.now(), sec });
  return sec;
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  // Media elements (<video>/<img> src) can't send an Authorization header,
  // so a GET-only query-param fallback lets asset URLs be used directly —
  // still just the same bearer JWT, still scoped to its owning user by every
  // route that looks up an asset via req.userId.
  const queryToken = req.method === "GET" && typeof req.query.token === "string" ? req.query.token : null;
  const token = (header?.startsWith("Bearer ") ? header.slice(7) : null) ?? queryToken;
  if (!token) {
    res.status(401).json({ error: "Sign in required." });
    return;
  }
  let payload: { sub: string; iat?: number };
  try {
    payload = jwt.verify(token, JWT_SECRET) as { sub: string; iat?: number };
  } catch {
    res.status(401).json({ error: "Your session has expired. Please sign in again." });
    return;
  }
  changedSec(payload.sub).then((sec) => {
    if (sec === undefined || (sec != null && (payload.iat ?? 0) < sec)) {
      res.status(401).json({ error: "Your session has expired. Please sign in again." });
      return;
    }
    req.userId = payload.sub;
    next();
  }, (err) => {
    // The database didn't answer: let the request go on (it needs the database anyway and will report its own error).
    console.error("[auth] session check:", err);
    req.userId = payload.sub;
    next();
  });
}
