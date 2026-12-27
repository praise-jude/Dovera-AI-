import { useRef, useState } from "react";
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
    const known = heard.current.get(v + "|" + line);
    if (known) { a.src = known; a.play().catch(() => setVoiceErr("Tap the voice again to hear it.")); return; }
    a.src = SILENT; a.play().catch(() => {});
    setHearing(v);
    try {
      const url = URL.createObjectURL(await api.voicePreview(v, line));
      heard.current.set(v + "|" + line, url);
      a.src = url;
      await a.play().catch(() => setVoiceErr("Ready — tap the voice again to hear it."));
    } catch (x) {
      setVoiceErr(x instanceof api.ApiError ? x.message : "Couldn't get that voice. Please try again.");
    } finally { setHearing(null); }
  };
  const [mine, setMine] = useState<api.UploadedAsset[] | null>(null);
  const openMusic = () => {
    setShowMusic(!showMusic);
    if (!mine) api.listLibrary({ kind: "AUDIO", category: "MUSIC" }).then((a) => setMine(a.filter((x) => !x.filename.endsWith("(VIDORA music).mp3"))), () => setMine([]));
  };

  const plan = async () => {
    if (idea.trim().length < 5) { setErr("Describe your video in a sentence or two."); return; }
    setBusy(true); setErr(""); setDirectorIdea(idea);
    try {
      await api.ensureAuth();
      const r = await api.planDirector(idea.trim(), seconds, ratio);
      setRes(r); setScenes(r.plan.scenes); setTitle(r.plan.title);
      setEndText(/([a-z0-9-]+\.)+(com|ng|net|org|io|africa)(\.ng)?/i.exec(idea)?.[0] ?? "");
      setEndSub("");
    } catch (x) {
      setErr(x instanceof api.ApiError ? x.message : "Couldn't plan that. Please try again.");
    } finally { setBusy(false); }
  };

  const perScene = res?.prices[quality] ?? 0;
  const total = scenes.length * perScene;
  const balance = res?.credits ?? Number(String(credits).replace(/\D/g, ""));
  const setScene = (i: number, patch: Partial<api.DirectorScene>) => setScenes(scenes.map((s, k) => (k === i ? { ...s, ...patch } : s)));
  const film = () => {
    if (!res) return;
    const end = endText.trim();
    startDirector({
      idea, title: title.trim() || "My advert", scenes, ratio, resolution: quality, posts: res.plan.posts, ...(music ? { musicAssetId: music.id } : {}), ...(voice ? { voice } : {}),
      ...(end ? { endCard: { text: end, ...(endSub.trim() ? { sub: endSub.trim() } : {}), ...(/royalman/i.test(end) ? { brandImage: "home" } : {}) } } : {}),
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

        <textarea className="prompt-textarea" style={{ ...field, minHeight: 96 }} value={idea} onChange={(e) => setIdea(e.target.value)} rows={4}
          placeholder="e.g. 30-second advert for Royalman Cloud web hosting: fast websites for Nigerian businesses, free SSL, support on WhatsApp. Website royalmancloud.com"
          aria-label="Your idea" />
        <div className="answer-chips" style={{ marginLeft: 0 }}>
          {LENGTHS.map((l) => <Chip key={l.s} selected={seconds === l.s} onClick={() => setSeconds(l.s)}>{l.label}</Chip>)}
        </div>
        <div className="answer-chips" style={{ marginLeft: 0 }}>
          {FORMATS.map((f) => <Chip key={f.r} selected={ratio === f.r} onClick={() => setRatio(f.r)}>{f.label}</Chip>)}
        </div>
        <Button variant={res ? "secondary" : "primary"} full onClick={plan} disabled={busy}>
          {busy ? "Planning your scenes…" : res ? "Plan again" : "Plan my scenes →"}
        </Button>
        {err && <p className="disclaimer-note" style={{ color: "var(--danger, #FF6B5B)" }}>{err}</p>}

        {res && (
          <div className="plan-card vup">
            <div className="plan-card-header">
              <span>{scenes.length} scenes · {scenes.length * res.sceneSeconds + (endText.trim() ? 3 : 0)}s · {ratio}</span>
              <span className="mono plan-badge">{res.plan.by === "gemini" ? "AI PLAN" : "DRAFT"}</span>
            </div>
            <div style={{ padding: "10px 14px", display: "grid", gap: 6 }}>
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
              <label className="plan-row-desc">End card: your website or call to action, shown for 3 seconds</label>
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
              <label className="plan-row-desc" style={{ marginTop: 6 }}>Voice-over (free): a Nigerian English voice reads each scene's line</label>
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
            </div>
            <div className="plan-card-footer" style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}>
              <span className="plan-row-desc"><b className="mono">{total}</b> credits for {scenes.length} scenes · you have <b className="mono">{balance}</b></span>
              {scenes.some((s) => s.shot.trim().length < 10) && <span className="plan-row-desc" style={{ color: "var(--warn, #F5B83D)" }}>Describe every scene in a few words (at least 10 letters) before filming.</span>}
              {!res.ready ? <span className="plan-row-desc">Real AI filming is being switched on. You can plan now and film shortly.</span>
                : total > balance ? <Button variant="secondary" full disabled>Not enough credits. Top up first</Button>
                : <Button variant="primary" full disabled={scenes.some((s) => s.shot.trim().length < 10)} onClick={film}>Film it · {total} credits</Button>}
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
