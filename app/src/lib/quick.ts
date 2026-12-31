// "Make my video": one prompt, one tap. Everything the Director would ask is chosen from the prompt itself:
// how long, which language, which VIDORA music, the website for the end card. The customer still sees the price
// before anything is charged.
import type { LangId } from "./api";

// The length the prompt asks for ("30-second advert", "1 minute", "45 sec"); 15 seconds when it doesn't say.
// (A story written as "Scene 1, Scene 2…" is filmed scene for scene by the server, whatever this says.)
export function secondsFrom(prompt: string): number {
  const t = prompt.toLowerCase();
  const min = /(\d+(?:\.\d+)?|one|two)\s*-?\s*(?:minutes?|mins?)\b/.exec(t);
  if (min) { const n = min[1] === "one" ? 1 : min[1] === "two" ? 2 : Number(min[1]); return clamp(Math.round(n * 60)); }
  if (/\b(a|half a)\s+minute\b/.test(t)) return /half a/.test(t) ? 30 : 60;
  const sec = /(\d+)\s*-?\s*(?:seconds?|secs?|s)\b/.exec(t);
  if (sec) return clamp(Number(sec[1]));
  return 15;
}
const clamp = (s: number) => Math.min(120, Math.max(5, Math.round(s / 5) * 5));

// Pidgin when the prompt is written in Pidgin; otherwise English (the customer can pick another in the Director).
const PIDGIN = /\b(abeg|wetin|dey|una|wahala|sef|oya|na im|make we|e don|no wahala|wey|abi|sabi|una go|how far)\b/i;
export function languageOf(prompt: string): LangId {
  return (prompt.match(new RegExp(PIDGIN.source, "gi"))?.length ?? 0) >= 2 ? "pcm" : "en";
}

// A VIDORA music track that fits what the video is about.
const MUSIC: [RegExp, string][] = [
  [/\b(story|drama|film|movie|night|journey|love|family|christmas|church|wedding|bus|village)\b/i, "cinematic-rise"],
  [/\b(tech|software|app|hosting|website|cloud|vpn|computer|ict|gadget|phone|laptop|solar|cctv|ai)\b/i, "tech-pulse"],
  [/\b(food|restaurant|kitchen|jollof|market|shop|store|sale|discount|kids|party)\b/i, "happy-market"],
  [/\b(luxury|fashion|hotel|perfume|jewel|car|real estate|apartment|lounge)\b/i, "luxury-night"],
  [/\b(spa|salon|hospital|clinic|health|school|church|calm|relax)\b/i, "calm-morning"],
  [/\b(bank|finance|business|company|office|consult|insurance|logistics)\b/i, "bright-business"],
];
export function musicFor(prompt: string): string {
  return MUSIC.find(([re]) => re.test(prompt))?.[1] ?? "lagos-sunrise";
}

// The first website in the prompt, for the end card.
export function websiteIn(prompt: string): string {
  return /\b([a-z0-9-]+\.)+(com|ng|net|org|io|africa|co)(\.ng)?\b/i.exec(prompt)?.[0] ?? "";
}
