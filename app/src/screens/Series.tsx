import { inPlayApp } from "../lib/storeMode";
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { useStore } from "../lib/store";
import { Button, Chip } from "../components/ui";
import * as api from "../lib/api";

// VIDORA Series: short drama episodes (up to 2 minutes) with the same characters in every part, written to grow a
// TikTok, Facebook or YouTube page: a hook in the first seconds, subtitles, a cliffhanger and "Follow for Part N".

const field: CSSProperties = {
  width: "100%", background: "var(--surface-raise, rgba(255,255,255,.04))", border: "1px solid var(--border, rgba(255,255,255,.08))",
  borderRadius: 11, color: "inherit", font: "inherit", padding: "8px 10px", boxSizing: "border-box",
};
const warn: CSSProperties = { color: "var(--warn, #F5B83D)" };
const bad: CSSProperties = { color: "var(--danger, #FF6B5B)" };
const LENGTHS = [{ s: 30, label: "30 s" }, { s: 60, label: "1 min" }, { s: 90, label: "1½ min" }, { s: 120, label: "2 min" }];
const SHAPES: { r: api.AdvertRatio; label: string }[] = [{ r: "9:16", label: "Tall · TikTok, Reels, Shorts" }, { r: "16:9", label: "Wide · YouTube, Facebook" }];
const RUNNING = ["QUEUED", "GENERATING", "EXPORTING", "PROCESSING", "RENDERING", "ADDING_AUDIO", "ANALYZING"];
const errText = (x: unknown, fallback: string) => (x instanceof api.ApiError ? x.message : fallback);

function Face({ assetId, size = 56 }: { assetId: string; size?: number }) {
  return <img src={api.getAssetFileUrl(assetId)} alt="" style={{ width: size, height: size, borderRadius: 12, objectFit: "cover", display: "block", flex: "none" }} />;
}

// How to post so the platforms keep the video up (and show it to more people).
function SafeUpload() {
  const [open, setOpen] = useState(false);
  return (
    <div className="plan-card vup">
      <button className="plan-card-header" onClick={() => setOpen(!open)} style={{ all: "unset", cursor: "pointer", display: "flex", justifyContent: "space-between", padding: "10px 14px" }}>
        <span>✅ Post without takedowns, grow followers</span><span>{open ? "▲" : "▼"}</span>
      </button>
      {open && (
        <div className="plan-row-desc" style={{ whiteSpace: "normal", padding: "0 14px 12px", display: "grid", gap: 6 }}>
          <b>Label it as AI (the platforms ask for this; unlabelled AI videos can be removed):</b>
          <span>• TikTok: before posting, More options → turn on <b>AI-generated content</b>.</span>
          <span>• Facebook / Instagram: turn on <b>AI label</b> (“Add AI info”) when posting.</span>
          <span>• YouTube: answer <b>Yes</b> to “Altered or synthetic content”.</span>
          <span>VIDORA already puts a small “AI-generated” mark on every episode and #AIgenerated in the captions.</span>
          <b>Stay safe:</b>
          <span>• Only use VIDORA music or music you own — other songs get muted or removed.</span>
          <span>• Only use photos of people who agreed. Never real celebrities or other people's characters.</span>
          <span>• Keep it family-friendly: no fighting, weapons, kissing or insults about any tribe or religion.</span>
          <b>Grow followers:</b>
          <span>• Post a new part every day (or every 2 days) at the same time, e.g. 7–9 pm.</span>
          <span>• Use VIDORA's captions: they end on the cliffhanger and “Follow for Part N”.</span>
          <span>• Pin Part 1 on your profile and put all parts in a playlist (TikTok and YouTube have playlists).</span>
          <span>• Answer comments in the first hour; ask viewers who is right — comments push the video to more people.</span>
          <span>• Post the tall version on TikTok, Reels and Shorts; the wide one on YouTube and Facebook.</span>
        </div>
      )}
    </div>
  );
}

export function SeriesStudio() {
  const { startEpisode, setCredits, showJobResult } = useStore();
  const [home, setHome] = useState<api.SeriesHome | null>(null);
  const [err, setErr] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  const load = () => api.ensureAuth().then(api.getSeriesHome).then((h) => { setHome(h); setCredits(h.credits); }, (x) => setErr(errText(x, "Couldn't load your series.")));
  useEffect(() => { void load(); }, []);
  const s = home?.series.find((x) => x.id === openId) ?? null;
  const replace = (ns: api.Series) => setHome((h) => (h ? { ...h, series: h.series.map((x) => (x.id === ns.id ? ns : x)) } : h));

  if (!home) return <div className="screen vup"><p className="plan-row-desc">{err || "Loading…"}</p></div>;
  if (making) return <NewSeries home={home} onCancel={() => setMaking(false)} onMade={(ns) => { setHome({ ...home, series: [ns, ...home.series] }); setMaking(false); setOpenId(ns.id); }} />;
  if (s) return <OneSeries home={home} s={s} onBack={() => setOpenId(null)} onChange={replace} onCredits={(c) => { setCredits(c); setHome((h) => (h ? { ...h, credits: c } : h)); }}
    onDeleted={() => { setHome({ ...home, series: home.series.filter((x) => x.id !== s.id) }); setOpenId(null); }} startEpisode={startEpisode} showJobResult={showJobResult} />;

  return (
    <div className="screen vup" style={{ display: "grid", gap: 12 }}>
      <h1 className="hero-title" style={{ fontSize: 26 }}>Short drama series</h1>
      <p className="hero-sub" style={{ margin: 0 }}>Make a Nollywood-style series in parts of up to 2 minutes. Your characters keep the same face and voice in every scene, and every part ends on a cliffhanger so viewers follow you for the next one.</p>
      {!home.ready && <p className="plan-row-desc" style={warn}>Real AI video isn't switched on yet.</p>}
      <Button variant="primary" onClick={() => setMaking(true)}>＋ Start a new series</Button>
      {home.series.map((x) => (
        <button key={x.id} className="plan-card" onClick={() => setOpenId(x.id)} style={{ textAlign: "left", cursor: "pointer", padding: 12, display: "flex", gap: 12, alignItems: "center", color: "inherit", font: "inherit" }}>
          <div style={{ display: "flex" }}>{x.cast.slice(0, 3).map((c, i) => <div key={c.id} style={{ marginLeft: i ? -14 : 0 }}><Face assetId={c.faceAssetId} size={44} /></div>)}</div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 700 }}>{x.title}</div>
            <div className="plan-row-desc">{x.genre} · {x.cast.length} characters · {x.episodes.length} part{x.episodes.length === 1 ? "" : "s"}</div>
          </div>
        </button>
      ))}
      <SafeUpload />
      {err && <p className="plan-row-desc" style={bad}>{err}</p>}
    </div>
  );
}

function NewSeries({ home, onCancel, onMade }: { home: api.SeriesHome; onCancel: () => void; onMade: (s: api.Series) => void }) {
  const [title, setTitle] = useState("");
  const [premise, setPremise] = useState("");
  const [genre, setGenre] = useState(home.genres[0] ?? "Family drama");
  const [ratio, setRatio] = useState<api.AdvertRatio>("9:16");
  const [language, setLanguage] = useState<api.LangId>("en");
  const [handle, setHandle] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const make = async () => {
    setBusy(true); setErr("");
    try { onMade(await api.createSeries({ title, premise, genre, language, ratio, handle })); } catch (x) { setErr(errText(x, "Couldn't create the series.")); } finally { setBusy(false); }
  };
  return (
    <div className="screen vup" style={{ display: "grid", gap: 10 }}>
      <button className="link-btn" style={{ justifySelf: "start" }} onClick={onCancel}>← My series</button>
      <h1 className="hero-title" style={{ fontSize: 24 }}>New series</h1>
      <input style={{ ...field, fontWeight: 600 }} value={title} maxLength={40} placeholder="Series name, e.g. The Office Wahala" onChange={(e) => setTitle(e.target.value)} aria-label="Series name" />
      <textarea className="prompt-textarea" style={{ ...field, minHeight: 90 }} value={premise} maxLength={1500} onChange={(e) => setPremise(e.target.value)} rows={4}
        placeholder="What is it about? e.g. Jude runs a small tech company in Lagos. His staff keep fighting over a missing client payment, and someone in the office is hiding a big secret."
        aria-label="What the series is about" />
      <div className="section-label" style={{ margin: 0 }}>Kind of story</div>
      <div className="answer-chips" style={{ marginLeft: 0 }}>{home.genres.map((g) => <Chip key={g} selected={genre === g} onClick={() => setGenre(g)}>{g}</Chip>)}</div>
      <div className="section-label" style={{ margin: 0 }}>Shape</div>
      <div className="answer-chips" style={{ marginLeft: 0 }}>{SHAPES.map((x) => <Chip key={x.r} selected={ratio === x.r} onClick={() => setRatio(x.r)}>{x.label}</Chip>)}</div>
      <span className="plan-row-desc">You can make the other shape of any episode for free afterwards.</span>
      <div className="section-label" style={{ margin: 0 }}>Language</div>
      <div className="answer-chips" style={{ marginLeft: 0 }}>{api.LANGUAGES.map((l) => <Chip key={l.id} selected={language === l.id} onClick={() => setLanguage(l.id)}>{l.label}</Chip>)}</div>
      <input style={field} value={handle} maxLength={40} placeholder="Your page name for the end card, e.g. @royalmancloud (optional)" onChange={(e) => setHandle(e.target.value)} aria-label="Your page name" />
      {err && <p className="plan-row-desc" style={bad}>{err}</p>}
      <Button variant="primary" onClick={make} disabled={busy || title.trim().length < 2 || premise.trim().length < 10}>{busy ? "Creating…" : "Create series →"}</Button>
    </div>
  );
}

function OneSeries({ home, s, onBack, onChange, onCredits, onDeleted, startEpisode, showJobResult }: {
  home: api.SeriesHome; s: api.Series; onBack: () => void; onChange: (s: api.Series) => void; onCredits: (c: number) => void; onDeleted: () => void;
  startEpisode: (id: string, input: api.EpisodeRenderInput) => Promise<void>; showJobResult: (jobId: string, assetId: string) => void;
}) {
  const [eps, setEps] = useState<api.EpisodeState[]>([]);
  const [adding, setAdding] = useState(false);
  const [err, setErr] = useState("");
  const [busyCast, setBusyCast] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const [idea, setIdea] = useState("");
  const [seconds, setSeconds] = useState(60);
  const [plan, setPlan] = useState<{ plan: api.EpisodePlan; part: number } | null>(null);
  const loadEps = () => api.getEpisodes(s.id).then(setEps, () => {});
  useEffect(() => { void loadEps(); }, [s.id, s.episodes.length]);
  useEffect(() => {
    if (!eps.some((e) => RUNNING.includes(e.status))) return;
    const t = setInterval(loadEps, 10000);
    return () => clearInterval(t);
  }, [eps]);
  const nextPart = Math.max(0, ...s.episodes.map((e) => e.n)) + 1;
  const voiceLabel = (v: string) => home.voices.find((x) => x.id === v)?.label ?? v;

  const newFace = async (c: api.CastMember) => {
    setBusyCast(c.id); setErr("");
    try { const r = await api.updateCast(s.id, c.id, { newFace: true }); onChange(r.series); onCredits(r.credits); } catch (x) { setErr(errText(x, "Couldn't make a new face.")); } finally { setBusyCast(null); }
  };
  const remove = async (c: api.CastMember) => {
    if (!confirm(`Remove ${c.name} from the series?`)) return;
    try { onChange(await api.removeCast(s.id, c.id)); } catch (x) { setErr(errText(x, "Couldn't remove the character.")); }
  };
  const write = async () => {
    setWriting(true); setErr("");
    try { const r = await api.planEpisode(s.id, { idea, seconds, part: nextPart }); setPlan({ plan: r.plan, part: r.part }); } catch (x) { setErr(errText(x, "Couldn't write the episode. Please try again.")); } finally { setWriting(false); }
  };
  const del = async () => {
    if (!confirm(`Delete the series “${s.title}”? Its finished episodes stay in My projects.`)) return;
    try { await api.deleteSeries(s.id); onDeleted(); } catch (x) { setErr(errText(x, "Couldn't delete the series.")); }
  };

  if (plan) return <EpisodeEditor home={home} s={s} part={plan.part} initial={plan.plan} onBack={() => setPlan(null)} startEpisode={startEpisode} />;
  if (adding) return <AddCharacter home={home} s={s} onCancel={() => setAdding(false)} onAdded={(ns, c) => { onChange(ns); onCredits(c); setAdding(false); }} />;

  return (
    <div className="screen vup" style={{ display: "grid", gap: 12 }}>
      <button className="link-btn" style={{ justifySelf: "start" }} onClick={onBack}>← My series</button>
      <div>
        <h1 className="hero-title" style={{ fontSize: 24, margin: 0 }}>{s.title}</h1>
        <p className="plan-row-desc" style={{ whiteSpace: "normal" }}>{s.genre} · {s.ratio === "9:16" ? "Tall" : s.ratio === "16:9" ? "Wide" : "Square"} · {s.premise}</p>
      </div>

      <div className="section-label" style={{ margin: 0 }}>Characters ({s.cast.length}/6)</div>
      {s.cast.map((c) => (
        <div key={c.id} className="plan-card" style={{ padding: 10, display: "flex", gap: 10, alignItems: "center" }}>
          <Face assetId={c.faceAssetId} />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontWeight: 700 }}>{c.name} <span className="plan-row-desc">· {c.role}</span></div>
            <div className="plan-row-desc">🎤 {voiceLabel(c.voice)} · {c.real ? "real photo" : "AI face"}</div>
            <div style={{ display: "flex", gap: 12 }}>
              {!c.real && <button className="link-btn" disabled={busyCast === c.id} onClick={() => newFace(c)}>{busyCast === c.id ? "Making a face… (up to a minute)" : `New face (${home.prices.face} credits)`}</button>}
              <button className="link-btn" onClick={() => remove(c)}>Remove</button>
            </div>
          </div>
        </div>
      ))}
      {s.cast.length < 6 && <Button variant={s.cast.length ? "secondary" : "primary"} onClick={() => setAdding(true)}>＋ Add a character</Button>}

      {s.cast.length > 0 && (
        <div className="plan-card" style={{ padding: 12, display: "grid", gap: 8 }}>
          <div style={{ fontWeight: 700 }}>Write Part {nextPart}</div>
          <textarea className="prompt-textarea" style={{ ...field, minHeight: 70 }} value={idea} maxLength={1500} onChange={(e) => setIdea(e.target.value)} rows={3}
            placeholder={nextPart === 1 ? "What happens in Part 1? (optional — leave it empty and VIDORA writes a strong opening)" : "What happens next? (optional — leave it empty and VIDORA continues from the cliffhanger)"}
            aria-label="What happens in this part" />
          <div className="answer-chips" style={{ marginLeft: 0 }}>{LENGTHS.map((l) => <Chip key={l.s} selected={seconds === l.s} onClick={() => setSeconds(l.s)}>{l.label}</Chip>)}</div>
          <Button variant="primary" onClick={write} disabled={writing}>{writing ? "Writing the episode…" : `Write Part ${nextPart} →`}</Button>
          <span className="plan-row-desc">You can change every scene before filming. Nothing is charged until you film.</span>
        </div>
      )}

      {eps.length > 0 && <div className="section-label" style={{ margin: 0 }}>Episodes</div>}
      {[...eps].reverse().map((e) => (
        <div key={e.n} className="plan-card" style={{ padding: 10, display: "grid", gap: 4 }}>
          <div style={{ fontWeight: 700 }}>{e.title}</div>
          <div className="plan-row-desc" style={{ whiteSpace: "normal" }}>
            {e.status === "COMPLETED" ? `✓ ${e.message || "Done"}` : e.status === "FAILED" ? `✕ ${e.message || "Couldn't be made — credits given back"}` : RUNNING.includes(e.status) ? `Filming… ${e.progress}% · ${e.message}` : e.status}
          </div>
          {e.status === "COMPLETED" && e.resultAssetId && e.jobId && <Button variant="secondary" onClick={() => showJobResult(e.jobId!, e.resultAssetId!)}>▶ Watch, download and post</Button>}
        </div>
      ))}

      <SafeUpload />
      {err && <p className="plan-row-desc" style={bad}>{err}</p>}
      <button className="link-btn" style={{ justifySelf: "start", ...bad }} onClick={del}>Delete this series</button>
    </div>
  );
}

function AddCharacter({ home, s, onCancel, onAdded }: { home: api.SeriesHome; s: api.Series; onCancel: () => void; onAdded: (s: api.Series, credits: number) => void }) {
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [look, setLook] = useState("");
  const [voice, setVoice] = useState<api.CastVoiceId>("man-deep");
  const [source, setSource] = useState<"ai" | "photo">("ai");
  const [photo, setPhoto] = useState<api.UploadedAsset | null>(null);
  const [photos, setPhotos] = useState<api.UploadedAsset[] | null>(null);
  const [consent, setConsent] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => { if (source === "photo" && !photos) api.listLibrary({ kind: "IMAGE" }).then((a) => setPhotos(a.filter((x) => !/thumbnail/i.test(x.filename)).slice(0, 24)), () => setPhotos([])); }, [source]);
  const upload = async (f?: File) => {
    if (!f) return;
    setUploading(true); setErr("");
    try { const a = await api.uploadAsset(f); setPhoto(a); setPhotos((p) => [a, ...(p ?? [])]); } catch (x) { setErr(errText(x, "Couldn't upload the photo.")); } finally { setUploading(false); }
  };
  const save = async () => {
    setBusy(true); setErr("");
    try {
      const r = await api.addCast(s.id, { name, role, look, voice, ...(source === "photo" && photo ? { photoAssetId: photo.id, consent } : {}) });
      onAdded(r.series, r.credits);
    } catch (x) { setErr(errText(x, "Couldn't add the character.")); } finally { setBusy(false); }
  };
  const ok = name.trim().length >= 2 && role.trim().length >= 2 && look.trim().length >= 5 && (source === "ai" || (!!photo && consent));
  return (
    <div className="screen vup" style={{ display: "grid", gap: 10 }}>
      <button className="link-btn" style={{ justifySelf: "start" }} onClick={onCancel}>← {s.title}</button>
      <h1 className="hero-title" style={{ fontSize: 24 }}>Add a character</h1>
      <input style={{ ...field, fontWeight: 600 }} value={name} maxLength={30} placeholder="Name, e.g. Mr Jude" onChange={(e) => setName(e.target.value)} aria-label="Character name" />
      <input style={field} value={role} maxLength={80} placeholder="Who they are, e.g. the calm boss who fixes everything" onChange={(e) => setRole(e.target.value)} aria-label="Who they are" />
      <textarea className="prompt-textarea" style={{ ...field, minHeight: 64 }} value={look} maxLength={300} onChange={(e) => setLook(e.target.value)} rows={2}
        placeholder="How they look: e.g. a Black Nigerian man about 40, short hair and neat beard, smart blue shirt" aria-label="How they look" />
      <div className="section-label" style={{ margin: 0 }}>Voice</div>
      <div className="answer-chips" style={{ marginLeft: 0 }}>{home.voices.map((v) => <Chip key={v.id} selected={voice === v.id} onClick={() => setVoice(v.id)}>{v.label}</Chip>)}</div>
      <div className="section-label" style={{ margin: 0 }}>Face</div>
      <div className="answer-chips" style={{ marginLeft: 0 }}>
        <Chip selected={source === "ai"} onClick={() => setSource("ai")}>✨ AI-made face ({home.prices.face} credits)</Chip>
        <Chip selected={source === "photo"} onClick={() => setSource("photo")}>📷 A real photo</Chip>
      </div>
      {source === "ai" && <span className="plan-row-desc" style={{ whiteSpace: "normal" }}>VIDORA makes a face from the description above. You can ask for a new face later if you don't like it.</span>}
      {source === "photo" && (
        <div style={{ display: "grid", gap: 8 }}>
          <span className="plan-row-desc" style={{ whiteSpace: "normal" }}>A clear, front-facing photo of one person, well lit, nothing covering the face.</span>
          <input type="file" accept="image/jpeg,image/png,image/webp" disabled={uploading} onChange={(e) => upload(e.target.files?.[0])} aria-label="Upload a photo" />
          {uploading && <span className="plan-row-desc">Uploading…</span>}
          {photos && photos.length > 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              {photos.map((a) => (
                <button key={a.id} onClick={() => setPhoto(a)} aria-label={`Use ${a.filename}`}
                  style={{ padding: 0, border: photo?.id === a.id ? "2px solid var(--accent, #7C5CFF)" : "1px solid var(--border, rgba(255,255,255,.1))", borderRadius: 10, background: "none", cursor: "pointer", overflow: "hidden", width: 64, height: 64 }}>
                  <img src={api.getAssetFileUrl(a.id)} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
                </button>
              ))}
            </div>
          )}
          <label className="plan-row-desc" style={{ display: "flex", gap: 8, alignItems: "flex-start", whiteSpace: "normal" }}>
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            This photo is me, or someone who agreed to act in my series. (Never use photos of celebrities or people who didn't agree.)
          </label>
        </div>
      )}
      {err && <p className="plan-row-desc" style={bad}>{err}</p>}
      <Button variant="primary" onClick={save} disabled={busy || !ok}>{busy ? (source === "ai" ? "Making the face… (up to a minute)" : "Saving…") : "Add character"}</Button>
    </div>
  );
}

// Picture drama (the same rule as the server's lib/series.ts): a scene with characters gets a picture with their
// faces; the second of two scenes in a row with the same characters shares the first one's picture; a scene with
// none of them gets a cheap plain picture.
function pictureKinds(scenes: api.SeriesScene[], known: Set<string>): api.PictureKind[] {
  const key = (x: api.SeriesScene) => [...new Set([...(x.voice.trim() && !x.offCamera && x.speaker && known.has(x.speaker) ? [x.speaker] : []), ...x.cast])].filter((id) => known.has(id)).slice(0, 3).sort().join(",");
  const kinds: api.PictureKind[] = [];
  scenes.forEach((x, i) => { const k = key(x); kinds.push(!k ? "plain" : i > 0 && kinds[i - 1] === "cast" && key(scenes[i - 1]) === k ? "reuse" : "cast"); });
  return kinds;
}
const PICTURE_DEFAULT: Record<api.PictureKind, number> = { cast: 4, plain: 1, reuse: 0 };

function EpisodeEditor({ home, s, part, initial, onBack, startEpisode }: {
  home: api.SeriesHome; s: api.Series; part: number; initial: api.EpisodePlan; onBack: () => void;
  startEpisode: (id: string, input: api.EpisodeRenderInput) => Promise<void>;
}) {
  const [title, setTitle] = useState(initial.title);
  const [scenes, setScenes] = useState<api.SeriesScene[]>(initial.scenes);
  const [quality, setQuality] = useState<"480p" | "720p">("480p");
  const [pictures, setPictures] = useState(true);
  const [err, setErr] = useState("");
  const setScene = (i: number, patch: Partial<api.SeriesScene>) => setScenes((all) => all.map((x, k) => (k === i ? { ...x, ...patch } : x)));
  const extras = initial.extras ?? [];
  const nameOf = (id: string) => s.cast.find((c) => c.id === id)?.name ?? extras.find((e) => e.id === id)?.name ?? "";
  const onCamera = (x: api.SeriesScene) => !!x.speaker && !!x.voice.trim() && !x.offCamera;
  const kinds = useMemo(() => pictureKinds(scenes, new Set(s.cast.map((c) => c.id))), [scenes, s.cast]);
  const pictureCost = home.prices.picture ?? PICTURE_DEFAULT;
  const priceAt = (x: api.SeriesScene, i: number) => pictures ? pictureCost[kinds[i]] : onCamera(x) ? home.prices.talk[quality] : x.cast.length ? home.prices.cast[quality] : home.prices.plain[quality];
  const total = useMemo(() => scenes.reduce((sum, x, i) => sum + priceAt(x, i), 0), [scenes, quality, pictures, kinds]);
  const usedExtras = extras.filter((e) => scenes.some((x) => x.extra === e.id && x.voice.trim()));
  // Before paying: say so when one face would fill most of the video, or when people in the story aren't characters.
  const sameFace = useMemo(() => {
    if (scenes.length < 3) return null;
    const top = s.cast.map((c) => ({ c, inShot: scenes.filter((x) => x.cast.includes(c.id)).length, talking: scenes.filter((x) => x.speaker === c.id && onCamera(x)).length }))
      .sort((a, b) => b.inShot - a.inShot)[0];
    return top && (top.inShot > scenes.length * 0.6 || top.talking > Math.ceil(scenes.length / 2)) ? top : null;
  }, [scenes, s.cast]);
  const film = () => {
    if (scenes.some((x) => x.shot.trim().length < 10)) { setErr("Describe every scene in a few words."); return; }
    if (total > home.credits) { setErr(`This part needs ${total} credits and you have ${home.credits}. ${pictures ? (inPlayApp ? "Make it shorter." : "Buy credits, or make it shorter.") : inPlayApp ? "Use 480p, or make it shorter." : "Buy credits, use 480p, or make it shorter."}`); return; }
    void startEpisode(s.id, { part, title, summary: initial.summary, scenes, extras: usedExtras, resolution: quality, narrator: "deep", posts: initial.posts, ...(pictures ? { pictures: true } : {}) });
  };
  return (
    <div className="screen vup" style={{ display: "grid", gap: 10 }}>
      <button className="link-btn" style={{ justifySelf: "start" }} onClick={onBack}>← {s.title}</button>
      <div className="plan-card-header" style={{ display: "flex", justifyContent: "space-between" }}><span>Part {part}</span><span className="mono plan-badge">{initial.by === "gemini" ? "AI SCRIPT" : "DRAFT — write the lines"}</span></div>
      <input style={{ ...field, fontWeight: 600 }} value={title} maxLength={100} onChange={(e) => setTitle(e.target.value)} aria-label="Episode title" />
      {initial.summary && <p className="plan-row-desc" style={{ whiteSpace: "normal", margin: 0 }}>{initial.summary}</p>}
      <div className="answer-chips" style={{ marginLeft: 0 }} role="group" aria-label="How it's made">
        <Chip selected={pictures} onClick={() => setPictures(true)}>🖼 Picture drama · cheaper</Chip>
        <Chip selected={!pictures} onClick={() => setPictures(false)}>🎬 Real AI video</Chip>
      </div>
      <span className="plan-row-desc" style={{ whiteSpace: "normal" }}>{pictures
        ? "Each scene is a picture of your characters with a slow camera move, and every line is heard in their own voice. Their lips don't move. Two scenes in a row with the same people share one picture, for free."
        : "Each scene is filmed as real AI video, and characters can say their lines on camera with their lips moving."}</span>
      {scenes.map((x, i) => (
        <div key={i} className="plan-card" style={{ padding: 10, display: "grid", gap: 6 }}>
          <div className="plan-row-desc" style={{ display: "flex", justifyContent: "space-between" }}>
            <b>{i === 0 ? "Scene 1 · the hook" : i === scenes.length - 1 ? `Scene ${i + 1} · the cliffhanger` : `Scene ${i + 1}`}</b><span>{pictures && kinds[i] === "reuse" ? "same picture · free" : `${priceAt(x, i)} credit${priceAt(x, i) === 1 ? "" : "s"}`}</span>
          </div>
          <div className="answer-chips" style={{ marginLeft: 0 }} role="group" aria-label="Who speaks">
            <Chip selected={!x.speaker && !x.extra} onClick={() => setScene(i, { speaker: "", extra: "" })}>No one speaks</Chip>
            {s.cast.map((c) => <Chip key={c.id} selected={x.speaker === c.id} onClick={() => setScene(i, { speaker: c.id, extra: "", cast: [...new Set([c.id, ...x.cast])].slice(0, 3) })}>🎤 {c.name}</Chip>)}
            {extras.map((e) => <Chip key={e.id} selected={x.extra === e.id} onClick={() => setScene(i, { speaker: "", extra: e.id, offCamera: false })}>🎤 {e.name} (heard)</Chip>)}
          </div>
          {x.speaker && !pictures && (
            <div className="answer-chips" style={{ marginLeft: 0 }} role="group" aria-label="How the line is shown">
              <Chip selected={!x.offCamera} onClick={() => setScene(i, { offCamera: false })}>On camera (lips move)</Chip>
              <Chip selected={!!x.offCamera} onClick={() => setScene(i, { offCamera: true })}>Heard over the shot</Chip>
            </div>
          )}
          {(x.speaker || x.extra) && (
            <>
              <input style={field} value={x.voice} maxLength={120} placeholder={`What ${nameOf(x.speaker || x.extra || "")} says (at most about 9 words)`}
                onChange={(e) => setScene(i, { voice: e.target.value, caption: e.target.value.slice(0, 60) })} aria-label={`Scene ${i + 1} line`} />
              {x.voice.trim().split(/\s+/).length > 12 && <span className="plan-row-desc" style={warn}>Long lines get cut — keep it under about 10 words.</span>}
              <input style={field} value={x.mood} maxLength={40} placeholder="How it's said, e.g. angry, whispering" onChange={(e) => setScene(i, { mood: e.target.value })} aria-label={`Scene ${i + 1} mood`} />
            </>
          )}
          <div className="answer-chips" style={{ marginLeft: 0 }} role="group" aria-label="Who is in the shot">
            {s.cast.map((c) => {
              const inShot = x.cast.includes(c.id);
              return <Chip key={c.id} selected={inShot} onClick={() => setScene(i, { cast: inShot ? x.cast.filter((id) => id !== c.id || id === x.speaker) : [...x.cast, c.id].slice(0, 3) })}>{inShot ? "✓ " : ""}{c.name} in shot</Chip>;
            })}
          </div>
          <textarea style={{ ...field, minHeight: 60 }} value={x.shot} maxLength={900} rows={3} onChange={(e) => setScene(i, { shot: e.target.value })} aria-label={`Scene ${i + 1} picture`} />
        </div>
      ))}
      {!pictures && <div className="answer-chips" style={{ marginLeft: 0 }}>
        <Chip selected={quality === "480p"} onClick={() => setQuality("480p")}>480p · test</Chip>
        <Chip selected={quality === "720p"} onClick={() => setQuality("720p")}>720p · sharper</Chip>
      </div>}
      {usedExtras.length > 0 && (
        <p className="plan-row-desc" style={{ ...warn, whiteSpace: "normal", margin: 0 }}>
          {usedExtras.map((e) => e.name).join(" and ")} {usedExtras.length === 1 ? "isn't one of your characters" : "aren't your characters"}, so {usedExtras.length === 1 ? "they are" : "they're"} filmed
          from a description and the lines are heard over the picture. To show a face speaking, add them as a character first.
        </p>
      )}
      {sameFace && !pictures && (
        <p className="plan-row-desc" style={{ ...warn, whiteSpace: "normal", margin: 0 }}>
          ⚠ {sameFace.c.name} is in {sameFace.inShot} of {scenes.length} scenes{sameFace.talking ? `, talking on camera in ${sameFace.talking}` : ""}. With one face in most
          scenes the video can look the same all the way through. Set some scenes to "No one speaks" or "Heard over the shot", or add the other people in your story as characters.
        </p>
      )}
      <span className="plan-row-desc"><b className="mono">{total}</b> credits for {scenes.length} scenes · you have <b className="mono">{home.credits}</b>. Scenes that can't be filmed aren't charged.</span>
      {err && <p className="plan-row-desc" style={bad}>{err}</p>}
      <Button variant="primary" onClick={film} disabled={!home.ready}>🎬 Film Part {part}</Button>
      <span className="plan-row-desc" style={{ whiteSpace: "normal" }}>It takes about {pictures ? "5–15" : "10–25"} minutes. You'll get an email when it's ready, with captions and hashtags for TikTok, Facebook and YouTube.</span>
    </div>
  );
}
