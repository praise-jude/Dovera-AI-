import "dotenv/config";
import express from "express";
import cors from "cors";
import { authRouter } from "./routes/auth.js";
import { projectsRouter } from "./routes/projects.js";
import { assetsRouter } from "./routes/assets.js";
import { jobsRouter } from "./routes/jobs.js";
import { providersRouter } from "./routes/providers.js";
import { directorRouter } from "./routes/director.js";
import { billingRouter, korapayWebhookRouter } from "./routes/billing.js";
import { musicRouter } from "./routes/music.js";
import { sharedMediaRouter } from "./lib/sharedMedia.js";
import { brandRouter } from "./routes/brand.js";
import { adminRouter } from "./routes/admin.js";
import { serviceRouter } from "./routes/service.js";
import { referralRouter } from "./routes/referral.js";
import { socialRouter } from "./routes/social.js";
import { accountRouter } from "./routes/account.js";
import { seriesRouter } from "./routes/series.js";
import { startAutopost } from "./worker/autopost.js";
import { startFalWatch } from "./lib/falBalance.js";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);
// The API lives under /api. When WEB_DIR is set (on the Royalman server) the same process also serves the built app,
// so vidora.royalmancloud.com is one service. Without WEB_DIR (local development) the API is also reachable at /.
const WEB_DIR = process.env.WEB_DIR ? resolve(process.env.WEB_DIR) : null;
const api = express.Router();

const allowedOrigin = process.env.CORS_ORIGIN;
api.use(cors({ origin: allowedOrigin ? allowedOrigin.split(",") : true }));

// Korapay payment notifications (signature checked, then the charge is confirmed with Korapay itself).
api.use("/billing/korapay-webhook", express.json({ limit: "256kb" }), korapayWebhookRouter);

api.use(express.json({ limit: "1mb" }));

api.get("/health", (_req, res) => res.json({ ok: true }));

api.use("/auth", authRouter);
api.use("/projects", projectsRouter);
api.use("/assets", assetsRouter);
api.use("/jobs", jobsRouter);
api.use("/providers", providersRouter);
api.use("/director", directorRouter);
api.use("/billing", billingRouter);
api.use("/music", musicRouter);
api.use("/media", sharedMediaRouter);
api.use("/brand", brandRouter);
api.use("/admin", adminRouter);
api.use("/service", serviceRouter);
api.use("/referral", referralRouter);
api.use("/social", socialRouter);
api.use("/account", accountRouter);
api.use("/series", seriesRouter);

api.use((req, res) => {
  res.status(404).json({ error: "Not found." });
});

app.use("/api", api);
if (WEB_DIR && existsSync(WEB_DIR)) {
  // Hashed build files can be cached for a year; index.html must always be fresh so a new version shows at once.
  app.use("/assets", express.static(resolve(WEB_DIR, "assets"), { immutable: true, maxAge: "365d", fallthrough: false }));
  app.use(express.static(WEB_DIR, { index: false, maxAge: "1h" }));
  app.get(/.*/, (_req, res) => { res.setHeader("Cache-Control", "no-cache"); res.sendFile(resolve(WEB_DIR, "index.html")); });
} else {
  app.use(api);
}

// Last-resort handler: never leak stack traces or raw error text to clients.
app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error("Unhandled error:", err);
  res.status(500).json({ error: "Something went wrong on our end. Please try again." });
});

const PORT = Number(process.env.PORT) || 8080;

const HOST = process.env.HOST || undefined; // 127.0.0.1 on the Royalman server: only the tunnel reaches it
app.listen(PORT, HOST as string, () => {
  console.log(`VIDORA API listening on port ${PORT}`);
  // Planned Facebook/Instagram posts. Only the live server posts (a computer running a copy against the same database
  // would otherwise try too); AUTOPOST_WORKER=1 or 0 overrides that.
  if (process.env.AUTOPOST_WORKER ? process.env.AUTOPOST_WORKER === "1" : !!WEB_DIR) { startAutopost(); console.log("Auto-posting is on"); }
  // Emails the owners (once a day) when the fal.ai balance is under the warning level. Live server only.
  if (WEB_DIR) startFalWatch();
});
