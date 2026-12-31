// Which VIDORA server to talk to: VITE_API_BASE when set at build time; the local server when running "npm run dev";
// otherwise the live one (the Android app runs at https://localhost with no port, so it gets the live server too).
const API_BASE: string =
  import.meta.env.VITE_API_BASE ||
  (typeof location !== "undefined" && location.hostname === "localhost" && location.port === "5173" ? "http://localhost:8080/api" : "https://vidora.royalmancloud.com/api");

const TOKEN_KEY = "vidora_token";

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

function setToken(token: string) {
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch {
    // localStorage unavailable (private browsing, etc.) — session-only auth
  }
}

async function request<T>(path: string, opts: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers = new Headers(opts.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);

  const res = await fetch(`${API_BASE}${path}`, { ...opts, headers });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new ApiError(body?.error || "Something went wrong. Please try again.", res.status);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

// A device-scoped account is created transparently on first use so the real
// backend flows work without a login screen (none exists in this design).
// The token persists in localStorage; each browser/device gets its own
// account and its own projects.
let authPromise: Promise<void> | null = null;

// Invite links (…/?ref=CODE): the code is kept on this device until the account has used it.
const REF_KEY = "vidora-ref";
export function rememberInviteFromLink(): void {
  try {
    const url = new URL(window.location.href);
    const code = (url.searchParams.get("ref") ?? "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12);
    if (!code) return;
    localStorage.setItem(REF_KEY, code);
    url.searchParams.delete("ref");
    window.history.replaceState({}, "", url.pathname + url.search + url.hash);
  } catch { /* no storage: the code just isn't used */ }
}
const pendingInvite = () => { try { return localStorage.getItem(REF_KEY) || undefined; } catch { return undefined; } };
const clearInvite = () => { try { localStorage.removeItem(REF_KEY); } catch { /* ignore */ } };

// Called after login()/logout() so the next ensureAuth() re-checks against
// whatever token now actually lives in localStorage, instead of reusing a
// stale resolved promise from a previous account.
function resetAuthCache(): void {
  authPromise = null;
}

// "Open Vidora" on royalmancloud.com arrives with ?rc=<one-time ticket>: it signs in to the Vidora account with the
// customer's Royalman Cloud email (where their credits are added when they pay from the Royalman wallet).
function takeRoyalmanTicket(): string | null {
  try {
    const url = new URL(window.location.href);
    const t = url.searchParams.get("rc");
    if (!t) return null;
    url.searchParams.delete("rc");
    window.history.replaceState({}, "", url.pathname + url.search + url.hash);
    return t;
  } catch { return null; }
}
const royalmanTicket = typeof window !== "undefined" ? takeRoyalmanTicket() : null;
let ticketTried = false;

export function ensureAuth(): Promise<void> {
  if (authPromise) return authPromise;
  authPromise = (async () => {
    if (royalmanTicket && !ticketTried) {
      ticketTried = true;
      try {
        const { token } = await request<{ token: string }>("/auth/royalman", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ticket: royalmanTicket }) });
        setToken(token);
        return;
      } catch { /* expired or used: carry on with this device's own sign-in */ }
    }
    const existing = getToken();
    if (existing) {
      try {
        await request("/auth/me");
        // Opened a friend's link on a device that already has an account: add the code (the server checks it's allowed).
        const ref = pendingInvite();
        if (ref) { clearInvite(); await joinInvite(ref).catch(() => {}); }
        return;
      } catch {
        // token invalid/expired — fall through to create a new account
      }
    }
    const email = `device-${crypto.randomUUID()}@vidora.local`;
    const password = crypto.randomUUID();
    const { token } = await request<{ token: string }>("/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, ref: pendingInvite() }),
    });
    clearInvite();
    setToken(token);
  })();
  return authPromise;
}

export interface JobSummary {
  id: string;
  type: "SLIDESHOW_VIDEO" | "TEXT_TO_VIDEO" | "IMAGE_TO_VIDEO" | "VOICEOVER" | "AI_MUSIC";
  status: "QUEUED" | "ANALYZING" | "GENERATING" | "PROCESSING" | "ADDING_AUDIO" | "RENDERING" | "EXPORTING" | "COMPLETED" | "FAILED" | "CANCELLED";
  resultAssetId: string | null;
  thumbnailAssetId: string | null;
  params: SlideshowJobParams | TextToVideoJobParams | ImageToVideoJobParams;
  createdAt: string;
}

export interface Project {
  id: string;
  name: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  latestJob: JobSummary | null;
  _count: { assets: number; jobs: number };
}

export async function createProject(name: string): Promise<Project> {
  const { project } = await request<{ project: Project }>("/projects", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  return project;
}

export async function listProjects(): Promise<Project[]> {
  const { projects } = await request<{ projects: Project[] }>("/projects");
  return projects;
}

export async function deleteProject(id: string): Promise<void> {
  await request<void>(`/projects/${id}`, { method: "DELETE" });
}

export async function renameProject(id: string, name: string): Promise<Project> {
  const { project } = await request<{ project: Project }>(`/projects/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  return project;
}

export interface ProjectDetail extends Omit<Project, "latestJob" | "_count"> {
  jobs: JobSummary[];
}

export async function getProject(id: string): Promise<ProjectDetail> {
  const { project } = await request<{ project: ProjectDetail }>(`/projects/${id}`);
  return project;
}

export type AssetCategory = "MUSIC" | "SFX" | "VOICE" | "AMBIENCE" | "OTHER";

export interface UploadedAsset {
  id: string;
  kind: "IMAGE" | "AUDIO" | "VIDEO";
  category: AssetCategory;
  favorite: boolean;
  filename: string;
  durationSec: number | null;
  sizeBytes: number;
  createdAt: string;
}

export async function uploadAsset(
  file: File,
  opts: { projectId?: string; category?: AssetCategory } = {}
): Promise<UploadedAsset> {
  const form = new FormData();
  if (opts.projectId) form.append("projectId", opts.projectId);
  if (opts.category) form.append("category", opts.category);
  form.append("file", file);
  const { asset } = await request<{ asset: UploadedAsset }>("/assets", {
    method: "POST",
    body: form,
  });
  return asset;
}

export async function listLibrary(filter: {
  kind?: "AUDIO" | "IMAGE" | "VIDEO";
  category?: AssetCategory;
  favorite?: boolean;
  search?: string;
} = {}): Promise<UploadedAsset[]> {
  const params = new URLSearchParams();
  if (filter.kind) params.set("kind", filter.kind);
  if (filter.category) params.set("category", filter.category);
  if (filter.favorite) params.set("favorite", "true");
  if (filter.search) params.set("search", filter.search);
  const qs = params.toString();
  const { assets } = await request<{ assets: UploadedAsset[] }>(`/assets${qs ? `?${qs}` : ""}`);
  return assets;
}

export async function renameAsset(id: string, filename: string): Promise<UploadedAsset> {
  const { asset } = await request<{ asset: UploadedAsset }>(`/assets/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ filename }),
  });
  return asset;
}

export async function setFavorite(id: string, favorite: boolean): Promise<UploadedAsset> {
  const { asset } = await request<{ asset: UploadedAsset }>(`/assets/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ favorite }),
  });
  return asset;
}

export async function deleteAsset(id: string): Promise<void> {
  await request<void>(`/assets/${id}`, { method: "DELETE" });
}

export type SlideshowStyle = "kenburns" | "cinematic" | "vibrant" | "classic";

export interface SlideshowJobParams {
  imageAssetIds: string[];
  musicAssetId?: string;
  musicVolume?: number;
  musicStartSec?: number;
  soundEffects?: { assetId: string; atSec: number; volume?: number }[];
  secondsPerImage?: number;
  durations?: number[];
  aspectRatio?: "9:16" | "16:9" | "1:1";
  style?: SlideshowStyle;
  captions?: { text: string; atSec: number; durationSec: number }[];
}

export interface JobRecord {
  id: string;
  type: "SLIDESHOW_VIDEO" | "TEXT_TO_VIDEO" | "IMAGE_TO_VIDEO" | "VOICEOVER" | "AI_MUSIC";
  status: "QUEUED" | "ANALYZING" | "GENERATING" | "PROCESSING" | "ADDING_AUDIO" | "RENDERING" | "EXPORTING" | "COMPLETED" | "FAILED" | "CANCELLED";
  progress: number;
  statusMessage: string | null;
  error: string | null;
  resultAssetId: string | null;
  thumbnailAssetId: string | null;
  creditsEstimated: number;
  creditsCharged: number;
  params?: SlideshowJobParams | TextToVideoJobParams | ImageToVideoJobParams;
}

export async function createSlideshowJob(projectId: string, params: SlideshowJobParams): Promise<{ job: JobRecord; creditsEstimated: number }> {
  return request("/jobs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ projectId, type: "SLIDESHOW_VIDEO", params }),
  });
}

export async function getJob(jobId: string): Promise<JobRecord> {
  const { job } = await request<{ job: JobRecord }>(`/jobs/${jobId}`);
  return job;
}

export type TextToVideoRatio = "9:16" | "16:9" | "1:1";
export type TextToVideoDuration = number;
export type AiVideoResolution = "480p" | "720p" | "1080p";

interface AiVideoCommonParams {
  prompt: string;
  negativePrompt?: string;
  duration: TextToVideoDuration;
  resolution?: AiVideoResolution;
  seed?: number;
  // Response-only: filled in by the worker once a job completes — fal's own
  // rewritten prompt and the seed it actually used, not something the
  // client ever sends.
  expandedPrompt?: string;
  resultSeed?: number;
}

export interface TextToVideoJobParams extends AiVideoCommonParams {
  ratio: TextToVideoRatio;
}

export interface ImageToVideoJobParams extends AiVideoCommonParams {
  imageAssetId: string;
}

export async function createTextToVideoJob(
  projectId: string,
  params: TextToVideoJobParams
): Promise<{ job: JobRecord; creditsEstimated: number }> {
  return request("/jobs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ projectId, type: "TEXT_TO_VIDEO", params }),
  });
}

export async function createImageToVideoJob(
  projectId: string,
  params: ImageToVideoJobParams
): Promise<{ job: JobRecord; creditsEstimated: number }> {
  return request("/jobs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ projectId, type: "IMAGE_TO_VIDEO", params }),
  });
}

// A direct, streamable URL for a <video>/<audio>/<img> element to point at.
// Deliberately NOT a fetch-then-blob: a blob forces the whole file into
// memory before anything can play and defeats HTTP range requests, which
// most mobile video players (always iOS Safari, often Android WebView)
// require in order to play at all — this stays a normal progressive stream.
// The token has to travel as a query param since media elements can't send
// an Authorization header; the server only accepts it on this GET route.
export function getAssetFileUrl(assetId: string): string {
  const token = getToken();
  const qs = token ? `?token=${encodeURIComponent(token)}` : "";
  return `${API_BASE}/assets/${assetId}/file${qs}`;
}

export interface ProviderInfo {
  capability: string;
  name: string;
  configured: boolean;
  kind: string;
  description: string;
}

export async function listProviders(): Promise<ProviderInfo[]> {
  const { providers } = await request<{ providers: ProviderInfo[] }>("/providers");
  return providers;
}

export async function getMe(): Promise<{ credits: number; isOwner?: boolean; email?: string }> {
  return request("/auth/me");
}

// Credit packs are paid on royalmancloud.com from the Royalman Cloud wallet (payAt); email is this account's real
// email, or null for a device account.
export interface CreditPack { id: string; name: string; credits: number; naira: number; note: string }
export async function getPacks(): Promise<{ packs: CreditPack[]; credits: number; ready: boolean; payAt: string; email: string | null }> {
  return request("/billing/packs");
}
export async function verifyPayment(reference: string): Promise<{ status: string; creditsAdded: number; inviteBonus?: number; credits: number }> {
  return request(`/billing/verify/${encodeURIComponent(reference)}`);
}

export interface Account {
  id: string;
  email: string;
  name: string | null;
  plan: "FREE" | "PREMIUM";
  credits: number;
  isDeviceAccount: boolean;
  isOwner?: boolean;
}

export async function getAccount(): Promise<Account> {
  return request("/auth/me");
}

// Turns this device's auto-created account into one with a real email and
// password the user chose — the same account, now reachable by logging in
// on another device instead of only ever having an implicit local one.
// A new email needs the code VIDORA emailed to it (sendCode "claim"). The server answers with a fresh session token:
// saving a password signs out every other device.
export async function setCredentials(email: string, password: string, code?: string): Promise<Account> {
  const r = await request<Account & { token?: string }>("/auth/credentials", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, ...(code ? { code } : {}) }),
  });
  if (r.token) { setToken(r.token); resetAuthCache(); }
  return r;
}

// Emails a six-digit code: "claim" to save this email to the account, "reset" for a forgotten password.
export async function sendCode(email: string, purpose: "claim" | "reset"): Promise<string> {
  const r = await request<{ message: string }>("/auth/code", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, purpose }) });
  return r.message;
}

// Forgot password: the emailed code and a new password sign this device in.
export async function resetPassword(email: string, code: string, password: string): Promise<void> {
  const { token } = await request<{ token: string }>("/auth/reset", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, code, password }) });
  setToken(token);
  resetAuthCache();
}

export async function login(email: string, password: string): Promise<void> {
  const { token } = await request<{ token: string }>("/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  setToken(token);
  resetAuthCache();
}

// Drops the stored session. The next ensureAuth() call creates a brand new
// implicit device account — any projects tied to the old account become
// unreachable from this browser unless its credentials were saved first.
export function logout(): void {
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore
  }
  resetAuthCache();
}

// ---------- VIDORA Director: one idea → real AI scenes → one advert ----------
export interface DirectorScene { shot: string; caption: string; voice: string; presenter?: boolean }
export interface PlatformPosts {
  youtube: { title: string; description: string; tags: string[] };
  tiktok: { caption: string; hashtags: string[] };
  instagram: { caption: string; hashtags: string[] };
  facebook: { caption: string };
}
export interface DirectorPlan { title: string; scenes: DirectorScene[]; posts: PlatformPosts; by: "gemini" | "built-in" | "template"; untranslated?: boolean }
export interface DirectorPlanResponse { plan: DirectorPlan; ready: boolean; credits: number; prices: Record<AiVideoResolution, number>; presenterPrices?: Record<AiVideoResolution, number>; sceneSeconds: number; maxScenes: number }

export interface TemplateFill { id: string; name: string; offer: string; city: string; contact: string }
export async function planDirector(idea: string, seconds: number, ratio: TextToVideoRatio, template?: TemplateFill, language: LangId = "en"): Promise<DirectorPlanResponse> {
  return request("/director/plan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idea, seconds, ratio, language, ...(template ? { template } : {}) }) });
}
// Industry templates: ready adverts for kinds of Nigerian business (restaurant, salon, real estate…).
export interface AdvertTemplate { id: string; label: string; emoji: string; offerHint: string }
export async function getTemplates(): Promise<AdvertTemplate[]> {
  return (await request<{ templates: AdvertTemplate[] }>("/director/templates")).templates;
}

// VIDORA's own music, free to use in any video.
export interface StockTrack { id: string; title: string; mood: string; bpm: number; seconds: number; previewUrl: string }
export async function listStockMusic(): Promise<StockTrack[]> {
  return (await request<{ tracks: StockTrack[] }>("/music/stock")).tracks;
}
export function stockPreviewUrl(t: StockTrack): string {
  return API_BASE + t.previewUrl;
}
// Copies a built-in track into the user's music library (once) and returns that library item.
export async function useStockMusic(id: string): Promise<UploadedAsset> {
  return (await request<{ asset: UploadedAsset }>(`/music/stock/${encodeURIComponent(id)}/use`, { method: "POST" })).asset;
}

export interface DirectorRenderInput {
  language?: LangId;
  idea: string;
  title: string;
  scenes: DirectorScene[];
  ratio: TextToVideoRatio;
  resolution: AiVideoResolution;
  endCard?: { text: string; sub?: string; brandImage?: string };
  posts?: PlatformPosts;
  musicAssetId?: string;
  voice?: VoiceId;
  presenterAssetId?: string;
  presenterConsent?: boolean;
  useBrand?: boolean;
}

// Voice-over: each scene's line read aloud in Nigerian English (free).
export type VoiceId = "deep" | "lively" | "firm" | "bright";
export const VOICES: { id: VoiceId; label: string }[] = [
  { id: "deep", label: "Man · deep" }, { id: "lively", label: "Man · lively" },
  { id: "firm", label: "Woman · firm" }, { id: "bright", label: "Woman · bright" },
];
// The language of an advert's words and voice. Shots are always described in English for the video maker.
export type LangId = "en" | "pcm" | "yo" | "ig" | "ha";
export const LANGUAGES: { id: LangId; label: string; voiceBeta?: boolean }[] = [
  { id: "en", label: "English" }, { id: "pcm", label: "Pidgin" }, { id: "yo", label: "Yorùbá", voiceBeta: true }, { id: "ig", label: "Igbo" }, { id: "ha", label: "Hausa" },
];
export async function voicePreview(voice: VoiceId, text: string, language: LangId = "en"): Promise<Blob> {
  const token = getToken();
  const res = await fetch(`${API_BASE}/director/voice-preview`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ voice, text, language }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new ApiError(body?.error || "Couldn't play that voice. Please try again.", res.status);
  }
  return res.blob();
}
// Re-film one scene of a finished advert (only that scene is charged). Adverts keep their scenes from 27 Dec 2026.
export interface KeptScene { clip: string; voice?: string; lipSync?: boolean; shot: string; caption: string; line: string; presenter?: boolean }
export interface DirectorJobParams { director: true; kept?: KeptScene[]; creditsPerScene: number; creditsPerPresenterScene?: number; presenterAssetId?: string; voice?: VoiceId; posts?: PlatformPosts; refilm?: { scene: number } }
export async function refilmDirector(input: { jobId: string; scene: number; shot: string; caption: string; voice: string }): Promise<{ job: JobRecord; projectId: string; creditsEstimated: number }> {
  return request("/director/refilm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
}
// Every size from one advert: the same scenes in tall, square or wide, free (nothing is filmed again).
export type AdvertRatio = "9:16" | "16:9" | "1:1";
export interface AdvertSize { jobId: string; ratio: AdvertRatio; status: string; resultAssetId: string | null }
export async function getAdvertSizes(jobId: string): Promise<{ originalJobId: string; canResize: boolean; sizes: AdvertSize[] }> {
  return request(`/director/sizes/${encodeURIComponent(jobId)}`);
}
export async function resizeDirector(jobId: string, ratio: AdvertRatio): Promise<{ job: JobRecord; projectId: string; existing: boolean }> {
  return request("/director/resize", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jobId, ratio }) });
}
// Brand kit: logo, colour, name, website and tagline, saved once and put on every Director advert.
export interface BrandKit { name: string; website: string; tagline: string; color: string; logoAssetId?: string }
export async function getBrand(): Promise<BrandKit | null> {
  return (await request<{ brand: BrandKit | null }>("/brand")).brand;
}
export async function saveBrand(kit: BrandKit): Promise<BrandKit> {
  return (await request<{ brand: BrandKit }>("/brand", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(kit) })).brand;
}
export async function renderDirector(input: DirectorRenderInput): Promise<{ job: JobRecord; projectId: string; creditsEstimated: number }> {
  return request("/director/render", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
}

// Admin control center (owner accounts only; anyone else gets 404).
export interface AdminMoney { naira: number; count: number }
export interface AdminUsage { videos: number; failed: number; creditsUsed: number; falDollars: number }
export interface AdminOverview {
  users: { total: number; saved: number; verified: number; new1: number; new7: number; new30: number; payers: number };
  sales: { today: AdminMoney; week: AdminMoney; month: AdminMoney; all: AdminMoney; notPaid7: number };
  usage: { week: AdminUsage; month: AdminUsage; running: number };
  days: { day: string; naira: number; payments: number; newUsers: number; videos: number; failed: number; falDollars: number }[];
  services: { video: boolean; ai: boolean; email: boolean; payments: boolean };
}
export interface AdminUser { id: string; email: string; saved: boolean; verified: boolean; credits: number; joined: string; projects: number; paidNaira: number; owner: boolean }
export interface AdminPayment { reference: string; naira: number; status: string; purpose?: string; at: string; userId?: string; email?: string }
export interface AdminJob { id: string; type: string; status?: string; at: string; credits: number; title: string; note?: string | null; error?: string | null; userId?: string; email?: string; resultAssetId?: string | null }
export const adminOverview = () => request<AdminOverview>("/admin/overview");
export const adminPayments = () => request<{ payments: AdminPayment[] }>("/admin/payments").then((r) => r.payments);
export const adminUsers = (q: string, saved: boolean) => request<{ users: AdminUser[] }>(`/admin/users?q=${encodeURIComponent(q)}${saved ? "&saved=1" : ""}`).then((r) => r.users);
export interface AdminReferral { invited: number; earned: number; invitedBy: { id: string; email: string } | null; rewarded: boolean }
export const adminUser = (id: string) => request<{ user: AdminUser & { createdAt: string; plan: string }; referral?: AdminReferral; jobs: AdminJob[]; payments: AdminPayment[] }>(`/admin/users/${encodeURIComponent(id)}`);
export const adminCredits = (id: string, change: number, reason: string) =>
  request<{ credits: number }>(`/admin/users/${encodeURIComponent(id)}/credits`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ change, reason }) });
export const adminFailed = () => request<{ jobs: AdminJob[] }>("/admin/failed").then((r) => r.jobs);

// Invite a friend.
export interface ReferralInfo { code: string; percent: number; friendPercent: number; joined: number; bought: number; earned: number; invited: boolean; invitedRewarded: boolean }
export const getReferral = () => request<ReferralInfo>("/referral");
export const joinInvite = (code: string) =>
  request<ReferralInfo & { ok: true }>("/referral/join", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
export const inviteLink = (code: string) => `https://vidora.royalmancloud.com/?ref=${code}`;

// Auto-post to Facebook Pages, Instagram and YouTube.
export type SocialPlatform = "facebook" | "instagram" | "youtube";
export interface SocialAccount { id: string; platform: SocialPlatform; name: string; picture: string | null }
export interface SocialPost { id: string; platform: SocialPlatform; account: string; jobId: string; caption: string; at: string; status: "scheduled" | "posting" | "posted" | "failed" | "cancelled"; error: string | null; permalink: string | null; postedAt: string | null }
export type SocialStatus = { available: false } | { available: true; ready: boolean; youtubeReady?: boolean; accounts: SocialAccount[]; posts: SocialPost[] };
export const getSocialStatus = () => request<SocialStatus>("/social/status");
export const connectFacebook = () => request<{ url: string }>("/social/connect", { method: "POST" });
export const connectYouTube = () => request<{ url: string }>("/social/connect", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ platform: "youtube" }) });
export const disconnectSocial = (id: string) => request<{ ok: true }>(`/social/accounts/${encodeURIComponent(id)}`, { method: "DELETE" });
export const schedulePosts = (jobId: string, items: { accountId: string; caption: string }[], when: string | null) =>
  request<{ posts: SocialPost[] }>("/social/posts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jobId, items, when }) });
export const cancelPost = (id: string) => request<{ ok: true }>(`/social/posts/${encodeURIComponent(id)}/cancel`, { method: "POST" });
export const retryPost = (id: string) => request<{ ok: true }>(`/social/posts/${encodeURIComponent(id)}/retry`, { method: "POST" });

export interface AutopostSettings {
  appId: string | null; secretSet: boolean; fromEnv: boolean; public: boolean;
  google?: { clientId: string | null; secretSet: boolean; fromEnv: boolean; redirect: string; origin: string };
  urls: { redirect: string; deauthorize: string; dataDeletion: string; privacy: string; terms: string; site: string };
  stats: { accounts: number; people: number; waiting: number; posted: number; failed: number };
}
export const adminAutopost = () => request<AutopostSettings>("/admin/autopost");
export const saveAdminAutopost = (b: { appId?: string; secret?: string; public?: boolean; clear?: boolean; googleClientId?: string; googleSecret?: string; clearGoogle?: boolean }) =>
  request<AutopostSettings>("/admin/autopost", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) });

// fal.ai balance (control center).
export type FalInfo = ({ ok: true; balance: number; currency: string } | { ok: false; why: "no-key" | "no-permission" | "bad-key" | "failed" }) & { at: number; lowAt: number; low: boolean; keySet: boolean; topUpUrl: string };
export const adminFal = (fresh = false) => request<FalInfo>(`/admin/fal${fresh ? "?fresh=1" : ""}`);
export const saveAdminFal = (b: { key?: string; lowAt?: number; clear?: boolean }) =>
  request<FalInfo>("/admin/fal", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) });

// ---------- VIDORA Series: short drama episodes with a fixed cast ----------
export type CastVoiceId = "man-deep" | "man-young" | "man-older" | "man-firm" | "man-funny" | "woman-firm" | "woman-young" | "woman-warm" | "woman-older" | "woman-bright";
export interface CastMember { id: string; name: string; role: string; look: string; voice: CastVoiceId; faceAssetId: string; real?: boolean }
export interface SeriesEpisode { n: number; title: string; summary: string; jobId?: string; createdAt: string }
export interface Series { id: string; title: string; premise: string; genre: string; language: LangId; ratio: AdvertRatio; handle: string; cast: CastMember[]; episodes: SeriesEpisode[]; projectId?: string }
// speaker: the character who says the line (on camera unless offCamera: then it's heard over the shot).
// extra: someone in this part who isn't a character (filmed from a description, their line heard in their own voice).
export interface SeriesScene { shot: string; caption: string; voice: string; speaker: string; cast: string[]; mood: string; extra?: string; offCamera?: boolean }
export interface SeriesExtra { id: string; name: string; look: string; voice: CastVoiceId }
export interface EpisodePlan { title: string; summary: string; scenes: SeriesScene[]; extras?: SeriesExtra[]; posts: PlatformPosts; by: "gemini" | "built-in" }
export interface SeriesPrices { face: number; talk: Record<"480p" | "720p", number>; cast: Record<"480p" | "720p", number>; plain: Record<"480p" | "720p", number>; picture?: Record<PictureKind, number> }
export type PictureKind = "cast" | "plain" | "reuse";
export interface SeriesHome { series: Series[]; voices: { id: CastVoiceId; label: string }[]; genres: string[]; prices: SeriesPrices; credits: number; ready: boolean }
export interface EpisodeState extends SeriesEpisode { status: string; progress: number; resultAssetId: string | null; message: string }

const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
export async function getSeriesHome(): Promise<SeriesHome> { return request("/series"); }
export async function createSeries(input: { title: string; premise: string; genre: string; language: LangId; ratio: AdvertRatio; handle: string }): Promise<Series> {
  return (await request<{ series: Series }>("/series", json("POST", input))).series;
}
export async function updateSeries(id: string, input: Partial<{ title: string; premise: string; genre: string; handle: string }>): Promise<Series> {
  return (await request<{ series: Series }>(`/series/${encodeURIComponent(id)}`, json("PATCH", input))).series;
}
export async function deleteSeries(id: string): Promise<void> { await request(`/series/${encodeURIComponent(id)}`, { method: "DELETE" }); }
export async function addCast(id: string, input: { name: string; role: string; look: string; voice: CastVoiceId; photoAssetId?: string; consent?: boolean }): Promise<{ series: Series; credits: number }> {
  return request(`/series/${encodeURIComponent(id)}/cast`, json("POST", input));
}
export async function updateCast(id: string, cid: string, input: Partial<{ name: string; role: string; look: string; voice: CastVoiceId; newFace: boolean; photoAssetId: string; consent: boolean }>): Promise<{ series: Series; credits: number }> {
  return request(`/series/${encodeURIComponent(id)}/cast/${encodeURIComponent(cid)}`, json("PATCH", input));
}
export async function removeCast(id: string, cid: string): Promise<Series> {
  return (await request<{ series: Series }>(`/series/${encodeURIComponent(id)}/cast/${encodeURIComponent(cid)}`, { method: "DELETE" })).series;
}
export async function planEpisode(id: string, input: { idea: string; seconds: number; part?: number }): Promise<{ plan: EpisodePlan; part: number; prices: SeriesPrices }> {
  return request(`/series/${encodeURIComponent(id)}/plan`, json("POST", input));
}
export interface EpisodeRenderInput { part: number; title: string; summary: string; scenes: SeriesScene[]; extras?: SeriesExtra[]; resolution: "480p" | "720p"; narrator: VoiceId; posts?: PlatformPosts; musicAssetId?: string; pictures?: boolean }
export async function renderEpisode(id: string, input: EpisodeRenderInput): Promise<{ job: JobRecord; projectId: string; creditsEstimated: number }> {
  return request(`/series/${encodeURIComponent(id)}/render`, json("POST", input));
}
export async function getEpisodes(id: string): Promise<EpisodeState[]> {
  return (await request<{ episodes: EpisodeState[] }>(`/series/${encodeURIComponent(id)}/episodes`)).episodes;
}

// Account deletion and reporting a video (both inside the app, as Google Play requires).
export const deleteAccount = (confirm: string, password?: string) =>
  request<{ ok: true }>("/account/delete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirm, password }) });
export type ReportReason = "offensive" | "sexual" | "violent" | "wrong" | "other";
export const reportVideo = (jobId: string, reason: ReportReason, note: string) =>
  request<{ ok: true }>("/account/report", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jobId, reason, note }) });
