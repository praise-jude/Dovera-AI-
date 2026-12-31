// VIDORA Series: short drama episodes (up to 2 minutes) for TikTok, Facebook and YouTube, with a fixed cast. Each
// character has a face picture (the customer's photo of someone who agreed, or an AI-made face) and a voice, so they
// look and sound the same in every scene and every episode. Episodes are written to grow followers: a hook in the
// first seconds, subtitles, a cliffhanger and "Follow for Part N" at the end, and post captions with the part number.
//
// A customer's series are kept as one small file next to their uploads (like the brand kit), so no database change.

import { randomUUID } from "node:crypto";
import { readText, saveFile, storagePathFor } from "./storage.js";
import { SCHEMA as PLAN_SCHEMA, SCENE_SECONDS, listedScenes, scenesFor, type PlatformPosts } from "./planner.js";
import { type LangId, writingRules } from "./languages.js";
import { CAST_VOICE_IDS, type CastVoiceId } from "./voice.js";

export interface CastMember {
  id: string;
  name: string; // what the story calls them ("Mr Jude", "Ada")
  role: string; // who they are in the story ("the boss", "the new secretary")
  look: string; // how they look, used when a scene can't use the face picture
  voice: CastVoiceId;
  faceAssetId: string; // their face picture (an IMAGE asset)
  real?: boolean; // a photo of a real person (who agreed), not an AI-made face
}
export interface Episode { n: number; title: string; summary: string; jobId?: string; createdAt: string }
export interface Series {
  id: string;
  title: string;
  premise: string; // what the series is about
  genre: string;
  language: LangId;
  ratio: "9:16" | "16:9" | "1:1";
  handle: string; // their page name, shown on the end card ("Follow @royalmancloud")
  cast: CastMember[];
  episodes: Episode[];
  projectId?: string;
  createdAt: string;
}
// One scene of an episode: a 5-second shot. speaker: the cast member who says the line ("" = narrator or no line),
// on camera with their lips moving unless offCamera (then their voice is heard over the shot). extra: someone in the
// story who isn't in the cast (no face picture): filmed from their description, their line heard in their own voice.
// cast: who is in the shot. mood: how the line is said.
export interface SeriesScene { shot: string; caption: string; voice: string; speaker?: string; cast?: string[]; mood?: string; extra?: string; offCamera?: boolean }
// Someone the episode needs who isn't one of the series' characters ("Ada, the passenger").
export interface Extra { id: string; name: string; look: string; voice: CastVoiceId }
export const MAX_EXTRAS = 4;
export interface EpisodePlan { title: string; summary: string; scenes: SeriesScene[]; extras: Extra[]; posts: PlatformPosts; by: "gemini" | "built-in" }

export const MAX_SERIES = 20;
export const MAX_CAST = 6;
export const GENRES = ["Family drama", "Office comedy", "Romance (clean)", "Mystery", "Campus life", "Village story", "Business hustle", "Church & community"] as const;

const filePath = (userId: string) => storagePathFor(userId, "series.json");
export async function loadSeries(userId: string): Promise<Series[]> {
  const t = await readText(filePath(userId)).catch(() => null);
  if (!t) return [];
  try { const a = JSON.parse(t); return Array.isArray(a) ? a : []; } catch { return []; }
}
export async function saveSeries(userId: string, all: Series[]): Promise<void> {
  await saveFile(filePath(userId), Buffer.from(JSON.stringify(all)), "application/json");
}
export const newId = () => randomUUID().slice(0, 8);

const clip = (s: unknown, n: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

const SYSTEM = `You are VIDORA Series, a Nollywood showrunner who writes short drama episodes that go viral on TikTok,
Facebook Reels and YouTube Shorts. Each episode is a row of separate AI-filmed shots of 5 seconds each.
Growth rules (these episodes must win followers):
- Shot 1 is the HOOK: open in the middle of conflict or with a shocking line, so people stop scrolling in 2 seconds.
- Every shot moves the story: a new line, a reaction or a reveal. No slow introductions, no recaps longer than one shot.
- Mix the shots so the video never looks the same: about half are a character saying a line on camera; the rest are
  action, reaction and place shots (people moving, arriving, the location, a detail), with or without a line heard.
  Never more than 2 on-camera lines in a row from the same character.
- When THIS EPISODE lists its scenes ("Scene 1: …"), make one shot per listed scene, in the same order, filming what
  each one describes; don't add twists the customer didn't write.
People:
- Only the CAST have saved faces. Anyone else the story needs (a passenger, a mother, a driver) is an EXTRA: add them
  to extras with a short id, their name, a full look (age, build, skin, hair, clothes) and a voice from VOICES.
- A line belongs to whoever says it. An extra's line has extra = their id and speaker = "". Never give one person's
  line to someone else, and nobody says their own name to themselves.
- Write an extra's full look in every shot they are in ("Ada, a slim young Black Nigerian woman in a yellow Ankara
  dress"), so they look the same each time.
- The last shot is a CLIFFHANGER (a secret, a threat, a surprise arrival, a hard choice), never a happy ending, so viewers
  follow for the next part. Its caption ends with "Part {NEXT} soon".
- Keep the series' characters, their relationships and everything that happened before (STORY SO FAR).
Platform rules (so TikTok, Facebook and YouTube never take it down):
- Original story and characters only: no celebrities, real public figures, brands, or characters from films and shows.
- Family-friendly: no sexual content or kissing, no nudity, no swearing, no drugs, no weapons, no blood or fighting shown,
  no self-harm, no hate or insults about tribe, religion or any group, no scams or dangerous stunts shown as good.
- Arguments, tears, secrets, betrayal and suspense are fine — show feelings through faces and words, not violence.
Shots (the text a video model films):
- ONE continuous 5-second shot in English, 30–60 words: who is in it (by NAME, from the CAST), what they do, where,
  the camera (close-up, medium shot, over-the-shoulder, slow push-in) and the light. Photorealistic, cinematic.
- When a character speaks, the shot is a medium close-up of the speaker facing the camera at a slight angle.
- At most 3 characters in a shot. Real Nigerian places: homes, offices, markets, campuses, compounds, churches.
- No words, signs, phones or screens with readable text in the shot.
Lines: one line per shot, at most 9 words, natural Nigerian English (or the LANGUAGE), the way people really talk.
voice = the exact words spoken in the shot (the line itself), or "" when nobody speaks. Never a voice name: a
character's voice is already saved.
speaker = the CAST id of who says the line, or "" (no line, or an extra says it). extra = the EXTRA id who says it, or "".
cast = the CAST ids in the shot.
mood = how the line is said, 1–3 words ("angry", "whispering, scared", "laughing").
caption = the subtitle: exactly the spoken line (viewers watch without sound); "" when there's no line.
summary: 2 sentences of what happened in this episode, for the next episode's writer.
title: "{SERIES} — Part {N}: <short hook>".
Posts: YouTube title (max 90 characters, starts with the series name and "Part {N}"), description (3–5 lines, ends with
"Follow for Part {NEXT}") and 8–12 tags; TikTok and Instagram captions (1–2 short lines that tease the cliffhanger, end with
"Follow for Part {NEXT}") with 5–10 hashtags (without #, include nollywood, naijadrama, series name, AIgenerated);
a Facebook caption (2–3 lines with a question that makes people comment, ends with "Follow for Part {NEXT}").
Answer with JSON only.`;

const SCHEMA = {
  type: "OBJECT",
  properties: {
    title: { type: "STRING" },
    summary: { type: "STRING" },
    scenes: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: { shot: { type: "STRING" }, caption: { type: "STRING" }, voice: { type: "STRING", description: "The exact words spoken in this shot, or empty. Never a voice name." }, speaker: { type: "STRING" }, extra: { type: "STRING" }, cast: { type: "ARRAY", items: { type: "STRING" } }, mood: { type: "STRING" } },
        required: ["shot", "caption", "voice", "speaker", "extra", "cast", "mood"],
      },
    },
    extras: {
      type: "ARRAY",
      items: { type: "OBJECT", properties: { id: { type: "STRING" }, name: { type: "STRING" }, look: { type: "STRING" }, voice: { type: "STRING", enum: [...CAST_VOICE_IDS] } }, required: ["id", "name", "look", "voice"] },
    },
    posts: PLAN_SCHEMA.properties.posts,
  },
  required: ["title", "summary", "scenes", "extras", "posts"],
};

const tags = (a: unknown, n: number) => (Array.isArray(a) ? a : []).map((t) => clip(t, 40).replace(/^#/, "").replace(/\s+/g, "")).filter(Boolean).slice(0, n);

// A name without its title ("Uncle Jude" → "jude"), to spot someone being called by name.
const TITLES = /^(mr|mrs|miss|ms|dr|uncle|aunty|auntie|chief|madam|oga|mama|papa|pastor|sister|brother|baba|alhaji|alhaja|prof|engr)\.?\s+/i;
const coreName = (name: string) => name.trim().replace(TITLES, "").split(/\s+/)[0]?.toLowerCase() ?? "";
const names = (line: string, name: string) => { const c = coreName(name); return c.length >= 3 && new RegExp(`(^|[^a-z])${c.replace(/[^a-z0-9]/g, "")}([^a-z]|$)`, "i").test(line); };
const WOMAN = /\b(woman|women|girl|lady|ladies|mother|mum|mama|aunty|auntie|madam|wife|sister|daughter|she|her|grandmother|grandma|bride|miss|mrs)\b/i;

// The most on-camera lines an episode of n scenes has: about half, so the same faces don't talk all the way through.
export const maxTalking = (n: number) => Math.max(1, Math.ceil(n / 2));

// Keeps only what can be filmed, whatever the AI sent: known cast ids only, a speaker is always in the shot; a line
// belongs to whoever says it (an extra's line is never given to a character); about half the lines at most are said
// on camera, never 3 in a row by the same character (the rest are heard over the shot).
const VOICE_NAMES = new Set<string>([...CAST_VOICE_IDS, "deep", "lively", "firm", "bright"]);
export function cleanEpisode(raw: any, s: Series, count: number, n: number, by: EpisodePlan["by"]): EpisodePlan {
  const ids = new Set(s.cast.map((c) => c.id));
  const castByName = new Map(s.cast.map((c) => [coreName(c.name), c.id]));
  const extras: Extra[] = [];
  for (const e of Array.isArray(raw?.extras) ? raw.extras : []) {
    const name = clip(e?.name, 40), look = clip(e?.look, 300);
    if (!name || castByName.has(coreName(name)) || extras.some((x) => coreName(x.name) === coreName(name)) || extras.length >= MAX_EXTRAS) continue;
    const id = clip(e?.id, 20).replace(/[^\w-]/g, "") || `x${extras.length + 1}`;
    const voice: CastVoiceId = CAST_VOICE_IDS.includes(e?.voice) ? e.voice : WOMAN.test(`${name} ${look}`) ? "woman-young" : "man-young";
    extras.push({ id: ids.has(id) || extras.some((x) => x.id === id) ? `x${extras.length + 1}` : id, name, look, voice });
  }
  const extraOf = (v: unknown) => { const t = String(v ?? "").trim(); return extras.find((e) => e.id === t || coreName(e.name) === coreName(t))?.id ?? ""; };
  const scenes: SeriesScene[] = (Array.isArray(raw?.scenes) ? raw.scenes : []).map((x: any) => {
    // The AI sometimes puts a voice's name ("woman-firm") where the line goes; the line is then the caption (the
    // subtitle is exactly what's said), without the cliffhanger's "Part n soon".
    let voice = clip(x?.voice, 120);
    if (VOICE_NAMES.has(voice.toLowerCase())) voice = "";
    if (!voice && (x?.speaker || x?.extra) && x?.caption) voice = clip(String(x.caption).replace(/[\s.,!:—–-]*part\s+\d+\s+soon[.!]*$/i, ""), 120);
    let speaker = ids.has(String(x?.speaker ?? "")) ? String(x.speaker) : castByName.get(coreName(String(x?.speaker ?? ""))) ?? "";
    let extra = voice ? extraOf(x?.extra) || (speaker ? "" : extraOf(x?.speaker)) : "";
    if (extra) speaker = "";
    let cast = [...new Set([...(Array.isArray(x?.cast) ? x.cast.map(String) : []), speaker].filter((id) => ids.has(id)))];
    // Someone being called by their own name isn't the one talking: the other person in the shot is, or the only extra.
    const me = s.cast.find((c) => c.id === speaker);
    if (me && voice && names(voice, me.name)) {
      const others = cast.filter((id) => id !== me.id);
      if (others.length === 1) speaker = others[0];
      else if (extras.length === 1) { speaker = ""; extra = extras[0].id; if (!names(clip(x?.shot, 900), me.name)) cast = cast.filter((id) => id !== me.id); }
    }
    cast = cast.slice(0, 3);
    // (A draft keeps its speaker without a line, so the customer only has to type what they say.)
    return { shot: clip(x?.shot, 900), caption: clip(x?.caption || (voice ? voice : ""), 60), voice, speaker: voice || by === "built-in" ? speaker : "", cast, mood: clip(x?.mood, 40), ...(extra ? { extra } : {}) };
  }).filter((x: SeriesScene) => x.shot.length >= 10).slice(0, count);
  if (!scenes.length) throw new Error("no scenes");
  let talking = 0;
  scenes.forEach((x, i) => {
    if (!x.speaker) return;
    const run = i >= 2 && scenes[i - 1].speaker === x.speaker && !scenes[i - 1].offCamera && scenes[i - 2].speaker === x.speaker && !scenes[i - 2].offCamera;
    if (talking >= maxTalking(scenes.length) || run) x.offCamera = true; else talking++;
  });
  const p = raw?.posts ?? {};
  const next = `Follow for Part ${n + 1}`;
  const ensure = (t: string) => (/follow/i.test(t) ? t : `${t} ${next}`.trim());
  return {
    title: clip(raw?.title, 100) || `${s.title} — Part ${n}`,
    summary: clip(raw?.summary, 400),
    scenes,
    extras: extras.filter((e) => scenes.some((x) => x.extra === e.id)),
    posts: {
      youtube: { title: clip(p.youtube?.title, 100) || `${s.title} — Part ${n}`, description: ensure(clip(p.youtube?.description, 2000)), tags: tags(p.youtube?.tags, 15) },
      tiktok: { caption: ensure(clip(p.tiktok?.caption, 280)), hashtags: [...new Set([...tags(p.tiktok?.hashtags, 12), "AIgenerated"])] },
      instagram: { caption: ensure(clip(p.instagram?.caption, 560)), hashtags: [...new Set([...tags(p.instagram?.hashtags, 15), "AIgenerated"])] },
      facebook: { caption: ensure(clip(p.facebook?.caption, 1000)) },
    },
    by,
  };
}

// Without the AI: a simple dialogue between the first two characters that the customer can rewrite before filming.
export function builtInEpisode(s: Series, count: number, n: number, idea: string): EpisodePlan {
  const [a, b] = [s.cast[0], s.cast[1] ?? s.cast[0]];
  const scenes: SeriesScene[] = Array.from({ length: count }, (_, i) => {
    const who = i % 2 === 0 ? a : b;
    const last = i === count - 1;
    return {
      shot: `Medium close-up of ${who.name}, ${who.role}, in a Nigerian ${/office|business/i.test(s.genre) ? "office" : "home"}, facing the camera at a slight angle, ${last ? "shocked" : "serious"}, soft daylight, slow push-in, photorealistic, cinematic.`,
      caption: "", voice: "", speaker: who.id, cast: [who.id], mood: last ? "shocked" : "serious",
    };
  });
  return cleanEpisode({ title: `${s.title} — Part ${n}`, summary: clip(idea, 300), scenes, posts: {} }, s, count, n, "built-in");
}

export async function planEpisode(s: Series, n: number, idea: string, seconds: number, fetchImpl: typeof fetch = fetch): Promise<EpisodePlan> {
  const listed = listedScenes(idea);
  const count = listed || scenesFor(seconds);
  const key = process.env.GEMINI_API_KEY;
  if (!key || !s.cast.length) return builtInEpisode(s, count, n, idea);
  const cast = s.cast.map((c) => `- id "${c.id}": ${c.name}, ${c.role}. Looks: ${c.look}`).join("\n");
  const sofar = s.episodes.filter((e) => e.n < n).slice(-6).map((e) => `Part ${e.n}: ${e.summary}`).join("\n") || "(this is the first episode)";
  const system = SYSTEM.replace(/\{NEXT\}/g, String(n + 1)).replace(/\{N\}/g, String(n)).replace(/\{SERIES\}/g, s.title);
  const user = `SERIES: ${s.title} (${s.genre})\nPREMISE: ${clip(s.premise, 1500)}\nCAST:\n${cast}\nSTORY SO FAR:\n${sofar}\n` +
    `THIS EPISODE (Part ${n})${idea.trim() ? `: ${clip(idea, 1500)}` : ": continue the story from the last cliffhanger"}\n` +
    `SHOTS: exactly ${count} shots of ${SCENE_SECONDS} seconds.${listed ? ` The episode lists its scenes: one shot per listed scene, in order.` : ""}\nVOICES (for extras): ${CAST_VOICE_IDS.join(", ")}.\nFORMAT: ${s.ratio === "16:9" ? "landscape 16:9" : s.ratio === "1:1" ? "square" : "vertical 9:16 for TikTok and Reels"}.` +
    (s.language !== "en" ? "\n" + writingRules(s.language) : "");
  const models = [...new Set([process.env.GEMINI_MODEL || "gemini-flash-latest", "gemini-flash-lite-latest"])];
  for (const model of models) {
    const res = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "x-goog-api-key": key, "content-type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text: user }] }],
        generationConfig: { temperature: 0.9, responseMimeType: "application/json", responseSchema: SCHEMA },
      }),
      signal: AbortSignal.timeout(count > 12 ? 40000 : 20000),
    }).catch(() => null);
    if (!res?.ok) continue;
    const body: any = await res.json().catch(() => null);
    const text = (body?.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? "").join("");
    try { return cleanEpisode(JSON.parse(text), s, count, n, "gemini"); } catch { /* next model */ }
  }
  return builtInEpisode(s, count, n, idea);
}

// The prompt for a scene picture: the shot, with each character tied to their face picture.
export function scenePicturePrompt(shot: string, people: CastMember[], speaker?: CastMember): string {
  const who = people.map((c, i) => `${c.name} is the person in picture ${i + 1}`).join("; ");
  const speak = speaker ? ` ${speaker.name} faces the camera at a slight angle in a medium close-up, face clearly visible, mouth closed.` : "";
  return `${shot}${speak} ${who}. Keep each person's face, hair, skin tone and build exactly as in their picture; change only their pose, clothes and setting to fit the scene.`;
}

// Picture drama: each scene is a still picture with a slow camera move (no AI video), and every line is heard in the
// character's own voice. A picture with the characters' faces costs fal $0.04 (FLUX Kontext); a scene with none of
// them is a cheap plain picture. The second of two scenes in a row with the same characters on screen shares the
// first one's picture (seen with another camera move), so a part needs about half as many pictures.
export type PictureKind = "cast" | "plain" | "reuse";
export const PICTURE_PRICES = { cast: 4, plain: 1, reuse: 0 } as const;
type PictureScene = { voice?: string; speaker?: string; cast?: string[]; offCamera?: boolean };
export function pictureCast(sc: PictureScene, known: Set<string>): string[] {
  const speaker = sc.voice?.trim() && !sc.offCamera && sc.speaker && known.has(sc.speaker) ? [sc.speaker] : [];
  return [...new Set([...speaker, ...(sc.cast ?? [])])].filter((id) => known.has(id)).slice(0, 3);
}
export function picturePlan(scenes: PictureScene[], known: Set<string>): PictureKind[] {
  const kinds: PictureKind[] = [];
  const key = (i: number) => pictureCast(scenes[i], known).sort().join(",");
  scenes.forEach((_s, i) => {
    const k = key(i);
    if (!k) kinds.push("plain");
    else if (i > 0 && kinds[i - 1] === "cast" && key(i - 1) === k) kinds.push("reuse");
    else kinds.push("cast");
  });
  return kinds;
}
export const picturePrice = (scenes: PictureScene[], known: Set<string>) => picturePlan(scenes, known).reduce((sum, k) => sum + PICTURE_PRICES[k], 0);
