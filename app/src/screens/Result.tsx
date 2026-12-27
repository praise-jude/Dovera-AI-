import { useState } from "react";
import { useStore } from "../lib/store";
import { Button, Chip, Placeholder } from "../components/ui";
import { IconPlay } from "../components/icons";

const FINISH = [
  { id: "voice", title: "Voice Studio", meta: "Amara · EN-NG" },
  { id: "captions", title: "Captions", meta: "Bold Social" },
  { id: "formats", title: "Formats", meta: "5 aspect ratios" },
  { id: "storyboard", title: "Storyboard", meta: "Edit one scene" },
];

const REMIX = [
  "More Cinematic", "More Realistic", "More Energetic",
  "Different Camera", "Different Weather", "Different Time of Day", "Different Style",
];

const EXPORT_FORMATS: { id: "9:16" | "16:9" | "1:1"; label: string }[] = [
  { id: "9:16", label: "9:16" },
  { id: "16:9", label: "16:9" },
  { id: "1:1", label: "1:1" },
];

// Ready-to-paste text for each platform, written by the Director with the scenes. Download the video, then paste these.
function ReadyPosts({ posts }: { posts: import("../lib/api").PlatformPosts }) {
  const [copied, setCopied] = useState("");
  const tags = (t: string[]) => t.map((h) => (h.startsWith("#") ? h : "#" + h)).join(" ");
  const items = [
    { id: "youtube", name: "YouTube", text: posts.youtube.title + "\n\n" + posts.youtube.description + (posts.youtube.tags.length ? "\n\nTags: " + posts.youtube.tags.join(", ") : "") },
    { id: "tiktok", name: "TikTok", text: posts.tiktok.caption + (posts.tiktok.hashtags.length ? "\n\n" + tags(posts.tiktok.hashtags) : "") },
    { id: "instagram", name: "Instagram", text: posts.instagram.caption + (posts.instagram.hashtags.length ? "\n\n" + tags(posts.instagram.hashtags) : "") },
    { id: "facebook", name: "Facebook", text: posts.facebook.caption },
  ].filter((p) => p.text.trim());
  const copy = (id: string, text: string) => {
    navigator.clipboard?.writeText(text).then(() => { setCopied(id); setTimeout(() => setCopied(""), 1500); }, () => undefined);
  };
  return (
    <div className="plan-card" style={{ margin: "12px 0" }}>
      <div className="plan-card-header"><span>Ready posts</span><span className="mono plan-badge">COPY &amp; PASTE</span></div>
      <div className="plan-rows">
        {items.map((p) => (
          <div key={p.id} className="plan-row" style={{ alignItems: "flex-start" }}>
            <div className="plan-row-body" style={{ flex: 1 }}>
              <div className="plan-row-name">{p.name}</div>
              <div className="plan-row-desc" style={{ whiteSpace: "pre-wrap" }}>{p.text}</div>
            </div>
            <button className="plan-row-edit" onClick={() => copy(p.id, p.text)}>{copied === p.id ? "copied" : "copy"}</button>
          </div>
        ))}
      </div>
    </div>
  );
}

export function Result() {
  const {
    go,
    openSheet,
    realResultUrl,
    realProjectId,
    realJobType,
    realResultExpandedPrompt,
    realResultSeed,
    realPosts,
    exportInFormat,
    startEditProject,
  } = useStore();
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [seedCopied, setSeedCopied] = useState(false);
  const isAiVideo = realJobType === "TEXT_TO_VIDEO" || realJobType === "IMAGE_TO_VIDEO";

  return (
    <div className="screen result-screen vup">
      <div className="player">
        {realResultUrl ? (
          <>
            <video
              className="player-bg"
              src={realResultUrl}
              controls
              playsInline
              onError={() =>
                setPlaybackError(
                  "This device couldn't play the video preview. Try Download below, or open it in another app/browser."
                )
              }
            />
            {playbackError && (
              <p className="disclaimer-note" style={{ color: "var(--warn)", margin: "8px 2px 0" }}>
                {playbackError}
              </p>
            )}
          </>
        ) : (
          <>
            <Placeholder className="player-bg" />
            <button className="player-play" aria-label="Play">
              <IconPlay width={22} height={22} />
            </button>
            <span className="mono player-caption">final cut · 9:16 · 24s</span>
          </>
        )}
      </div>

      {realResultUrl && (
        <a className="download-cta" href={realResultUrl} download="vidora-video.mp4">
          ↓ Download video
        </a>
      )}

      {realResultUrl && realPosts && <ReadyPosts posts={realPosts} />}

      {realResultUrl ? (
        <div className="result-header">
          <div className="real-badge" style={{ marginBottom: 8 }}>
            <span className="real-badge-dot" /> Real render, generated just now
          </div>
          <div className="result-title">Your video</div>
          <div className="result-meta">Rendered server-side just now</div>
        </div>
      ) : (
        <div className="result-header">
          <div className="result-title">Aurora Skincare — Luxury</div>
          <div className="result-meta">v3 · 4 scenes · 41 credits used</div>
          <button className="link-btn" onClick={() => go("projects")}>History</button>
        </div>
      )}

      {realResultUrl && realProjectId ? (
        <>
          {realJobType === "SLIDESHOW_VIDEO" && (
            <>
              <div className="section-label">Export as</div>
              <p className="disclaimer-note" style={{ margin: "0 2px 10px" }}>
                Re-renders your same photos, music and style at a different aspect ratio (uses credits again — it's a real render, not a crop).
              </p>
              <div className="style-chip-row" style={{ marginBottom: 14 }}>
                {EXPORT_FORMATS.map((f) => (
                  <Chip key={f.id} onClick={() => exportInFormat(f.id)}>{f.label}</Chip>
                ))}
              </div>
              <Button variant="secondary" full onClick={() => startEditProject(realProjectId)}>
                ✎ Edit &amp; regenerate
              </Button>
              <p className="disclaimer-note" style={{ margin: "6px 2px 0" }}>
                Reopens these photos, music and style so you can change something — the original stays untouched.
              </p>
            </>
          )}
          {isAiVideo && (realResultExpandedPrompt || realResultSeed != null) && (
            <>
              {realResultExpandedPrompt && (
                <>
                  <div className="section-label">What VIDORA actually generated from</div>
                  <p className="disclaimer-note" style={{ margin: "0 2px 14px" }}>{realResultExpandedPrompt}</p>
                </>
              )}
              {realResultSeed != null && (
                <>
                  <div className="section-label">Seed used</div>
                  <div className="slideshow-photo-row" style={{ marginBottom: 14 }}>
                    <div className="slideshow-photo-row-info" style={{ paddingLeft: 4 }}>
                      <span className="mono">{realResultSeed}</span>
                    </div>
                    <button
                      className="link-btn"
                      onClick={() => {
                        navigator.clipboard?.writeText(String(realResultSeed)).then(() => {
                          setSeedCopied(true);
                          setTimeout(() => setSeedCopied(false), 2000);
                        });
                      }}
                    >
                      {seedCopied ? "Copied ✓" : "Copy"}
                    </button>
                  </div>
                  <p className="disclaimer-note" style={{ margin: "-6px 2px 14px" }}>
                    Paste this into the Seed field next time for a consistent look across generations.
                  </p>
                </>
              )}
            </>
          )}
        </>
      ) : (
        <>
          <div className="section-label">Finish</div>
          <div className="finish-grid">
            {FINISH.map((f) => (
              <button key={f.id} className="finish-card" onClick={() => go(f.id as any)}>
                <div className="finish-title">{f.title}</div>
                <div className="finish-meta">{f.meta}</div>
              </button>
            ))}
          </div>

          <div className="section-label">Remix · keeps the original</div>
          <div className="remix-chip-row">
            {REMIX.map((r) => (
              <Chip key={r} onClick={openSheet}>{r}</Chip>
            ))}
          </div>

          <button className="continue-cta" onClick={openSheet}>Continue this video →</button>
          <p className="disclaimer-note">
            Extension continues motion and style where the provider supports it — continuity isn't guaranteed.
          </p>
        </>
      )}
    </div>
  );
}
