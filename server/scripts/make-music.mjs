// Makes VIDORA's own background music: original tracks written by this code, so they are owned outright and free to
// use in any advert (no licence, no copyright claims). Run: node scripts/make-music.mjs  (needs the bundled ffmpeg)
// Output: assets/music/<id>.mp3 and assets/music/catalog.json. The same input always gives the same tracks.
import { writeFileSync, mkdirSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const FFMPEG = require("@ffmpeg-installer/ffmpeg").path;
const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "assets", "music");
const SR = 44100;
const SECONDS = 126;

const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
const seedOf = (str) => [...str].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);

// ---------- instruments: each returns a mono Float32Array ----------
function kick(len = 0.32) { const n = Math.floor(len * SR), b = new Float32Array(n); let ph = 0;
  for (let i = 0; i < n; i++) { const t = i / SR; const f = 44 + 100 * Math.exp(-t * 32); ph += (2 * Math.PI * f) / SR; b[i] = Math.sin(ph) * Math.exp(-t * 7.5) + (i < 60 ? (1 - i / 60) * 0.25 : 0); } return b; }
function noiseHit(len, decay, hp, lp, r) { const n = Math.floor(len * SR), b = new Float32Array(n); let l1 = 0, l2 = 0;
  const ah = Math.exp(-2 * Math.PI * hp / SR), al = 1 - Math.exp(-2 * Math.PI * lp / SR);
  for (let i = 0; i < n; i++) { const x = r() * 2 - 1; l1 = ah * l1 + (1 - ah) * x; const h = x - l1; l2 += al * (h - l2); b[i] = l2 * Math.exp(-(i / SR) * decay); } return b; }
function snare(r) { const nz = noiseHit(0.22, 20, 900, 7000, r), b = new Float32Array(nz.length);
  for (let i = 0; i < b.length; i++) { const t = i / SR; b[i] = nz[i] * 0.9 + Math.sin(2 * Math.PI * 185 * t) * Math.exp(-t * 28) * 0.5; } return b; }
function clap(r) { const b = new Float32Array(Math.floor(0.25 * SR));
  for (const off of [0, 0.011, 0.022]) { const h = noiseHit(0.2, off ? 60 : 16, 1000, 5000, r); const o = Math.floor(off * SR); for (let i = 0; i < h.length && i + o < b.length; i++) b[i + o] += h[i] * 0.7; } return b; }
const hat = (r, open = false) => noiseHit(open ? 0.25 : 0.06, open ? 14 : 70, 7000, 16000, r);
const shaker = (r) => noiseHit(0.08, 38, 5000, 12000, r);
function rim() { const n = Math.floor(0.05 * SR), b = new Float32Array(n); for (let i = 0; i < n; i++) { const t = i / SR; b[i] = (Math.sin(2 * Math.PI * 1750 * t) * 0.6 + Math.sin(2 * Math.PI * 520 * t) * 0.4) * Math.exp(-t * 90); } return b; }
function bell(f) { const n = Math.floor(0.4 * SR), b = new Float32Array(n); for (let i = 0; i < n; i++) { const t = i / SR; b[i] = (Math.sin(2 * Math.PI * f * t) + 0.5 * Math.sin(2 * Math.PI * f * 2.76 * t) * Math.exp(-t * 20)) * Math.exp(-t * 11); } return b; }
function tom(f) { const n = Math.floor(0.6 * SR), b = new Float32Array(n); let ph = 0; for (let i = 0; i < n; i++) { const t = i / SR; ph += 2 * Math.PI * f * (1 + 0.5 * Math.exp(-t * 20)) / SR; b[i] = Math.sin(ph) * Math.exp(-t * 6); } return b; }
function logDrum(m, len) { const n = Math.floor(len * SR), b = new Float32Array(n), f = hz(m); let ph = 0;
  for (let i = 0; i < n; i++) { const t = i / SR; ph += 2 * Math.PI * f * (1 + 0.6 * Math.exp(-t * 45)) / SR; b[i] = (Math.sin(ph) + 0.25 * Math.sin(2 * ph)) * Math.exp(-t * 4.5); } return b; }
function bass(m, len, drive = 1.4) { const n = Math.floor(len * SR), b = new Float32Array(n), f = hz(m);
  for (let i = 0; i < n; i++) { const t = i / SR; const env = Math.min(1, t * 200) * Math.min(1, (len - t) * 30) * (0.75 + 0.25 * Math.exp(-t * 6));
    b[i] = Math.tanh(drive * (Math.sin(2 * Math.PI * f * t) + 0.18 * Math.sin(4 * Math.PI * f * t))) * env; } return b; }
function pluck(m, len, r, bright = 0.5) { // Karplus-Strong string: guitar, kora-like plucks
  const n = Math.floor(len * SR), b = new Float32Array(n), p = Math.max(2, Math.round(SR / hz(m))), d = new Float32Array(p);
  let lp = 0; for (let i = 0; i < p; i++) { const x = r() * 2 - 1; lp += (0.3 + bright * 0.6) * (x - lp); d[i] = lp; }
  const k = 0.996 - (1 - bright) * 0.004; let j = 0;
  for (let i = 0; i < n; i++) { const a = d[j], c = d[(j + 1) % p]; const v = (a + c) * 0.5 * k; d[j] = v; b[i] = a * Math.min(1, (len - i / SR) * 25); j = (j + 1) % p; } return b; }
function keys(m, len, soft = 1) { // electric-piano-ish: partials with their own decay, gentle tremolo
  const n = Math.floor(len * SR), b = new Float32Array(n), f = hz(m);
  for (let i = 0; i < n; i++) { const t = i / SR; const env = Math.min(1, t * 400) * Math.min(1, (len - t) * 20);
    b[i] = env * (Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 1.6) + 0.35 * Math.sin(4 * Math.PI * f * t) * Math.exp(-t * 3.5) * soft + 0.12 * Math.sin(6 * Math.PI * f * t) * Math.exp(-t * 7) * soft) * (1 + 0.05 * Math.sin(2 * Math.PI * 4.5 * t)); } return b; }
function pad(notes, len, cutoff = 1400, r) { const n = Math.floor(len * SR), b = new Float32Array(n);
  const voices = notes.flatMap((m) => [-0.08, 0, 0.09].map((det) => ({ f: hz(m) * Math.pow(2, det / 12), ph: r() }))); const a = 1 - Math.exp(-2 * Math.PI * cutoff / SR); let l1 = 0, l2 = 0;
  for (let i = 0; i < n; i++) { const t = i / SR; let s = 0; for (const v of voices) { v.ph += v.f / SR; s += (v.ph % 1) * 2 - 1; }
    l1 += a * (s / voices.length - l1); l2 += a * (l1 - l2); b[i] = l2 * Math.min(1, t / 0.5) * Math.min(1, (len - t) / 0.6); } return b; }
function lead(m, len) { const n = Math.floor(len * SR), b = new Float32Array(n), f = hz(m);
  for (let i = 0; i < n; i++) { const t = i / SR; const vib = 1 + 0.004 * Math.sin(2 * Math.PI * 5.5 * t) * Math.min(1, t * 3);
    const env = Math.min(1, t * 60) * Math.min(1, (len - t) * 18) * (0.7 + 0.3 * Math.exp(-t * 4)); const ph = 2 * Math.PI * f * vib * t;
    b[i] = env * (Math.sin(ph) + 0.3 * Math.sin(2 * ph) + 0.1 * Math.sin(3 * ph)); } return b; }

// ---------- mixing ----------
class Bus { constructor(n) { this.l = new Float32Array(n); this.r = new Float32Array(n); }
  add(buf, at, gain = 1, pan = 0) { const o = Math.floor(at * SR), gl = gain * Math.cos((pan + 1) * Math.PI / 4) * 1.414, gr = gain * Math.sin((pan + 1) * Math.PI / 4) * 1.414;
    for (let i = 0; i < buf.length && o + i < this.l.length; i++) { if (o + i < 0) continue; this.l[o + i] += buf[i] * gl; this.r[o + i] += buf[i] * gr; } } }
function reverb(bus, mix = 0.25) { // Schroeder: 4 combs + 2 allpasses per side
  const out = new Bus(bus.l.length);
  for (const [src, dst, sp] of [[bus.l, out.l, 0], [bus.r, out.r, 23]]) {
    const combs = [1116, 1188, 1277, 1356].map((d) => ({ b: new Float32Array(d + sp), i: 0, lp: 0 })); const aps = [556, 441].map((d) => ({ b: new Float32Array(d + sp), i: 0 }));
    for (let n = 0; n < src.length; n++) { const x = src[n] * 0.015; let s = 0;
      for (const c of combs) { const y = c.b[c.i]; c.lp = y * 0.6 + c.lp * 0.4; c.b[c.i] = x + c.lp * 0.8; c.i = (c.i + 1) % c.b.length; s += y; }
      for (const a of aps) { const y = a.b[a.i]; const v = s + y * 0.5; a.b[a.i] = v; s = y - v * 0.5; a.i = (a.i + 1) % a.b.length; }
      dst[n] = src[n] + s * mix * 3; } }
  return out; }

// ---------- songs ----------
const STEP = (bpm) => 60 / bpm / 4;
function song(spec) {
  const r = rng(seedOf(spec.id)); const N = SECONDS * SR; const bar = STEP(spec.bpm) * 16;
  const drums = new Bus(N), low = new Bus(N), music = new Bus(N), padBus = new Bus(N);
  const bars = Math.floor((SECONDS - 3) / bar); const kickTimes = [];
  const scale = spec.minor ? [0, 3, 5, 7, 10] : [0, 2, 4, 7, 9];
  let motif = null;
  for (let b = 0; b < bars; b++) {
    const t0 = b * bar, chord = spec.chords[b % spec.chords.length], root = chord[0];
    const sec = b < 4 ? "intro" : b >= bars - 4 ? "outro" : Math.floor((b - 4) / 8) % 3 === 2 ? "break" : "full";
    const on = (part) => (spec.parts[part] ?? []).includes(sec);
    if (on("pad")) padBus.add(pad(chord.slice(1).map((m) => m + 12), bar + 0.4, spec.padCut ?? 1400, r), t0, spec.padGain ?? 0.33);
    for (let s = 0; s < 16; s++) {
      const t = t0 + s * STEP(spec.bpm) + (s % 2 && spec.swing ? STEP(spec.bpm) * spec.swing : 0);
      const hit = (pat) => pat && pat[s % pat.length] === "x";
      if (on("drums")) {
        if (hit(spec.kick)) { drums.add(kick(), t, 0.95); kickTimes.push(t); }
        if (hit(spec.snare)) drums.add(snare(r), t, 0.42, 0.05);
        if (hit(spec.clap)) drums.add(clap(r), t, 0.5, -0.05);
        if (hit(spec.hat)) drums.add(hat(r), t, 0.16 + r() * 0.05, 0.3);
        if (hit(spec.ohat)) drums.add(hat(r, true), t, 0.12, 0.3);
        if (hit(spec.shaker)) drums.add(shaker(r), t, 0.12 + (s % 4 === 2 ? 0.06 : 0), -0.35);
        if (hit(spec.rim)) drums.add(rim(), t, 0.3, -0.2);
        if (hit(spec.bell)) drums.add(bell(s % 8 < 4 ? 880 : 660), t, 0.13, 0.45);
        if (hit(spec.tom)) drums.add(tom(s < 8 ? 110 : 82), t, 0.6);
      }
      if (on("bass") && hit(spec.bassPat)) { const m = root - 12 + (spec.bassOct && s % 8 === 6 ? 12 : 0);
        low.add(spec.logDrum ? logDrum(m, STEP(spec.bpm) * 3) : bass(m, STEP(spec.bpm) * (spec.bassLen ?? 2)), t, spec.bassGain ?? 0.5); }
      if (on("keys")) {
        const tones = chord.slice(1);
        if (spec.keys === "arp" && s % 2 === 0) music.add(keys(tones[(s / 2) % tones.length] + 12 * ((s / 8) | 0), STEP(spec.bpm) * 3), t, 0.2, (s % 4) / 4 - 0.3);
        if (spec.keys === "arp16") music.add(pluck(tones[s % tones.length] + 12, STEP(spec.bpm) * 2, r, 0.7), t, 0.22, s % 2 ? 0.35 : -0.35);
        if (spec.keys === "stab" && hit(spec.stab)) for (const m of tones) music.add(keys(m + 12, STEP(spec.bpm) * 1.6, 0.6), t, 0.12);
        if (spec.keys === "block" && s === 0) for (const m of tones) music.add(keys(m + 12, bar * 0.95), t, 0.13);
        if (spec.keys === "guitar" && hit(spec.stab)) tones.forEach((m, k) => music.add(pluck(m + 12, STEP(spec.bpm) * 2.5, r, 0.6), t + k * 0.008, 0.16, 0.25));
      }
      if (on("lead")) {
        if (s === 0 && b % 4 === 0) { // a new 4-bar phrase: one motif, repeated with small changes
          motif = []; let deg = 2; for (let k = 0; k < 8; k++) { deg = Math.max(0, Math.min(7, deg + [-2, -1, 1, 1, 2, 0][Math.floor(r() * 6)])); motif.push({ step: [0, 3, 6, 8, 10, 12, 14, 15][k], deg, len: [2, 3, 2, 2, 2, 2, 1, 1][k] }); } }
        for (const nt of motif ?? []) if (nt.step === s && !(b % 2 === 1 && nt.step > 12)) {
          const d = nt.deg + (b % 4 === 3 ? -1 : 0), m = spec.leadRoot + scale[((d % 5) + 5) % 5] + 12 * Math.floor(d / 5);
          music.add(spec.leadPluck ? pluck(m, STEP(spec.bpm) * (nt.len + 2), r, 0.8) : lead(m, STEP(spec.bpm) * nt.len), t, spec.leadGain ?? 0.14, 0.1); }
      }
    }
  }
  if (spec.pump) for (const kt of kickTimes) { const o = Math.floor(kt * SR); for (let i = 0; i < SR * 0.3 && o + i < N; i++) { const g = 1 - 0.55 * Math.exp(-(i / SR) * 9); padBus.l[o + i] *= g; padBus.r[o + i] *= g; } }
  const wet = reverb((() => { const m = new Bus(N); for (let i = 0; i < N; i++) { m.l[i] = music.l[i] + padBus.l[i]; m.r[i] = music.r[i] + padBus.r[i]; } return m; })(), spec.verb ?? 0.25);
  const L = new Float32Array(N), R = new Float32Array(N); let peak = 0;
  for (let i = 0; i < N; i++) { L[i] = drums.l[i] + low.l[i] + wet.l[i]; R[i] = drums.r[i] + low.r[i] + wet.r[i]; peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i])); }
  const g = 0.89 / (peak || 1), end = bars * bar + 2.5;
  for (let i = 0; i < N; i++) { const t = i / SR; const f = Math.min(1, t / 0.4) * Math.max(0, Math.min(1, (end - t) / 4)); L[i] = Math.tanh(L[i] * g * 1.15) * f; R[i] = Math.tanh(R[i] * g * 1.15) * f; }
  return { L, R, seconds: Math.ceil(end) };
}
function wav(L, R) { const n = L.length, b = Buffer.alloc(44 + n * 4); b.write("RIFF", 0); b.writeUInt32LE(36 + n * 4, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22);
  b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) { b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, L[i])) * 32767), 44 + i * 4); b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, R[i])) * 32767), 46 + i * 4); } return b; }

const ALL = ["intro", "full", "break", "outro"], MAIN = ["full", "outro"], FULLONLY = ["full"];
// Chords are [root, ...chord tones] as MIDI notes.
const C = { Bbmaj7: [46, 58, 62, 65, 69], Gm7: [43, 55, 58, 62, 65], Cm7: [48, 55, 58, 63, 67], F: [41, 57, 60, 65], Cmaj: [48, 60, 64, 67], G: [43, 55, 59, 62], Am: [45, 57, 60, 64], Fmaj: [41, 53, 57, 60],
  Fmaj7: [41, 57, 60, 64, 65], Em7: [40, 55, 59, 62, 64], Dm7: [38, 53, 57, 60, 62], Cmaj7: [36, 55, 59, 60, 64], Am7: [45, 55, 60, 64, 67], Dm: [38, 53, 57, 62], Bb: [46, 58, 62, 65], C: [36, 55, 60, 64],
  Ebmaj7: [39, 55, 58, 62, 63], Fm7: [41, 56, 60, 63, 65], D: [38, 54, 57, 62], A: [45, 57, 61, 64], Bm: [47, 54, 59, 62], Gmaj: [43, 55, 59, 62] };
const TRACKS = [
  { id: "lagos-sunrise", title: "Lagos Sunrise", mood: "Afrobeats · warm and upbeat", bpm: 104, chords: [C.Bbmaj7, C.Gm7, C.Cm7, C.F], kick: "x..x..x...x..x..", rim: "....x.......x..x", shaker: "xxxxxxxxxxxxxxxx", logDrum: true, bassPat: "x.....x...x.....", keys: "guitar", stab: "..x...x...x.x...", leadRoot: 70, leadPluck: true, parts: { pad: ALL, drums: ["full", "outro"], bass: MAIN, keys: ["intro", "full", "break", "outro"], lead: FULLONLY } },
  { id: "highlife-breeze", title: "Highlife Breeze", mood: "Highlife · friendly and bright", bpm: 112, chords: [C.Cmaj, C.Fmaj, C.G, C.Cmaj], kick: "x.......x.......", rim: "....x..x....x...", bell: "x.x.xx.x.x.xx.x.", shaker: "x.xxx.xxx.xxx.xx", bassPat: "x..x..x.x..x..x.", bassLen: 1.6, keys: "arp16", leadRoot: 72, leadPluck: true, parts: { pad: ["break"], drums: MAIN, bass: MAIN, keys: ALL, lead: FULLONLY } },
  { id: "bright-business", title: "Bright Business", mood: "Corporate · positive and confident", bpm: 120, chords: [C.Cmaj, C.G, C.Am, C.Fmaj], kick: "x...x...x...x...", clap: "....x.......x...", hat: "..x...x...x...x.", bassPat: "x.x.x.x.x.x.x.x.", bassLen: 1.5, keys: "arp", leadRoot: 72, pump: true, parts: { pad: ALL, drums: MAIN, bass: MAIN, keys: ALL, lead: FULLONLY } },
  { id: "calm-morning", title: "Calm Morning", mood: "Calm piano · gentle and clean", bpm: 76, chords: [C.Fmaj7, C.Em7, C.Dm7, C.Cmaj7], keys: "arp", bassPat: "x.......x.......", bassLen: 6, bassGain: 0.35, leadRoot: 72, leadGain: 0.1, verb: 0.4, padGain: 0.25, parts: { pad: ALL, bass: MAIN, keys: ALL, lead: ["full"] } },
  { id: "tech-pulse", title: "Tech Pulse", mood: "Electronic · modern and driving", bpm: 124, minor: true, chords: [C.Am7, C.Fmaj7, C.Cmaj7, C.G], kick: "x...x...x...x...", clap: "....x.......x...", hat: "xxxxxxxxxxxxxxxx", ohat: "..x...x...x...x.", bassPat: "..x...x...x...x.", bassLen: 1.4, keys: "arp16", leadRoot: 69, pump: true, padCut: 2200, parts: { pad: ALL, drums: MAIN, bass: MAIN, keys: ["intro", "full", "outro"], lead: ["break"] } },
  { id: "cinematic-rise", title: "Cinematic Rise", mood: "Cinematic · big and inspiring", bpm: 90, minor: true, chords: [C.Dm, C.Bb, C.Fmaj, C.C], tom: "x.......x.x.....", kick: "x.........x.....", bassPat: "x.......x.......", bassLen: 7, keys: "block", leadRoot: 62, padGain: 0.42, verb: 0.45, parts: { pad: ALL, drums: ["full", "outro"], bass: ALL, keys: ["full", "break"], lead: ["full"] } },
  { id: "lofi-afternoon", title: "Lo-fi Afternoon", mood: "Lo-fi · relaxed and cosy", bpm: 82, swing: 0.28, chords: [C.Ebmaj7, C.Cm7, C.Fm7, C.Bbmaj7], kick: "x......x..x.....", snare: "....x.......x...", hat: "x.x.x.x.x.x.x.x.", bassPat: "x......x..x.....", bassLen: 3, keys: "block", leadRoot: 67, leadGain: 0.09, padCut: 900, parts: { pad: ALL, drums: MAIN, bass: MAIN, keys: ALL, lead: FULLONLY } },
  { id: "happy-market", title: "Happy Market", mood: "Playful · fun and bouncy", bpm: 128, chords: [C.D, C.A, C.Bm, C.Gmaj], kick: "x...x...x...x...", clap: "....x.......x...", shaker: "x.x.x.x.x.x.x.x.", bassPat: "x..x..x.x..x..x.", bassLen: 1.2, bassOct: true, keys: "guitar", stab: "x.x.x.x.x.x.x.x.", leadRoot: 74, leadPluck: true, parts: { pad: ["break"], drums: MAIN, bass: MAIN, keys: ALL, lead: FULLONLY } },
  { id: "luxury-night", title: "Luxury Night", mood: "Deep house · smooth and premium", bpm: 118, minor: true, chords: [C.Am7, C.Dm7, C.Em7, C.Am7], kick: "x...x...x...x...", rim: "..x.....x..x....", ohat: "..x...x...x...x.", bassPat: "..x..x....x..x..", bassLen: 1.8, keys: "stab", stab: "...x.....x...x..", leadRoot: 69, leadGain: 0.08, pump: true, padCut: 1100, parts: { pad: ALL, drums: MAIN, bass: MAIN, keys: MAIN, lead: ["break"] } },
  { id: "inspire", title: "Inspire", mood: "Uplifting · hopeful and warm", bpm: 100, chords: [C.Cmaj, C.Am, C.Fmaj, C.G], kick: "x.......x.x.....", snare: "....x.......x...", hat: "x.x.x.x.x.x.x.x.", bassPat: "x...x...x...x...", bassLen: 3, keys: "arp", leadRoot: 72, verb: 0.35, parts: { pad: ALL, drums: ["full", "outro"], bass: ["full", "break", "outro"], keys: ALL, lead: ["full"] } },
];

mkdirSync(OUT, { recursive: true });
const catalog = [];
for (const t of TRACKS) {
  const started = Date.now();
  const { L, R, seconds } = song(t);
  const tmp = join(OUT, `${t.id}.wav`);
  writeFileSync(tmp, wav(L, R));
  execFileSync(FFMPEG, ["-y", "-loglevel", "error", "-i", tmp, "-t", String(seconds), "-af", "loudnorm=I=-16:TP=-1.5:LRA=11", "-ar", "44100", "-codec:a", "libmp3lame", "-b:a", "160k", join(OUT, `${t.id}.mp3`)]);
  rmSync(tmp);
  catalog.push({ id: t.id, title: t.title, mood: t.mood, bpm: t.bpm, seconds });
  console.log(`${t.title}: ${seconds}s in ${((Date.now() - started) / 1000).toFixed(1)}s`);
}
writeFileSync(join(OUT, "catalog.json"), JSON.stringify({ note: "Original music made by scripts/make-music.mjs for VIDORA. Owned by Royalman Cloud; free for VIDORA users to use in their videos.", tracks: catalog }, null, 2) + "\n");
