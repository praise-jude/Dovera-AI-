import { useState } from "react";
import { useStore } from "../lib/store";
import { Button, Chip } from "../components/ui";
import { SUGGESTIONS } from "../lib/data";

export function Home() {
  const { go, setDirectorIdea } = useStore();
  const [prompt, setPrompt] = useState("");

  return (
    <div className="screen home-screen vup">
      <h1 className="hero-title">What are we making today?</h1>
      <p className="hero-sub">Describe your advert. VIDORA plans the scenes, films them with AI and joins them into one video.</p>

      <div className="prompt-card">
        <textarea
          className="prompt-textarea"
          placeholder="e.g. 30-second advert for my web hosting business: fast websites, free SSL, support on WhatsApp. Website royalmancloud.com"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          rows={3}
          aria-label="Describe your idea"
        />
        <div className="prompt-footer">
          <span className="real-badge"><span className="real-badge-dot" /> Real AI video</span>
          <Button
            variant="primary"
            onClick={() => { setDirectorIdea(prompt); go("director"); }}
          >
            Direct it →
          </Button>
        </div>
      </div>

      <div className="suggestion-row">
        {SUGGESTIONS.map((s) => (
          <Chip key={s} onClick={() => { setPrompt(s); setDirectorIdea(s); go("director"); }}>{s}</Chip>
        ))}
      </div>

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
