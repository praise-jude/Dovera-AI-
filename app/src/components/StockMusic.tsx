import { useEffect, useRef, useState } from "react";
import * as api from "../lib/api";

// VIDORA's own music (free to use in any video): listen, then use. "Use" puts the track in the user's music library
// and hands that library item back, so it works anywhere their own uploads work.
const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;

export function StockMusic({ selectedTitle, onUse, useLabel = "Use" }: { selectedTitle?: string | null; onUse: (asset: api.UploadedAsset, track: api.StockTrack) => void; useLabel?: string }) {
  const [tracks, setTracks] = useState<api.StockTrack[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    api.listStockMusic().then(setTracks).catch(() => setError("Couldn't load the music. Check your connection and try again."));
    return () => audio.current?.pause();
  }, []);

  const play = (t: api.StockTrack) => {
    const a = audio.current;
    if (!a) return;
    if (playing === t.id) { a.pause(); setPlaying(null); return; }
    a.src = api.stockPreviewUrl(t);
    a.play().then(() => setPlaying(t.id), () => setError("This device couldn't play that track."));
  };
  const use = async (t: api.StockTrack) => {
    setBusy(t.id); setError(null);
    try {
      await api.ensureAuth();
      onUse(await api.useStockMusic(t.id), t);
    } catch (err) {
      setError(err instanceof api.ApiError ? err.message : "Couldn't add that track. Please try again.");
    } finally { setBusy(null); }
  };

  return (
    <div>
      <audio ref={audio} onEnded={() => setPlaying(null)} hidden />
      {error && <p className="disclaimer-note" style={{ color: "var(--danger)" }}>{error}</p>}
      {!tracks && !error && <p className="disclaimer-note">Loading music…</p>}
      <div className="library-list">
        {tracks?.map((t) => {
          const chosen = selectedTitle === t.title;
          return (
            <div key={t.id} className="library-row" style={chosen ? { outline: "1px solid var(--accent)", borderRadius: 12 } : undefined}>
              <button className="library-play-btn" onClick={() => play(t)} aria-label={playing === t.id ? `Pause ${t.title}` : `Play ${t.title}`}>
                {playing === t.id ? "❚❚" : "▶"}
              </button>
              <div className="library-info">
                <div className="library-name">{t.title}</div>
                <div className="library-meta mono">{t.mood} · {fmt(t.seconds)}</div>
              </div>
              <button className="link-btn" disabled={!!busy} onClick={() => use(t)}>{busy === t.id ? "Adding…" : chosen ? "Chosen ✓" : useLabel}</button>
            </div>
          );
        })}
      </div>
      <p className="disclaimer-note" style={{ marginTop: 8 }}>Made for VIDORA and free to use in your videos on YouTube, TikTok, Instagram and Facebook. No copyright claims.</p>
    </div>
  );
}
