// What a customer types goes straight to a video model, so two checks run first:
// 1. Adult or violent wording is refused before anything is filmed or charged (Vidora makes business adverts).
// 2. A long script (a whole advert brief pasted into the one-clip screen) is turned into ONE filmable 5-second
//    shot. Sent as-is it was cut off, and the video model invented the rest — once a lingerie photo shoot.

const BLOCKED = [
  /\bnud(e|es|ity)\b/i, /\bnaked\b/i, /\btopless\b/i, /\bporn\w*/i, /\bsex(y|ual|ually)?\b/i, /\berotic\w*/i,
  /\blingerie\b/i, /\bunderwear\b/i, /\bbikini\w*/i, /\bnsfw\b/i, /\bstrip(per|ping|tease)\b/i, /\bseduc\w*/i,
  /\bboobs?\b/i, /\bbreasts?\b/i, /\bnipples?\b/i, /\bbutt(ocks)?\b/i, /\bgenital\w*/i, /\bfetish\w*/i,
  /\bgore\b/i, /\bbehead\w*/i, /\bchild(ren)? (in|wearing) (underwear|swimwear)\b/i,
];

export function blockedReason(...texts: (string | undefined)[]): string | null {
  const all = texts.filter(Boolean).join("\n");
  if (BLOCKED.some((re) => re.test(all))) {
    return "VIDORA makes family-friendly business adverts, so this prompt can't be filmed. Please describe your product or service instead.";
  }
  return null;
}

export const LONG_PROMPT = 500;

// Words that are instructions to a person or tool, not things a camera can film.
const NOT_FILMABLE = /(use the uploaded photo\w*|uploaded (photo|photograph|image)|copy-and-paste|storyboard|voice-over|dialogue|subtitles?|duration|4k|16:9|9:16|scene \d+|\(\d+[–-]\d+ seconds\))/gi;

function fallbackShot(text: string): string {
  const plain = text
    .replace(/[#*_`>:]+/g, " ")
    .replace(NOT_FILMABLE, " ")
    .replace(/\s+/g, " ")
    .trim();
  return `Photorealistic commercial shot: ${plain.slice(0, 380)}. Modern Nigerian office, professional people in business clothes, slow dolly in, soft daylight, cinematic.`;
}

// One continuous 5–10 second shot from a long brief. Gemini when it's set up, otherwise a cleaned-up cut of the text.
export async function condenseToShot(text: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return fallbackShot(text);
  const models = [...new Set([process.env.GEMINI_MODEL || "gemini-flash-latest", "gemini-flash-lite-latest"])];
  for (const model of models) {
    const res = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "x-goog-api-key": key, "content-type": "application/json" },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{
            text:
              "You turn an advert brief into ONE continuous video shot that a text-to-video model can film in 5–10 seconds. " +
              "Pick the brief's opening scene. Describe in English, 40–70 words: the people (Nigerian, in professional business clothes), " +
              "what they do, the setting, the camera move, the light, photorealistic cinematic look. No text, logos, numbers or readable " +
              "screens in the shot. Never name or describe a real person's face — use 'a confident Nigerian businessman' etc. " +
              "Family-friendly only. Answer with the shot description only.",
          }],
        },
        contents: [{ role: "user", parts: [{ text: text.slice(0, 8000) }] }],
        generationConfig: { temperature: 0.4, maxOutputTokens: 400 },
      }),
      signal: AbortSignal.timeout(15000),
    }).catch(() => null);
    if (!res?.ok) continue;
    const body: any = await res.json().catch(() => null);
    const shot = (body?.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? "").join("").trim();
    if (shot.length >= 20) return shot.slice(0, 900);
  }
  return fallbackShot(text);
}
