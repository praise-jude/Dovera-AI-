import { inPlayApp } from "../lib/storeMode";
import { useEffect, useRef, useState } from "react";
import { BrandKitPicker } from "../components/BrandKit";
import { useStore } from "../lib/store";
import { Button, Chip } from "../components/ui";
import * as api from "../lib/api";
import { StockMusic } from "../components/StockMusic";

// VIDORA Director: type an idea → Director writes the scenes (free) → change anything → film it. Each scene becomes a
// real AI video clip; the clips are joined with captions and an end card into one advert. The cost in credits is shown
// before anything is charged, and scenes that can't be filmed are given back.
const LENGTHS = [{ s: 10, label: "10 s" }, { s: 15, label: "15 s" }, { s: 30, label: "30 s" }, { s: 60, label: "1 min" }, { s: 90, label: "1.5 min" }, { s: 120, label: "2 min" }];
const FORMATS: { r: api.TextToVideoRatio; label: string }[] = [
  { r: "9:16", label: "9:16 · TikTok, Reels, Shorts" },
  { r: "16:9", label: "16:9 · YouTube" },
  { r: "1:1", label: "1:1 · Feed" },
];
const QUALITY: api.AiVideoResolution[] = ["480p", "720p", "1080p"];

const field: React.CSSProperties = {
  width: "100%", background: "var(--surface-raise, rgba(255,255,255,.04))", border: "1px solid var(--border, rgba(255,255,255,.08))",
  borderRadius: 11, color: "inherit", font: "inherit", padding: "8px 10px", boxSizing: "border-box",
};

const SILENT = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";

export function Director() {
  const { directorIdea, setDirectorIdea, startDirector, credits } = useStore();
  const [idea, setIdea] = useState(directorIdea);
  const [seconds, setSeconds] = useState(10);
  const [ratio, setRatio] = useState<api.TextToVideoRatio>("9:16");
  const [quality, setQuality] = useState<api.AiVideoResolution>("480p");
  const [lang, setLang] = useState<api.LangId>("en");
  const [planLang, setPlanLang] = useState<api.LangId>("en"); // the language the scenes were written in
  const langOf = (id: api.LangId) => api.LANGUAGES.find((l) => l.id === id)!;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [res, setRes] = useState<api.DirectorPlanResponse | null>(null);
  const [scenes, setScenes] = useState<api.DirectorScene[]>([]);
  const [title, setTitle] = useState("");
  const [endText, setEndText] = useState("");
  const [endSub, setEndSub] = useState("");
  const [music, setMusic] = useState<{ id: string; title: string } | null>(null);
  const [showMusic, setShowMusic] = useState(false);
  const [voice, setVoice] = useState<api.VoiceId | null>(null);
  const [hearing, setHearing] = useState<api.VoiceId | null>(null);
  const [voiceErr, setVoiceErr] = useState("");
  // Phones only allow sound right after a tap, and a voice takes a few seconds to arrive: the player is started (silently)
  // during the tap, then given the voice. Voices already heard are kept, so a second tap plays at once.
  const player = useRef<HTMLAudioElement | null>(null);
  const heard = useRef(new Map<string, string>());
  const hear = async (v: api.VoiceId) => {
    setVoice(v); setVoiceErr("");
    const line = (scenes.find((s) => s.voice?.trim())?.voice?.trim() || "Welcome to your new advert, made with VIDORA.").slice(0, 160);
    const a = player.current ?? (player.current = new Audio());
    a.pause();
    const known = heard.current.get(v + "|" + planLang + "|" + line);
    if (known) { a.src = known; a.play().catch(() => setVoiceErr("Tap the voice again to hear it.")); return; }
    a.src = SILENT; a.play().catch(() => {});
    setHearing(v);
    try {
      const url = URL.createObjectURL(await api.voicePreview(v, line, planLang));
      heard.current.set(v + "|" + planLang + "|" + line, url);
      a.src = url;
      await a.play().catch(() => setVoiceErr("Ready — tap the voice again to hear it."));
    } catch (x) {
      setVoiceErr(x instanceof api.ApiError ? x.message : "Couldn't get that voice. Please try again.");
    } finally { setHearing(null); }
  };
  // "You on camera": the customer's photo speaks the scene's voice line.
  const [photo, setPhoto] = useState<{ id: string; name: string } | null>(null);
  const [photos, setPhotos] = useState<api.UploadedAsset[] | null>(null);
  const [showPhotos, setShowPhotos] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [photoErr, setPhotoErr] = useState("");
  const [consent, setConsent] = useState(false);
  const openPhotos = () => {
    setShowPhotos(!showPhotos);
    if (!photos) api.listLibrary({ kind: "IMAGE" }).then((a) => setPhotos(a.filter((x) => !/thumbnail\.jpg$/i.test(x.filename)).slice(0, 12)), () => setPhotos([]));
  };
  const uploadPhoto = async (f: File | undefined) => {
    if (!f) return;
    if (!/^image\/(jpeg|png|webp)$/.test(f.type)) { setPhotoErr("Please choose a JPG, PNG or WebP photo."); return; }
    setUploading(true); setPhotoErr("");
    try {
      const a = await api.uploadAsset(f, { category: "OTHER" });
      setPhoto({ id: a.id, name: a.filename }); setPhotos([a, ...(photos ?? [])]); setShowPhotos(false);
    } catch (x) { setPhotoErr(x instanceof api.ApiError ? x.message : "Couldn't upload that photo. Please try again."); }
    finally { setUploading(false); }
  };
  // Brand kit: loaded once; on by default when the customer has one.
  const [kit, setKit] = useState<api.BrandKit | null | undefined>(undefined);
  const [useBrand, setUseBrand] = useState(false);
  useEffect(() => {
    api.ensureAuth().then(() => api.getBrand()).then((k) => { setKit(k); setUseBrand(!!k); }, () => setKit(null));
  }, []);
  // Industry templates: pick a kind of business, fill in four boxes, get written scenes at once.
  const [templates, setTemplates] = useState<api.AdvertTemplate[] | null>(null);
  const [tpl, setTpl] = useState<api.AdvertTemplate | null>(null);
  const [fill, setFill] = useState({ name: "", offer: "", city: "Lagos", contact: "" });
  useEffect(() => { api.ensureAuth().then(() => api.getTemplates()).then(setTemplates, () => setTemplates([])); }, []);
  const pickTemplate = (t: api.AdvertTemplate) => {
    if (tpl?.id === t.id) { setTpl(null); return; }
    setTpl(t); setErr("");
    // The brand kit's name and website are filled in for them.
    setFill((f) => ({ ...f, name: f.name || kit?.name || "", contact: f.contact || kit?.website || "" }));
  };
  const [mine, setMine] = useState<api.UploadedAsset[] | null>(null);
  const openMusic = () => {
    setShowMusic(!showMusic);
    if (!mine) api.listLibrary({ kind: "AUDIO", category: "MUSIC" }).then((a) => setMine(a.filter((x) => !x.filename.endsWith("(VIDORA music).mp3"))), () => setMine([]));
  };

  const plan = async () => {
    const f = { name: fill.name.trim(), offer: fill.offer.trim(), city: fill.city.trim() || "Lagos", contact: fill.contact.trim() };
    if (tpl && f.name.length < 2) { setErr("Write your business name."); return; }
    if (tpl && f.offer.length < 3) { setErr("Write what you sell or offer."); return; }
    if (tpl && /@|\b\d{7,}\b|\.(com|ng|net|org)\b/i.test(f.offer)) { setErr("Write what you sell in the second box (e.g. web hosting and business email). Your email, phone or website goes in the last box."); return; }
    const text = tpl ? `Advert for ${f.name}, ${tpl.label.toLowerCase()} in ${f.city}. We offer ${f.offer}.${f.contact ? ` Contact: ${f.contact}.` : ""}` : idea.trim();
    if (text.length < 5) { setErr("Describe your video in a sentence or two."); return; }
    setBusy(true); setErr(""); setDirectorIdea(text);
    try {
      await api.ensureAuth();
      const r = await api.planDirector(text, seconds, ratio, tpl ? { id: tpl.id, ...f } : undefined, lang);
      setRes(r); setScenes(r.plan.scenes); setTitle(r.plan.title); setPlanLang(lang);
      const site = /([a-z0-9-]+\.)+(com|ng|net|org|io|africa)(\.ng)?/i.exec(text)?.[0] ?? "";
      setEndText(useBrand && kit ? kit.website || kit.name || site : tpl ? f.contact || f.name : site);
      setEndSub(useBrand && kit ? kit.tagline : "");
    } catch (x) {
      setErr(x instanceof api.ApiError ? x.message : "Couldn't plan that. Please try again.");
    } finally { setBusy(false); }
  };

  const perScene = res?.prices[quality] ?? 0;
  const perPresenter = res?.presenterPrices?.[quality] ?? 0;
  const canPresent = !!(voice && photo && res?.presenterPrices);
  const isPresenter = (s: api.DirectorScene) => canPresent && !!s.presenter;
  const total = scenes.reduce((sum, s) => sum + (isPresenter(s) ? perPresenter : perScene), 0);
  const presenting = scenes.some(isPresenter);
  const presenterProblem = !presenting ? "" : scenes.some((s) => isPresenter(s) && !s.voice?.trim()) ? "Write what you say in every scene marked “I say this”."
    : !consent ? "Tick the box to confirm the photo is you, or someone who agreed." : "";
  const balance = res?.credits ?? Number(String(credits).replace(/\D/g, ""));
  const setScene = (i: number, patch: Partial<api.DirectorScene>) => setScenes(scenes.map((s, k) => (k === i ? { ...s, ...patch } : s)));
  const film = () => {
    if (!res) return;
    const end = endText.trim();
    startDirector({
      language: planLang, idea, title: title.trim() || "My advert", scenes: scenes.map((s) => ({ ...s, presenter: isPresenter(s) || undefined })), ratio,
      ...(presenting && photo ? { presenterAssetId: photo.id, presenterConsent: consent } : {}), resolution: quality, posts: res.plan.posts, ...(music ? { musicAssetId: music.id } : {}), ...(voice ? { voice } : {}),
      ...(end ? { endCard: { text: end, ...(endSub.trim() ? { sub: endSub.trim() } : {}), ...(!useBrand && /royalman/i.test(end) ? { brandImage: "home" } : {}) } } : {}),
      ...(useBrand && kit ? { useBrand: true } : {}),
    });
  };

  return (
    <div className="screen director-screen vup">
      <div className="chat-col" style={{ gap: 12 }}>
        <div className="bubble-row">
          <div className="avatar-v">V</div>
          <div className="bubble bubble-director">
            Tell me what to advertise: the product, the price, who it's for and your website. I'll plan real filmed scenes, you check them, then I film them.
          </div>
        </div>

        {templates && templates.length > 0 && (
          <>
            <div className="section-label" style={{ margin: "4px 0 0" }}>Start from a template</div>
            <div className="answer-chips" style={{ marginLeft: 0 }}>
              {templates.map((t) => <Chip key={t.id} selected={tpl?.id === t.id} onClick={() => pickTemplate(t)}>{t.emoji} {t.label}</Chip>)}
            </div>
          </>
        )}
        {tpl ? (
          <div className="plan-card vup">
            <div className="plan-card-header"><span>{tpl.emoji} {tpl.label}</span><span className="mono plan-badge">SCENES READY IN SECONDS</span></div>
            <div style={{ padding: "10px 14px", display: "grid", gap: 8 }}>
              <input style={{ ...field, fontWeight: 600 }} value={fill.name} maxLength={40} placeholder="Business name" aria-label="Business name" onChange={(e) => setFill({ ...fill, name: e.target.value })} />
              <input style={field} value={fill.offer} maxLength={120} placeholder={`What you sell, e.g. ${tpl.offerHint}`} aria-label="What you sell or offer" onChange={(e) => setFill({ ...fill, offer: e.target.value })} />
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1.4fr", gap: 8 }}>
                <input style={field} value={fill.city} maxLength={30} placeholder="City" aria-label="City" onChange={(e) => setFill({ ...fill, city: e.target.value })} />
                <input style={field} value={fill.contact} maxLength={40} placeholder="Phone or website" aria-label="Phone or website" onChange={(e) => setFill({ ...fill, contact: e.target.value })} />
              </div>
              <p className="plan-row-desc" style={{ whiteSpace: "normal", margin: 0 }}>
                Up to 30 seconds is written for you straight away; longer adverts are planned by the AI. You can change every scene before filming.
              </p>
              {idea.trim().length > 40 && (
                <p className="plan-row-desc" style={{ whiteSpace: "normal", margin: 0, color: "var(--warn, #F5B83D)" }}>
                  You've written your own story. A template doesn't use it, only these four boxes. To film your story, press “Write my own idea instead”.
                </p>
              )}
              <button className="link-btn" style={{ justifySelf: "start" }} onClick={() => setTpl(null)}>✕ Write my own idea instead</button>
            </div>
          </div>
        ) : (
          <textarea className="prompt-textarea" style={{ ...field, minHeight: 96 }} value={idea} onChange={(e) => setIdea(e.target.value)} rows={4}
            placeholder="e.g. 30-second advert for Royalman Cloud web hosting: fast websites for Nigerian businesses, free SSL, support on WhatsApp. Website royalmancloud.com"
            aria-label="Your idea" />
        )}
        <div className="answer-chips" style={{ marginLeft: 0 }}>
          {LENGTHS.map((l) => <Chip key={l.s} selected={seconds === l.s} onClick={() => setSeconds(l.s)}>{l.label}</Chip>)}
        </div>
        <div className="answer-chips" style={{ marginLeft: 0 }}>
          {FORMATS.map((f) => <Chip key={f.r} selected={ratio === f.r} onClick={() => setRatio(f.r)}>{f.label}</Chip>)}
        </div>
        <div className="answer-chips" style={{ marginLeft: 0 }} role="group" aria-label="Language of the words and voice">
          {api.LANGUAGES.map((l) => <Chip key={l.id} selected={lang === l.id} onClick={() => setLang(l.id)}>{l.id === "en" ? "🇳🇬 English" : l.label}</Chip>)}
        </div>
        {res && lang !== planLang && <span className="plan-row-desc" style={{ color: "var(--warn, #F5B83D)" }}>Press “Plan again” to write the scenes in {langOf(lang).label}.</span>}
        <Button variant={res ? "secondary" : "primary"} full onClick={plan} disabled={busy}>
          {busy ? "Planning your scenes…" : res ? "Plan again" : "Plan my scenes →"}
        </Button>
        {err && <p className="disclaimer-note" style={{ color: "var(--danger, #FF6B5B)" }}>{err}</p>}

        {res && (
          <div className="plan-card vup">
            <div className="plan-card-header">
              <span>{scenes.length} scenes · {scenes.length * res.sceneSeconds + (endText.trim() ? 3 : 0)}s · {ratio}</span>
              <span className="mono plan-badge">{res.plan.by === "gemini" ? "AI PLAN" : res.plan.by === "template" ? "TEMPLATE" : "DRAFT"}</span>
            </div>
            <div style={{ padding: "10px 14px", display: "grid", gap: 6 }}>
              {res.plan.untranslated && <span className="plan-row-desc" style={{ whiteSpace: "normal", color: "var(--warn, #F5B83D)" }}>The AI is busy, so these words are in English. Rewrite them in {langOf(planLang).label}, or press “Plan again” in a minute.</span>}
              <label className="plan-row-desc">Title</label>
              <input style={field} value={title} maxLength={100} onChange={(e) => setTitle(e.target.value)} aria-label="Title" />
            </div>
            <div className="plan-rows">
              {scenes.map((s, i) => (
                <div key={i} className="plan-row" style={{ alignItems: "flex-start" }}>
                  <span className="mono plan-row-num">{String(i + 1).padStart(2, "0")}</span>
                  <div className="plan-row-body" style={{ display: "grid", gap: 6, flex: 1 }}>
                    <textarea style={{ ...field, minHeight: 70, fontSize: 12.5 }} value={s.shot} maxLength={900}
                      onChange={(e) => setScene(i, { shot: e.target.value })} aria-label={`What scene ${i + 1} shows`} placeholder="What this scene shows, e.g. a smiling shop owner in Lagos taking an order on her phone" />
                    <input style={{ ...field, fontWeight: 600 }} value={s.caption} maxLength={60} placeholder="Words on screen (optional)"
                      onChange={(e) => setScene(i, { caption: e.target.value })} aria-label={`Caption of scene ${i + 1}`} />
                    {voice && (
                      <input style={field} value={s.voice ?? ""} maxLength={160} placeholder="What the voice says (optional, about 10 words)"
                        onChange={(e) => setScene(i, { voice: e.target.value })} aria-label={`Voice-over of scene ${i + 1}`} />
                    )}
                    {canPresent && (
                      <div className="answer-chips" style={{ marginLeft: 0 }}>
                        <Chip selected={!!s.presenter} onClick={() => setScene(i, { presenter: !s.presenter })}>
                          {s.presenter ? "✓ I say this on camera" : "🎤 I say this on camera"} · {perPresenter} credits
                        </Chip>
                      </div>
                    )}
                  </div>
                  {scenes.length > 1 && (
                    <button className="plan-row-edit" onClick={() => setScenes(scenes.filter((_, k) => k !== i))} aria-label={`Remove scene ${i + 1}`}>remove</button>
                  )}
                </div>
              ))}
            </div>
            {scenes.length < res.maxScenes && (
              <div style={{ padding: "8px 14px 0" }}>
                <Button variant="dashed" full onClick={() => setScenes([...scenes, { shot: "", caption: "", voice: "" }])}>
                  + Add a scene (5 more seconds · {perScene} credits)
                </Button>
              </div>
            )}
            <div style={{ padding: "10px 14px", display: "grid", gap: 6 }}>
              <label className="plan-row-desc">Brand kit: your logo in the corner, captions and end card in your colour (free)</label>
              <BrandKitPicker kit={kit} use={useBrand} setUse={setUseBrand} onKit={(k) => {
                setKit(k);
                if (!endText.trim() || endText === kit?.website) setEndText(k.website || k.name);
                if (!endSub.trim() || endSub === kit?.tagline) setEndSub(k.tagline);
              }} />
              <label className="plan-row-desc" style={{ marginTop: 6 }}>End card: your website or call to action, shown for 3 seconds</label>
              <input style={field} value={endText} maxLength={60} placeholder="e.g. royalmancloud.com" onChange={(e) => setEndText(e.target.value)} aria-label="End card text" />
              <input style={field} value={endSub} maxLength={80} placeholder="Second line (optional), e.g. Hosting · Domains · AI tools"
                onChange={(e) => setEndSub(e.target.value)} aria-label="End card second line" />
              <label className="plan-row-desc" style={{ marginTop: 6 }}>Quality</label>
              <div className="answer-chips" style={{ marginLeft: 0 }}>
                {QUALITY.map((q) => <Chip key={q} selected={quality === q} onClick={() => setQuality(q)}>{q} · {res.prices[q]} credits a scene</Chip>)}
              </div>
              <label className="plan-row-desc" style={{ marginTop: 6 }}>Music (free, no extra credits)</label>
              <div className="answer-chips" style={{ marginLeft: 0 }}>
                <Chip selected={!music} onClick={() => setMusic(null)}>No music</Chip>
                {music && <Chip selected>{music.title.replace(" (VIDORA music).mp3", "")}</Chip>}
                <Chip onClick={openMusic}>{showMusic ? "Hide music" : "Choose music ♪"}</Chip>
              </div>
              {showMusic && (
                <div style={{ display: "grid", gap: 8 }}>
                  <StockMusic selectedTitle={music?.title.replace(" (VIDORA music).mp3", "") ?? null} onUse={(a) => setMusic({ id: a.id, title: a.filename })} />
                  {mine && mine.length > 0 && (
                    <>
                      <label className="plan-row-desc">Your own music</label>
                      <div className="answer-chips" style={{ marginLeft: 0 }}>
                        {mine.map((a) => <Chip key={a.id} selected={music?.id === a.id} onClick={() => setMusic({ id: a.id, title: a.filename })}>{a.filename}</Chip>)}
                      </div>
                    </>
                  )}
                </div>
              )}
              <label className="plan-row-desc" style={{ marginTop: 6 }}>Voice-over (free): a {planLang === "en" ? "Nigerian English" : langOf(planLang).label} voice reads each scene's line</label>
              {langOf(planLang).voiceBeta && <span className="plan-row-desc" style={{ whiteSpace: "normal", color: "var(--warn, #F5B83D)" }}>Yorùbá voice is in beta: tap a voice to hear it before filming. If it doesn't sound right, film with words on screen and music instead.</span>}
              <div className="answer-chips" style={{ marginLeft: 0 }}>
                <Chip selected={!voice} onClick={() => setVoice(null)}>No voice</Chip>
                {api.VOICES.map((v) => (
                  <Chip key={v.id} selected={voice === v.id} onClick={() => hear(v.id)}>
                    {hearing === v.id ? "Playing…" : `${v.label} ▶`}
                  </Chip>
                ))}
              </div>
              {voice && <span className="plan-row-desc">Tap a voice to hear it. Change what it says under each scene.</span>}
              {voiceErr && <span className="plan-row-desc" style={{ color: "var(--warn, #F5B83D)" }}>{voiceErr}</span>}
              {res.presenterPrices && (
                <>
                  <label className="plan-row-desc" style={{ marginTop: 6 }}>You on camera: your photo speaks the scene's line, lips moving ({perPresenter} credits a scene)</label>
                  <div className="answer-chips" style={{ marginLeft: 0 }}>
                    <Chip selected={!photo} onClick={() => setPhoto(null)}>No presenter</Chip>
                    {photo && <Chip selected>{photo.name.slice(0, 28)}</Chip>}
                    <Chip onClick={openPhotos}>{showPhotos ? "Hide photos" : "Choose my photo 📷"}</Chip>
                  </div>
                  {showPhotos && (
                    <div style={{ display: "grid", gap: 8 }}>
                      <label className="plan-row-desc">A clear, front-facing photo of one face, well lit, nothing covering the mouth.</label>
                      <input type="file" accept="image/jpeg,image/png,image/webp" disabled={uploading} onChange={(e) => uploadPhoto(e.target.files?.[0])} aria-label="Upload your photo" />
                      {uploading && <span className="plan-row-desc">Uploading…</span>}
                      {photos && photos.length > 0 && (
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                          {photos.map((a) => (
                            <button key={a.id} onClick={() => { setPhoto({ id: a.id, name: a.filename }); setShowPhotos(false); }} aria-label={`Use ${a.filename}`}
                              style={{ padding: 0, border: photo?.id === a.id ? "2px solid var(--accent, #7C5CFF)" : "1px solid var(--border, rgba(255,255,255,.1))", borderRadius: 10, background: "none", cursor: "pointer", overflow: "hidden", width: 64, height: 64 }}>
                              <img src={api.getAssetFileUrl(a.id)} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  {photoErr && <span className="plan-row-desc" style={{ color: "var(--danger, #FF6B5B)" }}>{photoErr}</span>}
                  {photo && !voice && <span className="plan-row-desc" style={{ color: "var(--warn, #F5B83D)" }}>Choose a voice above: the photo speaks in that voice.</span>}
                  {canPresent && <span className="plan-row-desc">Now tap “I say this on camera” under the scenes you want to present.</span>}
                  {presenting && (
                    <label className="plan-row-desc" style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
                      <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
                      This photo is me, or someone who agreed to speak in my advert.
                    </label>
                  )}
                </>
              )}
            </div>
            <div className="plan-card-footer" style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}>
              <span className="plan-row-desc"><b className="mono">{total}</b> credits for {scenes.length} scenes{presenting ? ` (${scenes.filter(isPresenter).length} with you on camera)` : ""} · you have <b className="mono">{balance}</b></span>
              {presenterProblem && <span className="plan-row-desc" style={{ color: "var(--warn, #F5B83D)" }}>{presenterProblem}</span>}
              {scenes.some((s) => s.shot.trim().length < 10) && <span className="plan-row-desc" style={{ color: "var(--warn, #F5B83D)" }}>Describe every scene in a few words (at least 10 letters) before filming.</span>}
              {!res.ready ? <span className="plan-row-desc">Real AI filming is being switched on. You can plan now and film shortly.</span>
                : total > balance ? <Button variant="secondary" full disabled>{inPlayApp ? "Not enough credits" : "Not enough credits. Top up first"}</Button>
                : <Button variant="primary" full disabled={scenes.some((s) => s.shot.trim().length < 10) || !!presenterProblem} onClick={film}>Film it · {total} credits</Button>}
            </div>
          </div>
        )}
        {res && (
          <p className="disclaimer-note">
            Nothing is charged until you press Film it. A scene that can't be filmed is given back. Filming takes about 2 to 4 minutes for a short advert, 8 to 10 minutes for 1 minute and about 20 minutes for 2 minutes. You can close the app; it keeps going.
          </p>
        )}
      </div>
    </div>
  );
}
