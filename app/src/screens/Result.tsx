import { useEffect, useRef, useState } from "react";
import { AutoPostCard } from "../components/AutoPostCard";
import { ReportVideo } from "../components/ReportVideo";
import * as api from "../lib/api";
import { useStore } from "../lib/store";
import { Button, Chip, Placeholder } from "../components/ui";
import { IconPlay } from "../components/icons";
import { SaveAccountReminder } from "../components/SaveAccount";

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

const field: React.CSSProperties = {
  width: "100%", background: "var(--surface-raise, rgba(255,255,255,.04))", border: "1px solid var(--border, rgba(255,255,255,.08))",
  borderRadius: 11, color: "inherit", font: "inherit", padding: "8px 10px", boxSizing: "border-box",
};
const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

// Re-film one scene: watch a scene, change what it shows (or its words), and only that scene is filmed and paid for again.
function RefilmScenes({ jobId, onWatch }: { jobId: string; onWatch: (sec: number) => void }) {
  const { startRefilm, credits } = useStore();
  const [p, setP] = useState<api.DirectorJobParams | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [draft, setDraft] = useState({ shot: "", caption: "", voice: "" });
  useEffect(() => {
    let off = false;
    setP(null); setOpen(null);
    api.getJob(jobId).then((j) => { if (!off) setP(j.params as unknown as api.DirectorJobParams); }, () => undefined);
    return () => { off = true; };
  }, [jobId]);
  if (!p?.director || !p.kept?.length) return null;
  const kept = p.kept;
  const balance = Number(String(credits).replace(/\D/g, "")) || 0;
  const priceOf = (k: api.KeptScene) => (k.presenter && p.presenterAssetId ? p.creditsPerPresenterScene ?? p.creditsPerScene : p.creditsPerScene);
  const edit = (i: number) => {
    if (open === i) { setOpen(null); return; }
    setOpen(i); setDraft({ shot: kept[i].shot, caption: kept[i].caption, voice: kept[i].line });
    onWatch(i * 5);
  };
  return (
    <div className="plan-card" style={{ margin: "12px 0" }}>
      <div className="plan-card-header"><span>Fix one scene</span><span className="mono plan-badge">ONLY THAT SCENE IS CHARGED</span></div>
      <p className="plan-row-desc" style={{ padding: "8px 14px 0", whiteSpace: "normal" }}>
        Not happy with a scene? Change what it shows and film just that one again. The rest of the advert stays the same, and this version is kept.
      </p>
      <div className="plan-rows">
        {kept.map((k, i) => (
          <div key={i} className="plan-row" style={{ alignItems: "flex-start", flexWrap: "wrap" }}>
            <span className="mono plan-row-num">{String(i + 1).padStart(2, "0")}</span>
            <div className="plan-row-body" style={{ flex: 1, minWidth: 0 }}>
              <div className="plan-row-name">{k.caption || k.shot.slice(0, 40)}</div>
              <div className="plan-row-desc">{clock(i * 5)}–{clock(i * 5 + 5)}{k.presenter ? " · you on camera" : ""}</div>
            </div>
            <button className="plan-row-edit" onClick={() => onWatch(i * 5)} aria-label={`Watch scene ${i + 1}`}>watch</button>
            <button className="plan-row-edit" onClick={() => edit(i)} aria-label={`Re-film scene ${i + 1}`}>{open === i ? "close" : "re-film"}</button>
            {open === i && (
              <div style={{ display: "grid", gap: 6, width: "100%", marginTop: 8 }}>
                <textarea style={{ ...field, minHeight: 70, fontSize: 12.5 }} value={draft.shot} maxLength={900} onChange={(e) => setDraft({ ...draft, shot: e.target.value })}
                  aria-label={`What scene ${i + 1} shows`} placeholder="What this scene shows" />
                <input style={{ ...field, fontWeight: 600 }} value={draft.caption} maxLength={60} placeholder="Words on screen (optional)"
                  onChange={(e) => setDraft({ ...draft, caption: e.target.value })} aria-label={`Caption of scene ${i + 1}`} />
                {p.voice && (
                  <input style={field} value={draft.voice} maxLength={160} placeholder={k.presenter ? "What you say" : "What the voice says (optional)"}
                    onChange={(e) => setDraft({ ...draft, voice: e.target.value })} aria-label={`Voice line of scene ${i + 1}`} />
                )}
                {k.presenter && <span className="plan-row-desc" style={{ whiteSpace: "normal" }}>Your photo says this line again.</span>}
                {(() => {
                  const price = priceOf(k);
                  const short = draft.shot.trim().length < 10 ? "Describe the scene in a few words (at least 10 letters)."
                    : k.presenter && p.presenterAssetId && !draft.voice.trim() ? "Write what you say in this scene." : "";
                  if (short) return <span className="plan-row-desc" style={{ color: "var(--warn, #F5B83D)", whiteSpace: "normal" }}>{short}</span>;
                  if (price > balance) return <Button variant="secondary" full disabled>Not enough credits ({price} needed)</Button>;
                  return <Button variant="primary" full onClick={() => startRefilm({ jobId, scene: i, shot: draft.shot.trim(), caption: draft.caption.trim(), voice: draft.voice.trim() })}>Re-film scene {i + 1} · {price} credits</Button>;
                })()}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

// Every size from one advert: tall, square and wide versions of the same scenes, made free and kept together.
const SIZES: { ratio: api.AdvertRatio; name: string; where: string }[] = [
  { ratio: "9:16", name: "Tall 9:16", where: "TikTok, Reels, Shorts, WhatsApp Status" },
  { ratio: "1:1", name: "Square 1:1", where: "Instagram and Facebook feed" },
  { ratio: "16:9", name: "Wide 16:9", where: "YouTube, websites, TV screens" },
];
function AdvertSizes({ jobId }: { jobId: string }) {
  const { startResize, showJobResult } = useStore();
  const [info, setInfo] = useState<{ canResize: boolean; sizes: api.AdvertSize[] } | null>(null);
  useEffect(() => {
    let off = false;
    setInfo(null);
    api.getAdvertSizes(jobId).then((r) => { if (!off) setInfo(r); }, () => undefined);
    return () => { off = true; };
  }, [jobId]);
  if (!info || (!info.canResize && info.sizes.length < 2)) return null;
  return (
    <div className="plan-card" style={{ margin: "12px 0" }}>
      <div className="plan-card-header"><span>Every size</span><span className="mono plan-badge">FREE · NOTHING IS FILMED AGAIN</span></div>
      <p className="plan-row-desc" style={{ padding: "8px 14px 0", whiteSpace: "normal" }}>
        The same advert for every app: same scenes, voice, music and brand, fitted to each shape. Nothing is cut off.
      </p>
      <div className="plan-rows">
        {SIZES.map((sz) => {
          const have = info.sizes.find((s) => s.ratio === sz.ratio);
          const showing = have?.jobId === jobId;
          const ready = have?.status === "COMPLETED" && have.resultAssetId;
          return (
            <div key={sz.ratio} className="plan-row" style={{ alignItems: "center", flexWrap: "wrap" }}>
              <div className="plan-row-body" style={{ flex: 1, minWidth: 0 }}>
                <div className="plan-row-name">{sz.name}{showing ? " · showing" : ""}</div>
                <div className="plan-row-desc" style={{ whiteSpace: "normal" }}>{sz.where}</div>
              </div>
              {ready ? (
                <>
                  {!showing && <button className="plan-row-edit" onClick={() => showJobResult(have.jobId, have.resultAssetId!)} aria-label={`Watch the ${sz.name} version`}>watch</button>}
                  <a className="plan-row-edit" style={{ alignSelf: "center" }} href={api.getAssetFileUrl(have.resultAssetId!)} download={`vidora-${sz.ratio.replace(":", "x")}.mp4`} aria-label={`Download the ${sz.name} version`}>download</a>
                </>
              ) : have ? (
                <span className="plan-row-desc">being made…</span>
              ) : info.canResize ? (
                <button className="plan-row-edit" onClick={() => startResize(jobId, sz.ratio)} aria-label={`Make the ${sz.name} version`}>make it · free</button>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function Result() {
  const {
    go,
    realResultUrl,
    realProjectId,
    realJobType,
    realResultExpandedPrompt,
    realResultSeed,
    realPosts,
    realResultJobId,
    exportInFormat,
    startEditProject,
  } = useStore();
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [seedCopied, setSeedCopied] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const watch = (sec: number) => {
    const v = videoRef.current;
    if (!v) return;
    v.scrollIntoView({ behavior: "smooth", block: "center" });
    v.currentTime = sec + 0.05;
    v.play().catch(() => undefined);
  };
  const isAiVideo = realJobType === "TEXT_TO_VIDEO" || realJobType === "IMAGE_TO_VIDEO";

  if (!realResultUrl) {
    return (
      <div className="screen result-screen vup">
        <div className="result-header">
          <div className="result-title">No video yet</div>
          <div className="result-meta">Your finished video shows here, with a download button and ready posts for YouTube, TikTok, Instagram and Facebook.</div>
        </div>
        <Button variant="primary" full onClick={() => go("director")}>Make an advert →</Button>
        <div style={{ height: 10 }} />
        <Button variant="secondary" full onClick={() => go("projects")}>Open my projects</Button>
      </div>
    );
  }

  return (
    <div className="screen result-screen vup">
      <div className="player">
        {realResultUrl ? (
          <>
            <video
              ref={videoRef}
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
      {realResultUrl && realResultJobId && <ReportVideo jobId={realResultJobId} />}

      {realResultUrl && <SaveAccountReminder why="Your video and credits are only on this device right now." />}
      {realResultUrl && realResultJobId && realJobType === "TEXT_TO_VIDEO" && <AdvertSizes jobId={realResultJobId} />}
      {realResultUrl && realResultJobId && realJobType === "TEXT_TO_VIDEO" && <RefilmScenes jobId={realResultJobId} onWatch={watch} />}

      {realResultUrl && realPosts && <ReadyPosts posts={realPosts} />}
      {realResultUrl && realResultJobId && <AutoPostCard jobId={realResultJobId} posts={realPosts ?? null} />}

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
      ) : null}
    </div>
  );
}
