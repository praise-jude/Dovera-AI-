// VIDORA voice-over: each scene's line is read by a Gemini voice (free on the Gemini key) in Nigerian English, or in the
// advert's language (Pidgin, Yoruba, Igbo, Hausa: see languages.ts).
import { LANGUAGES, type LangId } from "./languages.js";
// speak() gives back a WAV file's bytes, or throws — a missing voice never stops an advert being made.

export const VOICES = {
  deep: { name: "Charon", label: "Man · deep", style: "a deep, warm, confident Nigerian man" },
  lively: { name: "Puck", label: "Man · lively", style: "an upbeat, energetic young Nigerian man" },
  firm: { name: "Kore", label: "Woman · firm", style: "a clear, confident professional Nigerian woman" },
  bright: { name: "Aoede", label: "Woman · bright", style: "a bright, friendly Nigerian woman" },
} as const;
export type VoiceId = keyof typeof VOICES;
export const VOICE_IDS = Object.keys(VOICES) as VoiceId[];

// Character voices for series (drama): each character keeps their own voice in every episode.
export const CAST_VOICES = {
  "man-deep": { name: "Charon", label: "Man · deep, calm", style: "a deep, calm Nigerian man in his forties" },
  "man-young": { name: "Puck", label: "Young man · lively", style: "an energetic young Nigerian man in his twenties" },
  "man-older": { name: "Algenib", label: "Older man · fatherly", style: "an older Nigerian man with a gravelly, fatherly voice" },
  "man-firm": { name: "Orus", label: "Man · firm, serious", style: "a firm, serious Nigerian man" },
  "man-funny": { name: "Fenrir", label: "Young man · funny", style: "an excitable, funny young Nigerian man" },
  "woman-firm": { name: "Kore", label: "Woman · confident", style: "a confident Nigerian woman" },
  "woman-young": { name: "Leda", label: "Young woman", style: "a youthful Nigerian woman in her twenties" },
  "woman-warm": { name: "Sulafat", label: "Woman · warm, caring", style: "a warm, caring Nigerian woman" },
  "woman-older": { name: "Gacrux", label: "Older woman · mother", style: "a mature Nigerian woman, like a mother or an aunty" },
  "woman-bright": { name: "Aoede", label: "Woman · cheerful", style: "a bright, cheerful Nigerian woman" },
} as const;
export type CastVoiceId = keyof typeof CAST_VOICES;
export const CAST_VOICE_IDS = Object.keys(CAST_VOICES) as CastVoiceId[];

const MODELS = ["gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts", "gemini-2.5-flash-preview-tts"];

// Raw 16-bit PCM (what older models send) wrapped in a WAV header so ffmpeg reads it like the others.
export function pcmToWav(pcm: Buffer, rate = 24000, channels = 1): Buffer {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + pcm.length, 4); h.write("WAVE", 8); h.write("fmt ", 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(channels, 22); h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * channels * 2, 28); h.writeUInt16LE(channels * 2, 32); h.writeUInt16LE(16, 34);
  h.write("data", 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

// Written forms a narrator would stumble on: "royalmancloud.com" is said "royalmancloud dot com", an email
// "info at royalmancloud dot com", and a phone number in groups ("0803, 630, 5562").
export function sayable(text: string): string {
  return text
    .replace(/\b([\w.+-]+)@([\w-]+(?:\.[\w-]+)+)\b/g, (_m, u: string, d: string) => `${u.replace(/\./g, " dot ")} at ${d.replace(/\./g, " dot ")}`)
    .replace(/\b(?:https?:\/\/)?(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|ng|net|org|io|africa|co))\b/gi, (_m, d: string) => d.replace(/\./g, " dot "))
    .replace(/(\+?\d[\d\s-]{9,}\d)/g, (m) => { const d = m.replace(/\D/g, ""); return d.length === 11 ? `${d.slice(0, 4)}, ${d.slice(4, 7)}, ${d.slice(7)}` : m; });
}

// mood (series): how the character feels saying it ("angry", "worried", "laughing"), so dialogue sounds acted.
export async function speak(text: string, voice: VoiceId | CastVoiceId, fetchImpl: typeof fetch = fetch, lang: LangId = "en", mood = ""): Promise<Buffer> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("no Gemini key for voice-over");
  const v = (VOICES as Record<string, { name: string; style: string }>)[voice] ?? (CAST_VOICES as Record<string, { name: string; style: string }>)[voice] ?? VOICES.deep;
  const line = sayable(text.trim()).slice(0, 300);
  if (!line) throw new Error("empty line");
  let last = "";
  // Igbo is only spoken by the full Flash voice model, so Flash-Lite is skipped for it.
  const models = lang === "ig" ? MODELS.filter((m) => !m.includes("lite")) : MODELS;
  const how = lang === "en" ? "" : ` Speak it in ${LANGUAGES[lang].speech}.`;
  for (const model of models) {
    const res = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "x-goog-api-key": key, "content-type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: mood
          ? `Act this line of a TV drama as ${v.style}, sounding ${mood.slice(0, 40)}, natural and believable like a Nollywood actor, at a natural pace, every word clear, ending the sentence fully. No pauses at the start or end.${how} The line: ${line}`
          : `Read this line as ${v.style}, a professional TV-commercial voice-over artist: calm, confident and warm, at a natural, unhurried pace, every word clear, ending the sentence fully. No pauses at the start or end.${how} The line: ${line}` }] }],
        generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: v.name } } } },
      }),
      signal: AbortSignal.timeout(30000),
    }).catch((e) => { last = String(e); return null; });
    if (!res?.ok) { last = res ? `${model} ${res.status}` : last; continue; }
    const body: any = await res.json().catch(() => null);
    const part = (body?.candidates?.[0]?.content?.parts ?? []).find((p: any) => p.inlineData?.data);
    if (!part) { last = `${model} gave no audio`; continue; }
    const bytes = Buffer.from(part.inlineData.data, "base64");
    const mime = String(part.inlineData.mimeType || "");
    if (bytes.subarray(0, 4).toString() === "RIFF") return bytes;
    const rate = Number(/rate=(\d+)/.exec(mime)?.[1] ?? 24000);
    return pcmToWav(bytes, rate);
  }
  throw new Error(`voice-over failed: ${last}`);
}
