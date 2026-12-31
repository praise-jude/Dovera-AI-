import { db } from "../db.js";
import { MetaError, friendlyMetaError, postInstagramReel, postPageVideo } from "../lib/meta.js";
import { unseal } from "../lib/settings.js";
import { videoUrlFor } from "../lib/socialLinks.js";
import { mailConfigured, sendMail } from "../lib/mail.js";
import { readFile } from "../lib/storage.js";
import { YouTubeError, accessFromRefresh, friendlyYouTubeError, googleApp, splitCaption, uploadVideo } from "../lib/youtube.js";

const PLATFORM_NAME: Record<string, string> = { facebook: "Facebook", instagram: "Instagram", youtube: "YouTube" };

// YouTube takes the file itself (it can't download from a link like Meta does).
async function postYouTube(post: { assetId: string; userId: string; caption: string; account: { tokenSealed: string } }): Promise<{ id: string; permalink: string }> {
  const app = await googleApp();
  if (!app) throw new YouTubeError("YouTube posting isn't set up any more.", "no-app");
  const asset = await db.asset.findFirst({ where: { id: post.assetId, userId: post.userId } });
  const file = asset && await readFile(asset.storagePath);
  if (!file || !file.contentLength) throw new YouTubeError("The video file wasn't found. Make the video again, then post it.", "no-file");
  const access = await accessFromRefresh(app, unseal(post.account.tokenSealed));
  const { title, description } = splitCaption(post.caption);
  const tags = [...new Set((post.caption.match(/#[\p{L}\p{N}_]+/gu) ?? []).map((t) => t.slice(1)))];
  return uploadVideo(access, { stream: file.stream, size: Number(file.contentLength), mime: asset!.mimeType || "video/mp4" }, { title, description, tags });
}

// Posts planned adverts (Facebook, Instagram, YouTube) when their time comes. Runs inside the server: every 30 seconds it takes the posts that are
// due, one at a time. A post that fails for a passing reason (Facebook busy, a network problem) is tried again up to
// 3 times, 5 then 10 minutes later; any other failure is shown to the customer, who can try again.
export const AUTOPOST = { everyMs: 30_000, retryMs: 5 * 60_000, maxAttempts: 3, igWait: { waitMs: 8 * 60_000, everyMs: 10_000 } };
let running = false;
let timer: NodeJS.Timeout | null = null;

export async function runDuePosts(limit = 10): Promise<number> {
  if (running) return 0;
  running = true;
  let done = 0;
  try {
    // A post left "posting" by a restart in the middle of it goes back in the queue.
    await db.socialPost.updateMany({ where: { status: "posting", updatedAt: { lt: new Date(Date.now() - 20 * 60_000) } }, data: { status: "scheduled" } });
    for (let i = 0; i < limit; i++) {
      const next = await db.socialPost.findFirst({ where: { status: "scheduled", scheduledAt: { lte: new Date() } }, orderBy: { scheduledAt: "asc" }, select: { id: true } });
      if (!next) break;
      const claimed = await db.socialPost.updateMany({ where: { id: next.id, status: "scheduled" }, data: { status: "posting", attempts: { increment: 1 } } });
      if (claimed.count !== 1) continue;
      await postOne(next.id);
      done++;
    }
  } catch (err) {
    console.error("[autopost] run:", err);
  } finally {
    running = false;
  }
  return done;
}

async function postOne(id: string): Promise<void> {
  const post = await db.socialPost.findUniqueOrThrow({ where: { id }, include: { account: true } });
  try {
    const platform = post.account.platform;
    const r = platform === "youtube" ? await postYouTube(post)
      : platform === "instagram"
        ? await postInstagramReel(post.account.accountId, unseal(post.account.tokenSealed), videoUrlFor(post.id), post.caption, AUTOPOST.igWait)
        : await postPageVideo(post.account.accountId, unseal(post.account.tokenSealed), videoUrlFor(post.id), post.caption);
    await db.socialPost.update({ where: { id }, data: { status: "posted", externalId: r.id, permalink: r.permalink || null, postedAt: new Date(), error: null } });
    console.log(`[autopost] posted ${id} to ${post.account.platform}`);
  } catch (err) {
    const again = (err instanceof MetaError || err instanceof YouTubeError) && err.transient && post.attempts < AUTOPOST.maxAttempts;
    const why = post.account.platform === "youtube" ? friendlyYouTubeError(err) : friendlyMetaError(err);
    console.error(`[autopost] ${id} (${post.account.platform}) failed${again ? ", will retry" : ""}:`, err instanceof Error ? err.message : err);
    await db.socialPost.update({ where: { id }, data: again
      ? { status: "scheduled", scheduledAt: new Date(Date.now() + AUTOPOST.retryMs * post.attempts), error: why }
      : { status: "failed", error: why } });
    if (!again) await tellFailed(post.userId, PLATFORM_NAME[post.account.platform] ?? post.account.platform, post.account.name, why);
  }
}

async function tellFailed(userId: string, where: string, name: string, why: string) {
  if (!mailConfigured()) return;
  const u = await db.user.findUnique({ where: { id: userId }, select: { email: true } });
  if (!u || u.email.endsWith("@vidora.local")) return;
  const site = (process.env.PUBLIC_URL || "https://vidora.royalmancloud.com").replace(/\/$/, "");
  await sendMail(u.email, `Your advert wasn't posted to ${where}`,
    `VIDORA couldn't post your advert to ${name} on ${where}.\n\n${why}\n\nOpen VIDORA → Auto-post to try again:\n${site}/?screen=autopost\n\nNeed help? info@royalmancloud.com\nVIDORA by Royalman Cloud · ${site}`).catch(() => {});
}

// Called when a post is made for "now", so it doesn't wait for the next 30-second round.
export function kickAutopost() { setTimeout(() => { void runDuePosts(); }, 200); }

export function startAutopost() {
  if (timer) return;
  timer = setInterval(() => { void runDuePosts(); }, AUTOPOST.everyMs);
  timer.unref?.();
}
