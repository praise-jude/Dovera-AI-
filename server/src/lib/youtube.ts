import { getSecret, getSetting } from "./settings.js";

// YouTube uploads through the YouTube Data API v3. The owner makes an OAuth client in Google Cloud and pastes its
// client ID and secret in the control center (or sets GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET). Each customer connects
// their channel once; we keep only the refresh token, sealed.
// Note: until Google audits the API project, videos uploaded through it are kept private by YouTube.
export const YT_SCOPES = ["https://www.googleapis.com/auth/youtube.upload", "https://www.googleapis.com/auth/youtube.readonly"];
const TOKEN_URL = "https://oauth2.googleapis.com/token";

export async function googleApp(): Promise<{ clientId: string; secret: string } | null> {
  const clientId = process.env.GOOGLE_CLIENT_ID || (await getSetting("google_client_id"));
  const secret = process.env.GOOGLE_CLIENT_SECRET || (await getSecret("google_client_secret"));
  return clientId && secret ? { clientId, secret } : null;
}

export class YouTubeError extends Error {
  constructor(message: string, public code?: string, public transient = false) { super(message); }
}

async function json(res: Response): Promise<any> { return res.json().catch(() => ({})); }
async function safeFetch(url: string, init: RequestInit & { duplex?: "half" }, what: string): Promise<Response> {
  try { return await fetch(url, init as RequestInit); }
  catch { throw new YouTubeError(`Couldn't reach ${what}. It will be tried again.`, "network", true); }
}
function apiError(res: Response, j: any): YouTubeError {
  const e = j?.error;
  const reason = String(e?.errors?.[0]?.reason ?? (typeof e === "string" ? e : "") ?? "");
  const msg = String(e?.message ?? j?.error_description ?? `YouTube answered ${res.status}`);
  return new YouTubeError(msg, reason || String(res.status), res.status >= 500 || res.status === 429 || reason === "backendError" || reason === "rateLimitExceeded");
}

export function friendlyYouTubeError(err: unknown): string {
  if (!(err instanceof YouTubeError)) return "Something went wrong while uploading to YouTube. Please try again.";
  if (err.code === "invalid_grant" || err.code === "401" || err.code === "authError") return "YouTube signed VIDORA out of this channel (access was removed or the password changed). Connect YouTube again.";
  if (err.code === "quotaExceeded" || err.code === "uploadLimitExceeded") return "YouTube's daily upload limit for VIDORA was reached. It can be tried again tomorrow.";
  if (err.code === "youtubeSignupRequired") return "This Google account has no YouTube channel yet. Create one on youtube.com, then connect again.";
  if (err.code === "forbidden" || err.code === "insufficientPermissions" || err.code === "403") return "YouTube didn't give VIDORA permission to upload. Connect YouTube again and allow uploads.";
  if (err.code === "invalidTitle" || err.code === "invalidDescription") return "YouTube didn't accept the title or description. Shorten it and try again (no < or > signs).";
  if (err.code === "network" || err.code === "no-file" || err.code === "no-app" || err.code === "no-session") return err.message;
  return `YouTube said: ${err.message.slice(0, 200)}`;
}

export function loginUrl(clientId: string, redirectUri: string, state: string): string {
  const q = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: "code", scope: YT_SCOPES.join(" "), access_type: "offline", prompt: "consent", include_granted_scopes: "true", state });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

export async function tokensFromCode(app: { clientId: string; secret: string }, code: string, redirectUri: string): Promise<{ access: string; refresh: string | null }> {
  const res = await safeFetch(TOKEN_URL, { method: "POST", body: new URLSearchParams({ code, client_id: app.clientId, client_secret: app.secret, redirect_uri: redirectUri, grant_type: "authorization_code" }), signal: AbortSignal.timeout(30_000) }, "Google");
  const j = await json(res);
  if (!res.ok || !j.access_token) throw new YouTubeError(String(j.error_description ?? j.error ?? "Google didn't accept the sign-in"), String(j.error ?? res.status));
  return { access: String(j.access_token), refresh: j.refresh_token ? String(j.refresh_token) : null };
}

export async function accessFromRefresh(app: { clientId: string; secret: string }, refresh: string): Promise<string> {
  const res = await safeFetch(TOKEN_URL, { method: "POST", body: new URLSearchParams({ refresh_token: refresh, client_id: app.clientId, client_secret: app.secret, grant_type: "refresh_token" }), signal: AbortSignal.timeout(30_000) }, "Google");
  const j = await json(res);
  if (!res.ok || !j.access_token) throw new YouTubeError(String(j.error_description ?? j.error ?? "Google refused the saved sign-in"), String(j.error ?? res.status), res.status >= 500);
  return String(j.access_token);
}

export interface YouTubeChannel { id: string; title: string; picture?: string }
export async function myChannels(access: string): Promise<YouTubeChannel[]> {
  const res = await safeFetch("https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true&maxResults=50", { headers: { Authorization: `Bearer ${access}` }, signal: AbortSignal.timeout(30_000) }, "YouTube");
  const j = await json(res);
  if (!res.ok) throw apiError(res, j);
  return (j.items ?? []).map((c: any) => ({ id: String(c.id), title: String(c.snippet?.title ?? "YouTube channel"), picture: c.snippet?.thumbnails?.default?.url }));
}

// YouTube titles: at most 100 characters, no < or >. The caption's first line becomes the title, the rest the description.
export function splitCaption(caption: string, fallback = "My VIDORA video"): { title: string; description: string } {
  const clean = (s: string) => s.replace(/[<>]/g, "").trim();
  const lines = clean(caption).split(/\r?\n/);
  const first = lines.findIndex((l) => l.trim());
  let title = first >= 0 ? lines[first].trim() : fallback;
  if (title.length > 100) title = title.slice(0, 97).replace(/\s+\S*$/, "") + "…";
  const description = (first >= 0 ? lines.slice(first + 1) : lines).join("\n").trim().slice(0, 5000);
  return { title: title || fallback, description };
}

// A resumable upload: start a session, then send the whole file in one PUT.
export async function uploadVideo(access: string, file: { stream: ReadableStream<Uint8Array>; size: number; mime: string }, meta: { title: string; description: string; privacy?: "public" | "unlisted" | "private"; tags?: string[] }): Promise<{ id: string; permalink: string }> {
  const body = {
    snippet: { title: meta.title, description: meta.description, tags: meta.tags?.slice(0, 30), categoryId: "22" },
    status: { privacyStatus: meta.privacy ?? "public", selfDeclaredMadeForKids: false },
  };
  const start = await safeFetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
    method: "POST",
    headers: { Authorization: `Bearer ${access}`, "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Length": String(file.size), "X-Upload-Content-Type": file.mime },
    body: JSON.stringify(body), signal: AbortSignal.timeout(60_000),
  }, "YouTube");
  if (!start.ok) throw apiError(start, await json(start));
  const session = start.headers.get("location");
  if (!session) throw new YouTubeError("YouTube didn't start the upload. It will be tried again.", "no-session", true);
  const put = await safeFetch(session, {
    method: "PUT", headers: { "Content-Type": file.mime, "Content-Length": String(file.size) }, body: file.stream as unknown as RequestInit["body"], duplex: "half",
    signal: AbortSignal.timeout(30 * 60_000),
  }, "YouTube");
  const j = await json(put);
  if (!put.ok || !j.id) throw apiError(put, j);
  return { id: String(j.id), permalink: `https://youtu.be/${j.id}` };
}

// Checks a client ID and secret with Google before they are saved: a made-up code is refused as "invalid_grant"
// when the client is real, and as "invalid_client" when it isn't.
export async function checkGoogleApp(clientId: string, secret: string, redirectUri: string): Promise<boolean> {
  const res = await safeFetch(TOKEN_URL, { method: "POST", body: new URLSearchParams({ code: "vidora-check", client_id: clientId, client_secret: secret, redirect_uri: redirectUri, grant_type: "authorization_code" }), signal: AbortSignal.timeout(20_000) }, "Google");
  const j = await json(res);
  return j.error === "invalid_grant";
}
