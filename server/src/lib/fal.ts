// Real fal.ai video generation client (https://fal.ai, queue-based REST API,
// confirmed against their published docs — not guessed). Hosts Wan 2.5, an
// open-source-derived model — cheaper per-second than Runway, and fal gives
// new accounts a small one-time free credit, so this is the "free to try"
// path for Prompt → Video. Still a real per-second cost once that credit
// runs out, same as every other provider; never pretend otherwise.
//
// Deliberately does NOT throw at import time when FAL_KEY is missing — like
// Runway, this is an optional capability the server must still boot without.

const BASE_URL = "https://queue.fal.run";
const TEXT_TO_VIDEO_MODEL = "fal-ai/wan-25-preview/text-to-video";
const IMAGE_TO_VIDEO_MODEL = "fal-ai/wan-25-preview/image-to-video";

export function isFalConfigured(): boolean {
  return Boolean(process.env.FAL_KEY);
}

export class FalError extends Error {
  constructor(
    message: string,
    public status: number
  ) {
    super(message);
  }
}

async function falFetch<T>(url: string, opts: RequestInit = {}): Promise<T> {
  const key = process.env.FAL_KEY;
  if (!key) throw new FalError("fal.ai API key is not configured on this server.", 503);

  const res = await fetch(url, {
    ...opts,
    headers: {
      Authorization: `Key ${key}`,
      "Content-Type": "application/json",
      ...opts.headers,
    },
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const message = (body as { detail?: string; error?: string })?.detail || (body as any)?.error || `fal.ai request failed (${res.status})`;
    throw new FalError(typeof message === "string" ? message : JSON.stringify(message), res.status);
  }
  return body as T;
}

export type FalAspectRatio = "16:9" | "9:16" | "1:1";
export type FalDuration = 5 | 10;
export type FalResolution = "480p" | "720p" | "1080p";

export interface FalTaskHandle {
  requestId: string;
  statusUrl: string;
  responseUrl: string;
}

// $-per-second varies by resolution (480p $0.05, 720p $0.10, 1080p $0.15) —
// this app's credit rate (5 credits/real-second at 480p) scales 1:1 with it,
// see CREDITS_PER_T2V_SECOND in routes/jobs.ts.
export function falCreditMultiplierFor(resolution: FalResolution): number {
  return resolution === "1080p" ? 3 : resolution === "720p" ? 2 : 1;
}

// Vidora makes business adverts. Every clip is filmed family-friendly whatever the prompt says: fal's own checker only
// stops nudity, and its prompt rewriter once turned a long script into a lingerie photo shoot.
const SAFE_NEGATIVE =
  "nudity, nude, naked, topless, underwear, lingerie, bikini, swimwear, bra, panties, cleavage, revealing clothes, " +
  "sexual, sexy, seductive, erotic, kissing, intimate, suggestive pose, gore, blood, violence, weapon, " +
  "distorted face, extra fingers, blurry, low quality, watermark, text, letters";
const SAFE_SUFFIX = " Family-friendly business commercial; everyone is fully and modestly dressed.";

// Vidora films adverts for Nigerian businesses. "Nigerian" alone is a weak hint to the video model, which then fills
// scenes with white actors, so a scene with people says they are Black Nigerians, unless the prompt already asks for
// a particular look (then the customer's choice is kept).
const PEOPLE = /\b(man|men|woman|women|person|people|team|staff|worker|owner|developer|engineer|agent|customer|client|family|child|children|kid|boy|girl|couple|mother|father|chef|doctor|nurse|student|teacher|presenter|businessman|businesswoman|entrepreneur|colleague|manager|crowd|guest|shopper|trader|farmer|driver|mechanic|stylist|barber|he|she|they)\b/i;
const LOOK_GIVEN = /\b(black|african|white|caucasian|european|asian|chinese|japanese|korean|indian|arab|latino|hispanic|dark[- ]skinned|light[- ]skinned|brown skin)\b/i;
const CAST = " Every person in the shot is a Black Nigerian with dark brown skin.";
export const needsCast = (prompt: string) => PEOPLE.test(prompt) && !LOOK_GIVEN.test(prompt);

export function safePrompt(prompt: string): string {
  const p = prompt.trim();
  if (p.endsWith(SAFE_SUFFIX.trim())) return p;
  const cast = needsCast(p) ? CAST : "";
  return (/[.!?]$/.test(p) ? p : p + ".") + cast + SAFE_SUFFIX;
}
export function safeNegative(neg?: string, prompt = ""): string {
  const base = needsCast(prompt) || /\b(black|african)\b/i.test(prompt) ? `${SAFE_NEGATIVE}, white people, caucasian, european faces` : SAFE_NEGATIVE;
  return neg && neg.trim() ? `${neg.trim()}, ${base}` : base;
}

interface FalCommonOpts {
  prompt: string;
  negativePrompt?: string;
  resolution: FalResolution;
  duration: FalDuration;
  seed?: number;
}

export async function createTextToVideoTask(
  opts: FalCommonOpts & { aspectRatio: FalAspectRatio }
): Promise<FalTaskHandle> {
  const body = await falFetch<{ request_id: string; status_url: string; response_url: string }>(
    `${BASE_URL}/${TEXT_TO_VIDEO_MODEL}`,
    {
      method: "POST",
      body: JSON.stringify({
        prompt: safePrompt(opts.prompt),
        negative_prompt: safeNegative(opts.negativePrompt, opts.prompt),
        enable_safety_checker: true,
        // Off: fal rewrites the prompt with its own AI otherwise, and that rewrite has filmed a different story
        // (a TV drama instead of a Lagos office) and once a lingerie shoot. Film exactly the scene we wrote.
        enable_prompt_expansion: false,
        aspect_ratio: opts.aspectRatio,
        duration: String(opts.duration),
        resolution: opts.resolution,
        seed: opts.seed,
      }),
    }
  );
  return { requestId: body.request_id, statusUrl: body.status_url, responseUrl: body.response_url };
}

export async function createImageToVideoTask(
  opts: FalCommonOpts & { imageUrl: string }
): Promise<FalTaskHandle> {
  const body = await falFetch<{ request_id: string; status_url: string; response_url: string }>(
    `${BASE_URL}/${IMAGE_TO_VIDEO_MODEL}`,
    {
      method: "POST",
      body: JSON.stringify({
        prompt: safePrompt(opts.prompt),
        negative_prompt: safeNegative(opts.negativePrompt, opts.prompt),
        enable_safety_checker: true,
        // Off: fal rewrites the prompt with its own AI otherwise, and that rewrite has filmed a different story
        // (a TV drama instead of a Lagos office) and once a lingerie shoot. Film exactly the scene we wrote.
        enable_prompt_expansion: false,
        image_url: opts.imageUrl,
        duration: String(opts.duration),
        resolution: opts.resolution,
        seed: opts.seed,
      }),
    }
  );
  return { requestId: body.request_id, statusUrl: body.status_url, responseUrl: body.response_url };
}

// "You on camera": VEED Fabric 1.0 turns one photo and a voice file into the person speaking it, lips in time. The clip
// is as long as the sound. fal charges $0.08 a second at 480p and $0.15 at 720p (it has no 1080p).
const TALKING_PHOTO_MODEL = "veed/fabric-1.0";
export async function createTalkingPhotoTask(opts: { imageUrl: string; audioUrl: string; resolution: "480p" | "720p" }): Promise<FalTaskHandle> {
  const body = await falFetch<{ request_id: string; status_url: string; response_url: string }>(`${BASE_URL}/${TALKING_PHOTO_MODEL}`, {
    method: "POST",
    body: JSON.stringify({ image_url: opts.imageUrl, audio_url: opts.audioUrl, resolution: opts.resolution }),
  });
  return { requestId: body.request_id, statusUrl: body.status_url, responseUrl: body.response_url };
}

export type FalStatus = "IN_QUEUE" | "IN_PROGRESS" | "COMPLETED";

export interface FalStatusResponse {
  status: FalStatus;
  queue_position?: number;
  error?: string;
}

export async function getTaskStatus(statusUrl: string): Promise<FalStatusResponse> {
  return falFetch<FalStatusResponse>(statusUrl, { method: "GET" });
}

export interface FalResult {
  video: { url: string; content_type?: string; width?: number; height?: number; duration?: number };
  seed?: number;
  // The rewritten prompt fal actually generated from, when
  // enable_prompt_expansion (default true) rewrote the user's input.
  actual_prompt?: string;
}

export async function getTaskResult(responseUrl: string): Promise<FalResult> {
  return falFetch<FalResult>(responseUrl, { method: "GET" });
}
