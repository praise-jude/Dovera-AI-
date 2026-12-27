// The languages an advert's words can be in: captions, voice lines and posts. Shot descriptions stay in English, which
// the video model understands best.
//
// Voice (Gemini TTS, checked against Google's list on 27 Dec 2026): Hausa is supported by both voice models, Igbo only by
// the full Flash model (never Flash-Lite). Yoruba and Nigerian Pidgin aren't on the list: Pidgin is read well as
// English-based speech; Yoruba is tried and marked "beta" in the app, so customers listen before filming.

export const LANGUAGES = {
  en: { name: "English", speech: "Nigerian English", voiceBeta: false },
  pcm: { name: "Nigerian Pidgin", speech: "Nigerian Pidgin English, the way people really talk in Lagos", voiceBeta: false },
  yo: { name: "Yoruba", speech: "Yoruba, with correct Yoruba tones", voiceBeta: true },
  ig: { name: "Igbo", speech: "Igbo, with correct Igbo tones", voiceBeta: false },
  ha: { name: "Hausa", speech: "Hausa", voiceBeta: false },
} as const;
export type LangId = keyof typeof LANGUAGES;
export const LANG_IDS = Object.keys(LANGUAGES) as LangId[];
export const isLang = (x: unknown): x is LangId => typeof x === "string" && x in LANGUAGES;

// What the planner (and the translator) is told about the words' language.
export function writingRules(lang: LangId): string {
  if (lang === "en") return "";
  const n = LANGUAGES[lang].name;
  const extra =
    lang === "pcm" ? "Write natural Nigerian Pidgin as people really speak it (e.g. \"Your website dey slow?\"), not broken English."
    : lang === "yo" ? "Write proper Yoruba with full spelling: tone marks and under-dots (ẹ, ọ, ṣ) in captions and voice lines."
    : lang === "ig" ? "Write proper Igbo with full spelling: dotted vowels (ị, ọ, ụ) and ṅ in captions and voice lines."
    : "Write proper Hausa, using the hooked letters (ɓ, ɗ, ƙ) where they belong.";
  return `LANGUAGE: Write the title, every caption, every voice line and all the posts in ${n}. ${extra} Keep business names, websites, phone numbers and prices exactly as given. Keep every shot description in English.`;
}
