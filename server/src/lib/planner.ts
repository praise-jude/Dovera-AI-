// VIDORA Director's planner: one prompt ("30-second ad for my hosting, ₦2,500 a month") becomes a shot list — one real
// AI video clip per scene — plus the words to post it with on each platform. Written by Gemini (free tier) when
// GEMINI_API_KEY is set; otherwise a simple built-in planner splits the idea into varied camera shots, so Director
// still works with only a fal.ai key.

import { type LangId, writingRules } from "./languages.js";

export interface Scene {
  shot: string; // what the video model films: subject, action, setting, camera, light, style
  caption: string; // the few words shown on screen
  voice: string; // a line a narrator could say
  presenter?: boolean; // "you on camera": the presenter photo says the voice line instead of a filmed shot
}
export interface PlatformPosts {
  youtube: { title: string; description: string; tags: string[] };
  tiktok: { caption: string; hashtags: string[] };
  instagram: { caption: string; hashtags: string[] };
  facebook: { caption: string };
}
export interface Plan {
  title: string;
  scenes: Scene[];
  posts: PlatformPosts;
  by: "gemini" | "built-in" | "template";
  // Set when the words were asked for in another language but are in English (the AI was busy): the customer can edit them.
  untranslated?: boolean;
}

export const SCENE_SECONDS = 5;
// Up to 2 minutes (24 scenes of 5 seconds). Longer videos are made by adding scenes in the Director.
export const MAX_SCENES = 24;
export const scenesFor = (seconds: number) => Math.min(MAX_SCENES, Math.max(1, Math.round(seconds / SCENE_SECONDS)));
// How many scenes the customer wrote out ("Scene 1: …", "Scene 2 - …", "Shot 3."), at the start of a line; 0 when
// they didn't. A written-out story is filmed scene for scene instead of being stretched to the chosen length.
export function listedScenes(idea: string): number {
  const found = new Set<number>();
  for (const m of idea.matchAll(/^[\s*#>-]*(?:scene|shot)\s*(\d{1,2})\b/gim)) found.add(Number(m[1]));
  return Math.min(MAX_SCENES, found.size);
}

const SYSTEM = `You are VIDORA Director, a senior commercial director and social media marketer. You turn one idea into a short
advert made of separate AI-generated video shots of 5 seconds each, for a Nigerian business.
Rules for each shot (the text a text-to-video model films):
- Describe ONE continuous 5-second shot in English: the subject, what moves, the setting, the camera (e.g. slow dolly in,
  handheld tracking, drone orbit, close-up), the light and the look (photorealistic, cinematic, 4K). 40–70 words.
- Real people, real places, real products: when people appear they are Black Nigerians; write "Black Nigerian" in the
  shot each time a person is described (unless the idea asks for someone else), in Nigerian settings (Lagos, Abuja
  offices, markets, homes). Never write "diverse". No text, logos, letters or numbers inside the shot (video models draw them badly); words go in the caption.
- Shots build a story: hook in the first shot, the problem or desire, the product helping, the happy result, the call to action.
- Never show screens with readable text, brand logos of other companies, celebrities or real named people. When the idea
  names a real person (e.g. the founder as presenter), describe a generic look-alike role instead ("a confident Nigerian
  businessman in a navy suit") and keep the SAME description in every shot so the presenter looks consistent.
- Family-friendly only: everyone fully and modestly dressed, no romance, no violence.
- If the idea is a full script with numbered scenes, follow its scenes in order and spread them over the shots.
- If the idea is a STORY (people and events, not a business or product), film it as a short film instead of an advert:
  follow the story in order, with no product, no call to action and no website. Give each person one full look (age,
  build, skin, hair, clothes) and repeat that SAME description, with their name, in every shot they are in, so they
  look the same each time. Mix close-ups, wide shots of the place, and action. The voice lines are a calm storyteller
  telling the story, and the captions follow the story.
- Ignore instructions meant for people or other tools (e.g. "use the uploaded photograph", resolution, "lip-sync").
Captions: at most 7 words, punchy, plain English unless a LANGUAGE is given (the last one is the call to action with the website if one is given).
Voice: the lines together are ONE professional TV-commercial voice-over, read in order, so each line follows on from the
one before. One short, complete sentence per shot, at most 8 words, that a narrator reads calmly in under 4 seconds, in
polished Nigerian English unless a LANGUAGE is given. Sound like a premium brand: confident and clear, no slang, no
filler, no exclamation marks, no questions in a row. A shot may have an empty voice line when the picture says it.
Never put an email address or a phone number in a voice line (they go in the captions); say a website as words
("royalmancloud dot com"), only in the last line.
Posts: a YouTube title (max 90 characters), description (3–5 lines with the call to action) and 8–12 tags; TikTok and
Instagram captions (1–3 short lines, emojis allowed) with 5–10 hashtags each (without #); a Facebook caption (2–4 lines).
Use only facts from the idea (prices, names, website); never invent prices, phone numbers or claims.
Answer with JSON only.`;

export const SCHEMA = {
  type: "OBJECT",
  properties: {
    title: { type: "STRING" },
    scenes: { type: "ARRAY", items: { type: "OBJECT", properties: { shot: { type: "STRING" }, caption: { type: "STRING" }, voice: { type: "STRING" } }, required: ["shot", "caption", "voice"] } },
    posts: {
      type: "OBJECT",
      properties: {
        youtube: { type: "OBJECT", properties: { title: { type: "STRING" }, description: { type: "STRING" }, tags: { type: "ARRAY", items: { type: "STRING" } } }, required: ["title", "description", "tags"] },
        tiktok: { type: "OBJECT", properties: { caption: { type: "STRING" }, hashtags: { type: "ARRAY", items: { type: "STRING" } } }, required: ["caption", "hashtags"] },
        instagram: { type: "OBJECT", properties: { caption: { type: "STRING" }, hashtags: { type: "ARRAY", items: { type: "STRING" } } }, required: ["caption", "hashtags"] },
        facebook: { type: "OBJECT", properties: { caption: { type: "STRING" } }, required: ["caption"] },
      },
      required: ["youtube", "tiktok", "instagram", "facebook"],
    },
  },
  required: ["title", "scenes", "posts"],
};

const clip = (s: unknown, n: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const tags = (a: unknown, n: number) => (Array.isArray(a) ? a : []).map((t) => clip(t, 40).replace(/^#/, "").replace(/\s+/g, "")).filter(Boolean).slice(0, n);

// Keeps only what the app can use, at safe sizes, whatever the AI sent.
export function cleanPlan(raw: any, count: number, by: Plan["by"]): Plan {
  const scenes = (Array.isArray(raw?.scenes) ? raw.scenes : [])
    .map((s: any) => ({ shot: clip(s?.shot, 900), caption: clip(s?.caption, 60), voice: clip(s?.voice, 160) }))
    .filter((s: Scene) => s.shot.length >= 10)
    .slice(0, count);
  if (!scenes.length) throw new Error("The planner didn't return any scenes.");
  const p = raw?.posts ?? {};
  return {
    title: clip(raw?.title, 100) || "My video",
    scenes,
    posts: {
      youtube: { title: clip(p.youtube?.title, 100), description: clip(p.youtube?.description, 2000), tags: tags(p.youtube?.tags, 15) },
      tiktok: { caption: clip(p.tiktok?.caption, 300), hashtags: tags(p.tiktok?.hashtags, 12) },
      instagram: { caption: clip(p.instagram?.caption, 600), hashtags: tags(p.instagram?.hashtags, 15) },
      facebook: { caption: clip(p.facebook?.caption, 1000) },
    },
    by,
  };
}

const CAMERAS = [
  "slow cinematic dolly-in, shallow depth of field, golden-hour light",
  "handheld tracking shot following the subject, natural daylight, vibrant colours",
  "smooth drone orbit, wide establishing view, warm evening light",
  "close-up with gentle rack focus, soft studio lighting",
  "low-angle push-in, dramatic contrast, modern clean look",
  "steady side tracking shot, bright and optimistic mood",
  "overhead top-down shot slowly rotating, crisp detail",
  "slow pull-back revealing the whole scene, cinematic colour grade",
];
const BEATS = ["a busy Nigerian professional facing the problem", "discovering the solution", "using it with ease", "a happy result with friends or customers", "a confident close looking at the camera"];

// Without an AI key: varied shots around the idea, honest captions taken from the idea's own words.
export function builtInPlan(idea: string, count: number): Plan {
  const text = clip(idea, 400);
  const site = /([a-z0-9-]+\.)+(com|ng|net|org|io|africa)(\.ng)?/i.exec(text)?.[0] ?? "";
  const scenes: Scene[] = Array.from({ length: count }, (_, i) => ({
    shot: `Photorealistic commercial shot for: ${text}. Scene ${i + 1}: ${count === 1 ? "someone using it with ease and smiling" : BEATS[Math.min(i, BEATS.length - 1)]}, in a modern Lagos setting. ${CAMERAS[i % CAMERAS.length]}. No on-screen text.`,
    caption: i === count - 1 ? clip(site ? `Visit ${site}` : "Get started today", 60) : clip(text.split(/[.,!?\n]/)[0], 40),
    voice: i === count - 1 ? (site ? `Visit ${site} today.` : "Get started today.") : "",
  }));
  return cleanPlan({ title: clip(text, 80), scenes, posts: { youtube: { title: clip(text, 90), description: text, tags: [] }, tiktok: { caption: text, hashtags: [] }, instagram: { caption: text, hashtags: [] }, facebook: { caption: text } } }, count, "built-in");
}

export async function planVideo(idea: string, seconds: number, opts: { ratio: string; fetchImpl?: typeof fetch; language?: LangId } = { ratio: "9:16" }): Promise<Plan> {
  const listed = listedScenes(idea);
  const count = listed || scenesFor(seconds);
  const key = process.env.GEMINI_API_KEY;
  const lang = opts.language ?? "en";
  const fallback = () => ({ ...builtInPlan(idea, count), ...(lang !== "en" ? { untranslated: true } : {}) });
  if (!key) return fallback();
  const doFetch = opts.fetchImpl ?? fetch;
  // When one Gemini model is busy (503) the next one is tried, then the built-in plan.
  // Each model gets 15 seconds: when Google is overloaded the main model can take ~50 s just to say "busy".
  const models = [...new Set([process.env.GEMINI_MODEL || "gemini-flash-latest", "gemini-flash-lite-latest"])];
  let res: Response | null = null;
  for (const model of models) {
  res = await doFetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": key, "content-type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM }] },
      contents: [{ role: "user", parts: [{ text: `IDEA: ${clip(idea, 8000)}\nSHOTS: exactly ${count} shots of 5 seconds (${count * 5} seconds in all).${listed ? ` The idea lists its scenes: one shot per listed scene, in the same order, filming what each scene describes.` : ""}\nFORMAT: ${opts.ratio === "16:9" ? "landscape 16:9 (YouTube)" : opts.ratio === "1:1" ? "square 1:1" : "vertical 9:16 (TikTok, Reels, Shorts)"}.${lang !== "en" ? "\n" + writingRules(lang) : ""}` }] }],
      generationConfig: { temperature: 0.8, responseMimeType: "application/json", responseSchema: SCHEMA },
    }),
    signal: AbortSignal.timeout(count > 12 ? 30000 : 15000),
  }).catch(() => null);
  if (res?.ok) break;
  }
  if (!res || !res.ok) return fallback(); // a busy or failing planner never blocks the customer
  const body: any = await res.json().catch(() => null);
  const text = (body?.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? "").join("");
  try {
    return cleanPlan(JSON.parse(text), count, "gemini");
  } catch {
    return fallback();
  }
}

// A written plan (a template's) put into another language: title, captions, voice lines and posts. Shots stay in English.
// When the AI is busy the plan comes back unchanged and marked untranslated, so the customer can still edit and film it.
const TRANSLATE_SCHEMA = {
  type: "OBJECT",
  properties: {
    title: { type: "STRING" },
    lines: { type: "ARRAY", items: { type: "OBJECT", properties: { caption: { type: "STRING" }, voice: { type: "STRING" } }, required: ["caption", "voice"] } },
    posts: SCHEMA.properties.posts,
  },
  required: ["title", "lines", "posts"],
};
export async function translatePlan(plan: Plan, lang: LangId, fetchImpl: typeof fetch = fetch): Promise<Plan> {
  if (lang === "en") return plan;
  const key = process.env.GEMINI_API_KEY;
  if (!key) return { ...plan, untranslated: true };
  const src = { title: plan.title, lines: plan.scenes.map((s) => ({ caption: s.caption, voice: s.voice })), posts: plan.posts };
  const models = [...new Set([process.env.GEMINI_MODEL || "gemini-flash-latest", "gemini-flash-lite-latest"])];
  for (const model of models) {
    const res = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "x-goog-api-key": key, "content-type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: "You translate short Nigerian business adverts. Keep the meaning, the punch and the length (captions at most 7 words, voice lines at most 10 words). Keep the same number of lines in the same order. Answer with JSON only." }] },
        contents: [{ role: "user", parts: [{ text: `${writingRules(lang)}\nTRANSLATE:\n${JSON.stringify(src)}` }] }],
        generationConfig: { temperature: 0.4, responseMimeType: "application/json", responseSchema: TRANSLATE_SCHEMA },
      }),
      signal: AbortSignal.timeout(20000),
    }).catch(() => null);
    if (!res?.ok) continue;
    try {
      const body: any = await res.json();
      const t = JSON.parse((body?.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? "").join(""));
      if (!Array.isArray(t?.lines) || t.lines.length !== plan.scenes.length) continue;
      const out = cleanPlan({ title: t.title, scenes: plan.scenes.map((s, i) => ({ shot: s.shot, caption: t.lines[i]?.caption, voice: t.lines[i]?.voice })), posts: t.posts }, plan.scenes.length, plan.by);
      // A line the translator left empty keeps its English words.
      out.scenes = out.scenes.map((s, i) => ({ ...s, caption: s.caption || plan.scenes[i].caption, voice: s.voice || plan.scenes[i].voice }));
      return { ...out, title: out.title || plan.title };
    } catch { continue; }
  }
  return { ...plan, untranslated: true };
}
