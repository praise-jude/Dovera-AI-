import { useState } from "react";
import * as api from "../lib/api";
import { Button, Chip } from "./ui";

// Brand kit editor and summary: logo, colour, business name, website and tagline, saved once for every advert.
const SWATCHES = ["#10C98F", "#0B5FFF", "#7C3AED", "#E11D48", "#F97316", "#F5C400", "#111827", "#FFFFFF"];

const field: React.CSSProperties = {
  width: "100%", background: "var(--surface-raise, rgba(255,255,255,.04))", border: "1px solid var(--border, rgba(255,255,255,.08))",
  borderRadius: 11, color: "inherit", font: "inherit", padding: "8px 10px", boxSizing: "border-box",
};

export function BrandKitEditor({ kit, onSaved, onCancel }: { kit: api.BrandKit | null; onSaved: (k: api.BrandKit) => void; onCancel?: () => void }) {
  const [k, setK] = useState<api.BrandKit>(kit ?? { name: "", website: "", tagline: "", color: "#10C98F" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = (patch: Partial<api.BrandKit>) => setK({ ...k, ...patch });
  const upload = async (f: File | undefined) => {
    if (!f) return;
    if (!/^image\/(png|jpeg|webp)$/.test(f.type)) { setErr("Please choose a PNG, JPG or WebP logo. A PNG with a see-through background looks best."); return; }
    setBusy(true); setErr("");
    try { const a = await api.uploadAsset(f, { category: "OTHER" }); set({ logoAssetId: a.id }); }
    catch (x) { setErr(x instanceof api.ApiError ? x.message : "Couldn't upload the logo. Please try again."); }
    finally { setBusy(false); }
  };
  const save = async () => {
    setBusy(true); setErr("");
    try { onSaved(await api.saveBrand(k)); }
    catch (x) { setErr(x instanceof api.ApiError ? x.message : "Couldn't save your brand kit. Please try again."); }
    finally { setBusy(false); }
  };
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <label className="plan-row-desc">Business name</label>
      <input style={field} value={k.name} maxLength={60} placeholder="e.g. Royalman Cloud" onChange={(e) => set({ name: e.target.value })} aria-label="Business name" />
      <label className="plan-row-desc">Website (shown on the end card)</label>
      <input style={field} value={k.website} maxLength={60} placeholder="e.g. royalmancloud.com" onChange={(e) => set({ website: e.target.value })} aria-label="Website" />
      <label className="plan-row-desc">Tagline (optional, under the website)</label>
      <input style={field} value={k.tagline} maxLength={80} placeholder="e.g. Hosting · Domains · AI tools" onChange={(e) => set({ tagline: e.target.value })} aria-label="Tagline" />
      <label className="plan-row-desc">Brand colour (captions and end card)</label>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        {SWATCHES.map((c) => (
          <button key={c} onClick={() => set({ color: c })} aria-label={`Colour ${c}`}
            style={{ width: 30, height: 30, borderRadius: 99, background: c, cursor: "pointer", border: k.color.toUpperCase() === c ? "3px solid var(--text, #fff)" : "1px solid var(--border, rgba(255,255,255,.2))" }} />
        ))}
        <input type="color" value={k.color} onChange={(e) => set({ color: e.target.value })} aria-label="Pick any colour" style={{ width: 40, height: 32, border: "none", background: "none", padding: 0 }} />
        <span className="mono plan-row-desc">{k.color.toUpperCase()}</span>
      </div>
      <label className="plan-row-desc">Logo (shown small in the corner and big on the end card)</label>
      <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
        {k.logoAssetId && <img src={api.getAssetFileUrl(k.logoAssetId)} alt="Your logo" style={{ height: 44, maxWidth: 110, objectFit: "contain", background: "rgba(255,255,255,.06)", borderRadius: 8, padding: 4 }} />}
        <input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={(e) => upload(e.target.files?.[0])} aria-label="Upload your logo" />
        {k.logoAssetId && <button className="plan-row-edit" onClick={() => set({ logoAssetId: undefined })}>remove</button>}
      </div>
      {err && <span className="plan-row-desc" style={{ color: "var(--danger, #FF6B5B)" }}>{err}</span>}
      <div style={{ display: "flex", gap: 8 }}>
        <Button variant="primary" full disabled={busy || (!k.name.trim() && !k.website.trim())} onClick={save}>{busy ? "Saving…" : "Save brand kit"}</Button>
        {onCancel && <Button variant="secondary" onClick={onCancel}>Cancel</Button>}
      </div>
    </div>
  );
}

// The brand kit line in the Director: on/off, a summary, and Edit.
export function BrandKitPicker({ kit, use, setUse, onKit }: { kit: api.BrandKit | null | undefined; use: boolean; setUse: (v: boolean) => void; onKit: (k: api.BrandKit) => void }) {
  const [editing, setEditing] = useState(false);
  if (kit === undefined) return null;
  if (editing || (!kit && use)) {
    return <BrandKitEditor kit={kit} onSaved={(k) => { onKit(k); setUse(true); setEditing(false); }} onCancel={() => { setEditing(false); if (!kit) setUse(false); }} />;
  }
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <div className="answer-chips" style={{ marginLeft: 0 }}>
        <Chip selected={!use} onClick={() => setUse(false)}>No brand</Chip>
        {kit ? <Chip selected={use} onClick={() => setUse(true)}>My brand kit</Chip> : <Chip onClick={() => setUse(true)}>Set up my brand kit</Chip>}
        {kit && <Chip onClick={() => setEditing(true)}>Edit</Chip>}
      </div>
      {kit && use && (
        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          {kit.logoAssetId && <img src={api.getAssetFileUrl(kit.logoAssetId)} alt="" style={{ height: 34, maxWidth: 90, objectFit: "contain" }} />}
          <span style={{ width: 18, height: 18, borderRadius: 99, background: kit.color, flex: "none", border: "1px solid rgba(255,255,255,.2)" }} />
          <span className="plan-row-desc">{[kit.name, kit.website].filter(Boolean).join(" · ")}</span>
        </div>
      )}
    </div>
  );
}
