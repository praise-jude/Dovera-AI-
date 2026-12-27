import { createHmac, timingSafeEqual } from "node:crypto";
import { getSecret, getSetting } from "./settings.js";

// Facebook Pages and Instagram (business/creator accounts linked to a Page) through Meta's Graph API.
// The Meta app's ID and secret are pasted by the owner in the control center (or set as META_APP_ID / META_APP_SECRET).
const VERSION = () => process.env.META_GRAPH_VERSION || "v21.0";
const GRAPH = () => `https://graph.facebook.com/${VERSION()}`;
export const META_SCOPES = ["pages_show_list", "pages_read_engagement", "pages_manage_posts", "business_management", "instagram_basic", "instagram_content_publish"];

export async function metaApp(): Promise<{ appId: string; secret: string } | null> {
  const appId = process.env.META_APP_ID || (await getSetting("meta_app_id"));
  const secret = process.env.META_APP_SECRET || (await getSecret("meta_app_secret"));
  return appId && secret ? { appId, secret } : null;
}

export class MetaError extends Error {
  constructor(message: string, public code?: number, public subcode?: number, public transient = false) { super(message); }
}

async function call(method: "GET" | "POST", path: string, params: Record<string, string>, timeoutMs = 30_000): Promise<any> {
  const url = path.startsWith("http") ? path : `${GRAPH()}${path}`;
  const body = new URLSearchParams(params);
  let res: Response;
  try {
    res = method === "GET"
      ? await fetch(`${url}?${body}`, { signal: AbortSignal.timeout(timeoutMs) })
      : await fetch(url, { method: "POST", body, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    throw new MetaError("Couldn't reach Facebook. It will be tried again.", undefined, undefined, true);
  }
  const j: any = await res.json().catch(() => ({}));
  if (!res.ok || j.error) {
    const e = j.error ?? {};
    throw new MetaError(String(e.error_user_msg || e.message || `Facebook answered ${res.status}`), Number(e.code) || undefined, Number(e.error_subcode) || undefined,
      res.status >= 500 || e.is_transient === true || [1, 2, 4, 17, 32, 341].includes(Number(e.code)));
  }
  return j;
}

// Plain words for the errors customers will actually see.
export function friendlyMetaError(err: unknown): string {
  if (!(err instanceof MetaError)) return "Something went wrong while posting. Please try again.";
  if (err.code === 190 || err.code === 102) return "Facebook signed VIDORA out of this account (the password was changed or the app was removed). Connect Facebook again.";
  if (err.code === 10 || err.code === 200 || (err.code ?? 0) >= 200 && (err.code ?? 0) < 300) return "Facebook didn't give VIDORA permission to post here. Connect Facebook again and allow posting to this Page.";
  if (err.code === 9004 || err.code === 2207026 || /video_url|media type|aspect ratio|format/i.test(err.message)) return "Instagram couldn't use this video. Try the 9:16 version of your advert.";
  if (err.code === 368) return "Facebook blocked this post for now (too many posts or a policy check). Try again later.";
  if (err.code === 4 || err.code === 17 || err.code === 32 || err.code === 613) return "Facebook says too many posts were sent just now. It will be tried again.";
  return `Facebook said: ${err.message.slice(0, 200)}`;
}

export function loginUrl(appId: string, redirectUri: string, state: string): string {
  const q = new URLSearchParams({ client_id: appId, redirect_uri: redirectUri, state, response_type: "code", scope: META_SCOPES.join(",") });
  return `https://www.facebook.com/${VERSION()}/dialog/oauth?${q}`;
}

// The code from the login page → a long-lived user token (about 60 days). Page tokens made from it don't expire.
export async function userTokenFromCode(app: { appId: string; secret: string }, code: string, redirectUri: string): Promise<string> {
  const short = await call("GET", "/oauth/access_token", { client_id: app.appId, client_secret: app.secret, redirect_uri: redirectUri, code });
  const long = await call("GET", "/oauth/access_token", { grant_type: "fb_exchange_token", client_id: app.appId, client_secret: app.secret, fb_exchange_token: short.access_token });
  return String(long.access_token || short.access_token);
}

export interface MetaPage { id: string; name: string; token: string; picture?: string; instagram?: { id: string; username: string; picture?: string } }
export async function metaUser(userToken: string): Promise<{ id: string; name: string }> {
  const j = await call("GET", "/me", { fields: "id,name", access_token: userToken });
  return { id: String(j.id), name: String(j.name ?? "") };
}
export async function listPages(userToken: string): Promise<MetaPage[]> {
  const out: MetaPage[] = [];
  let next: string | null = `${GRAPH()}/me/accounts`;
  let params: Record<string, string> = { fields: "id,name,access_token,picture{url},instagram_business_account{id,username,profile_picture_url}", limit: "50", access_token: userToken };
  for (let page = 0; next && page < 5; page++) {
    const j: any = await call("GET", next, params);
    for (const p of j.data ?? []) {
      if (!p.access_token) continue;
      const ig = p.instagram_business_account;
      out.push({ id: String(p.id), name: String(p.name ?? "Facebook Page"), token: String(p.access_token), picture: p.picture?.data?.url,
        instagram: ig?.id ? { id: String(ig.id), username: String(ig.username ?? "instagram"), picture: ig.profile_picture_url } : undefined });
    }
    next = j.paging?.next ?? null; params = {};
  }
  return out;
}

// A video on a Facebook Page. Meta downloads it from fileUrl.
export async function postPageVideo(pageId: string, pageToken: string, fileUrl: string, description: string): Promise<{ id: string; permalink: string }> {
  const j = await call("POST", `/${encodeURIComponent(pageId)}/videos`, { file_url: fileUrl, description, access_token: pageToken }, 120_000);
  const id = String(j.id);
  return { id, permalink: `https://www.facebook.com/${pageId}/videos/${id}` };
}

// An Instagram Reel: make a container, wait while Instagram processes the video, then publish it.
export async function postInstagramReel(igId: string, pageToken: string, videoUrl: string, caption: string, opts: { waitMs?: number; everyMs?: number } = {}): Promise<{ id: string; permalink: string }> {
  const c = await call("POST", `/${encodeURIComponent(igId)}/media`, { media_type: "REELS", video_url: videoUrl, caption, share_to_feed: "true", access_token: pageToken }, 60_000);
  const container = String(c.id);
  const until = Date.now() + (opts.waitMs ?? 8 * 60_000);
  for (;;) {
    const s = await call("GET", `/${encodeURIComponent(container)}`, { fields: "status_code,status", access_token: pageToken });
    if (s.status_code === "FINISHED") break;
    if (s.status_code === "ERROR" || s.status_code === "EXPIRED") throw new MetaError(`Instagram couldn't process the video (${s.status || s.status_code})`, 2207026);
    if (Date.now() > until) throw new MetaError("Instagram is taking too long to process the video. It will be tried again.", undefined, undefined, true);
    await new Promise((r) => setTimeout(r, opts.everyMs ?? 10_000));
  }
  const p = await call("POST", `/${encodeURIComponent(igId)}/media_publish`, { creation_id: container, access_token: pageToken }, 60_000);
  const id = String(p.id);
  let permalink = "";
  try { permalink = String((await call("GET", `/${encodeURIComponent(id)}`, { fields: "permalink", access_token: pageToken })).permalink ?? ""); } catch { /* the post is up; the link is a nice-to-have */ }
  return { id, permalink };
}

// Meta's signed_request (sent when someone removes the app or asks for their data to be deleted).
export function parseSignedRequest(signed: string, secret: string): { user_id?: string } | null {
  const [sig, payload] = String(signed || "").split(".");
  if (!sig || !payload) return null;
  const expected = createHmac("sha256", secret).update(payload).digest();
  const given = Buffer.from(sig.replace(/-/g, "+").replace(/_/g, "/"), "base64");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try { return JSON.parse(Buffer.from(payload, "base64url").toString("utf8")); } catch { return null; }
}

// Checks an app ID and secret with Meta before they are saved. Returns the app's name.
export async function checkMetaApp(appId: string, secret: string): Promise<string> {
  const j = await call("GET", `/${encodeURIComponent(appId)}`, { fields: "name", access_token: `${appId}|${secret}` });
  return String(j.name ?? "your app");
}
