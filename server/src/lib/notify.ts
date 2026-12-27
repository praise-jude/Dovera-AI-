import { db } from "../db.js";
import { mailConfigured, sendMail } from "./mail.js";

// "Your video is ready" (or "couldn't be finished") by email, so a customer can close VIDORA while a long advert is
// made. Only for accounts with a saved email (not this device's automatic account). Never throws.
const PUBLIC_URL = () => (process.env.PUBLIC_URL || "https://vidora.royalmancloud.com").replace(/\/$/, "");

export const QUICK = { ms: 60_000 }; // (tests shorten it)
export async function notifyJobDone(jobId: string): Promise<void> {
  try {
    if (!mailConfigured()) return;
    const job = await db.job.findUnique({ where: { id: jobId }, include: { project: { include: { user: true } } } });
    if (!job || (job.status !== "COMPLETED" && job.status !== "FAILED")) return;
    // A video done within a minute was most likely watched as it finished: no email needed.
    if (Date.now() - job.createdAt.getTime() < QUICK.ms) return;
    const user = job.project.user;
    if (!user || user.email.endsWith("@vidora.local")) return;
    const p = (job.params ?? {}) as { title?: string; refilm?: { scene: number } };
    const title = (p.title || job.project.name || "your video").replace(/\s+/g, " ").slice(0, 80);
    const what = p.refilm ? `scene ${p.refilm.scene + 1} of "${title}"` : `"${title}"`;
    const link = `${PUBLIC_URL()}/?project=${encodeURIComponent(job.projectId)}`;
    const footer = `\n\nNeed help? info@royalmancloud.com\nVIDORA by Royalman Cloud · ${PUBLIC_URL()}`;
    let subject: string, text: string;
    if (job.status === "COMPLETED") {
      const note = job.statusMessage && job.statusMessage !== "Done" ? `\n${job.statusMessage.replace(/^Done — /, "Note: ")}.` : "";
      subject = p.refilm ? `Re-filmed: ${title}` : `Your video is ready: ${title}`;
      text = `Good news: ${what} is ready.\n\nWatch and download it here:\n${link}\n\n` +
        `Open it in VIDORA on the phone or computer where you made it, or log in with this email.` +
        `${note}\nCredits used: ${job.creditsCharged}.` + footer;
    } else {
      subject = `We couldn't finish: ${title}`;
      const why = job.error || "Something went wrong while making it.";
      text = `Sorry, ${what} couldn't be finished.\n\n${why}\n\n` +
        `${/given back/i.test(why) ? "" : "Every credit for it was given back. "}You can try again in VIDORA:\n${PUBLIC_URL()}` + footer;
    }
    const r = await sendMail(user.email, subject, text);
    if (!r.ok) console.error(`[notify ${jobId}]`, r.error);
  } catch (err) {
    console.error(`[notify ${jobId}]`, err);
  }
}
