import { inPlayApp } from "../lib/storeMode";
import { useState } from "react";
import { useStore } from "../lib/store";
import { Button, Chip } from "../components/ui";
import { SUGGESTIONS } from "../lib/data";
import * as api from "../lib/api";
import { languageOf, musicFor, secondsFrom, websiteIn } from "../lib/quick";

// Home: paste an idea and press "Make my video". VIDORA writes the scenes, picks the length, voice, music and end card
// by itself, shows the price, and films it after one more tap. "Plan it scene by scene" opens the Director instead.
const SHAPES: { r: api.TextToVideoRatio; label: string }[] = [
  { r: "9:16", label: "Tall · TikTok, Reels" },
  { r: "16:9", label: "Wide · YouTube" },
  { r: "1:1", label: "Square" },
];

export function Home() {
  const { go, setDirectorIdea, startDirector } = useStore();
  const [prompt, setPrompt] = useState("");
  const [ratio, setRatio] = useState<api.TextToVideoRatio>("9:16");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [ready, setReady] = useState<{ res: api.DirectorPlanResponse; idea: string; lang: api.LangId; brand: api.BrandKit | null } | null>(null);
  const [quality, setQuality] = useState<"480p" | "720p">("480p");
  const [starting, setStarting] = useState(false);

  const make = async () => {
    const idea = prompt.trim();
    if (idea.length < 5) { setErr("Describe your video in a sentence or two."); return; }
    setBusy(true); setErr(""); setReady(null); setDirectorIdea(idea);
    try {
      await api.ensureAuth();
      const lang = languageOf(idea);
      const [res, brand] = await Promise.all([api.planDirector(idea, secondsFrom(idea), ratio, undefined, lang), api.getBrand().catch(() => null)]);
      setReady({ res, idea, lang, brand });
    } catch (x) {
      setErr(x instanceof api.ApiError ? x.message : "Couldn't write your video. Please try again.");
    } finally { setBusy(false); }
  };

  const total = ready ? ready.res.plan.scenes.length * ready.res.prices[quality] : 0;
  const film = async () => {
    if (!ready) return;
    setStarting(true); setErr("");
    // VIDORA's own music for the subject; the video is still made if the music can't be added.
    const music = await api.useStockMusic(musicFor(ready.idea)).catch(() => null);
    const site = ready.brand?.website || websiteIn(ready.idea);
    const end = site || ready.brand?.name || "";
    await startDirector({
      language: ready.lang, idea: ready.idea, title: ready.res.plan.title || "My video", scenes: ready.res.plan.scenes, ratio, resolution: quality,
      posts: ready.res.plan.posts, voice: "deep", ...(music ? { musicAssetId: music.id } : {}),
      ...(end ? { endCard: { text: end, ...(ready.brand?.tagline ? { sub: ready.brand.tagline } : {}), ...(!ready.brand && /royalman/i.test(end) ? { brandImage: "home" } : {}) } } : {}),
      ...(ready.brand ? { useBrand: true } : {}),
    });
    setStarting(false);
  };

  return (
    <div className="screen home-screen vup">
      <h1 className="hero-title">What are we making today?</h1>
      <p className="hero-sub">Paste your idea or story and press Make my video. VIDORA writes the scenes, films them with AI, and adds the voice, music and captions for you.</p>

      <div className="prompt-card">
        <textarea
          className="prompt-textarea"
          placeholder="e.g. 30-second advert for my web hosting business: fast websites, free SSL, support on WhatsApp. Website royalmancloud.com"
          value={prompt}
          onChange={(e) => { setPrompt(e.target.value); setReady(null); }}
          rows={4}
          aria-label="Describe your idea"
        />
        <div className="answer-chips" style={{ marginLeft: 0, padding: "0 12px" }} role="group" aria-label="Shape">
          {SHAPES.map((s) => <Chip key={s.r} selected={ratio === s.r} onClick={() => { setRatio(s.r); setReady(null); }}>{s.label}</Chip>)}
        </div>
        <div className="prompt-footer">
          <span className="real-badge"><span className="real-badge-dot" /> Real AI video</span>
          <Button variant="primary" onClick={make} disabled={busy}>{busy ? "Writing your scenes…" : "✨ Make my video"}</Button>
        </div>
      </div>
      {err && <p className="plan-row-desc" style={{ color: "var(--danger)", whiteSpace: "normal" }}>{err}</p>}

      {ready && (
        <div className="plan-card vup" style={{ marginTop: 12 }}>
          <div className="plan-card-header"><span>{ready.res.plan.title || "Your video"}</span><span className="mono plan-badge">READY TO FILM</span></div>
          <div style={{ padding: "10px 14px", display: "grid", gap: 8 }}>
            <p className="plan-row-desc" style={{ whiteSpace: "normal", margin: 0 }}>
              {ready.res.plan.scenes.length} scenes · {ready.res.plan.scenes.length * ready.res.sceneSeconds} seconds · voice-over, music and captions included
            </p>
            <ol className="plan-row-desc" style={{ whiteSpace: "normal", margin: 0, paddingLeft: 18, display: "grid", gap: 2 }}>
              {ready.res.plan.scenes.map((s, i) => <li key={i}>{s.caption || s.shot.split(/[.,]/)[0]}</li>)}
            </ol>
            <div className="answer-chips" style={{ marginLeft: 0 }}>
              <Chip selected={quality === "480p"} onClick={() => setQuality("480p")}>Standard ({ready.res.plan.scenes.length * ready.res.prices["480p"]} credits)</Chip>
              <Chip selected={quality === "720p"} onClick={() => setQuality("720p")}>Sharper 720p ({ready.res.plan.scenes.length * ready.res.prices["720p"]} credits)</Chip>
            </div>
            {!ready.res.ready && <p className="plan-row-desc" style={{ color: "var(--warn, #F5B83D)" }}>Real AI video isn't switched on yet. Please try again shortly.</p>}
            {total > ready.res.credits ? (
              <>
                <p className="plan-row-desc" style={{ color: "var(--warn, #F5B83D)", whiteSpace: "normal", margin: 0 }}>This video needs {total} credits and you have {ready.res.credits}.</p>
                {inPlayApp ? <Button variant="secondary" onClick={() => go("director")}>Make it shorter</Button> : <Button variant="primary" onClick={() => go("billing")}>Buy credits</Button>}
              </>
            ) : (
              <Button variant="primary" onClick={film} disabled={starting || !ready.res.ready}>{starting ? "Starting…" : `🎬 Film it · ${total} credits`}</Button>
            )}
            <span className="plan-row-desc" style={{ whiteSpace: "normal" }}>You have {ready.res.credits} credits. Scenes that can't be filmed are given back. It takes about 5–20 minutes, and we email you when it's ready.</span>
            <button className="link-btn" style={{ justifySelf: "start" }} onClick={() => go("director")}>✏️ Change the scenes first</button>
          </div>
        </div>
      )}

      <div className="suggestion-row">
        {SUGGESTIONS.map((s) => (
          <Chip key={s} onClick={() => { setPrompt(s); setReady(null); }}>{s}</Chip>
        ))}
      </div>

      <button className="link-btn" style={{ marginTop: 8 }} onClick={() => { setDirectorIdea(prompt); go("director"); }}>Plan it scene by scene instead (Director) →</button>

      <button className="real-cta" style={{ width: "100%", marginTop: 14, textAlign: "left" }} onClick={() => go("series")}>
        <div className="real-badge"><span className="real-badge-dot" /> New</div>
        <div className="real-cta-title">🎬 Short drama series</div>
        <div className="real-cta-meta">Nollywood-style parts of up to 2 minutes with the same characters every time — made to win followers on TikTok, Facebook and YouTube.</div>
      </button>

      <div className="real-cta-row">
        <button className="real-cta" onClick={() => go("slideshow")}>
          <div className="real-badge"><span className="real-badge-dot" /> Real generation</div>
          <div className="real-cta-title">Photo Slideshow</div>
          <div className="real-cta-meta">Upload photos — get back an actual rendered video.</div>
        </button>
        <button className="real-cta" onClick={() => go("text-to-video")}>
          <div className="real-badge"><span className="real-badge-dot" /> Real AI generation</div>
          <div className="real-cta-title">Prompt → Video</div>
          <div className="real-cta-meta">Generate from a prompt, or animate one of your own photos with AI.</div>
        </button>
        <button className="real-cta" onClick={() => go("music-library")}>
          <div className="real-badge"><span className="real-badge-dot" /> Real storage</div>
          <div className="real-cta-title">🎵 My Music &amp; Sounds</div>
          <div className="real-cta-meta">Upload and manage your own music and sound effects.</div>
        </button>
      </div>

      <button className="link-btn" style={{ marginTop: 14 }} onClick={() => go("projects")}>My projects and videos →</button>

      <div style={{ height: 8 }} />
    </div>
  );
}
