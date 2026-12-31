import { createHmac, timingSafeEqual } from "node:crypto";

// Signed links for auto-posting: the Facebook login return address and short-lived video links Meta downloads from.
export const PUBLIC_URL = () => (process.env.PUBLIC_URL || "https://vidora.royalmancloud.com").replace(/\/$/, "");
const PUBLIC_API = () => process.env.PUBLIC_API_BASE || `${PUBLIC_URL()}/api`;
export const callbackUrl = () => `${PUBLIC_API()}/social/facebook/callback`;
export const youtubeCallbackUrl = () => `${PUBLIC_API()}/social/youtube/callback`;
const SIGN_KEY = () => `vidora-social:${process.env.JWT_SECRET ?? ""}`;
export const hmac = (s: string) => createHmac("sha256", SIGN_KEY()).update(s).digest("base64url");
export const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

// A link Meta can download the video from without a login: it names one post, works for 6 hours, and is signed.
export function videoUrlFor(postId: string, hours = 6): string {
  const exp = Math.floor(Date.now() / 1000) + hours * 3600;
  return `${PUBLIC_API()}/social/video/${postId}/${exp}/${hmac(`${postId}.${exp}`)}.mp4`;
}
