"use client";

/**
 * Ecualizador WebAudio de 5 bandas para los <audio> nativos (motor de fondo).
 * Cada elemento se captura UNA vez con MediaElementSource y comparte la misma
 * cadena: fuente → 5 biquads → destino. Al desactivar se reconecta en directo
 * (bypass real, bit-transparente). Los iframes de YouTube no pasan por aquí.
 * Estado persistido en localStorage (onda.eq).
 */

import { getToneShaping, subscribeToneShaping, widthMatrix } from "@/lib/tone-shaping";
import { useSyncExternalStore } from "react";
import { isAndroid, Onda } from "@/lib/native";

export interface EQBandDef {
  freq: number;
  type: BiquadFilterType;
  label: string;
}

export const EQ_BANDS: EQBandDef[] = [
  { freq: 60, type: "lowshelf", label: "60" },
  { freq: 230, type: "peaking", label: "230" },
  { freq: 910, type: "peaking", label: "910" },
  { freq: 3600, type: "peaking", label: "3.6K" },
  { freq: 14000, type: "highshelf", label: "14K" },
];

export const EQ_MIN = -12;
export const EQ_MAX = 12;

export const EQ_PRESETS: Record<string, number[]> = {
  Plano: [0, 0, 0, 0, 0],
  Graves: [6, 4, 1, -1, -2],
  Agudos: [-2, -1, 0, 3, 5],
  Rock: [5, 3, -2, 3, 4],
  Pop: [2, 4, 1, 1, 3],
  Vocal: [-2, -1, 2, 4, 2],
  Electrónica: [5, 2, -1, 2, 5],
  "Hip hop": [6, 3, 0, 1, 2],
  Reggaetón: [5, 3, -1, 2, 3],
  Acústico: [2, 1, 2, 2, 1],
  Clásica: [3, 1, 0, 1, 4],
  Jazz: [3, 1, -1, 2, 3],
  "Audífonos pequeños": [4, 2, 0, 1, 1],
};

/* ---------------------------- ajustes guardados --------------------------- */

export interface CustomEQ { name: string; gains: number[] }
const CUSTOM_KEY = "onda.eq.custom.v1";
export const MAX_CUSTOM_EQ = 6;
let customs: CustomEQ[] = [];
let customsHydrated = false;
const customListeners = new Set<() => void>();

function hydrateCustoms() {
  if (customsHydrated || typeof window === "undefined") return;
  customsHydrated = true;
  try {
    const raw = JSON.parse(localStorage.getItem(CUSTOM_KEY) ?? "[]") as unknown;
    if (Array.isArray(raw)) {
      customs = raw
        .filter((item): item is CustomEQ => Boolean(item) && typeof (item as CustomEQ).name === "string" && Array.isArray((item as CustomEQ).gains) && (item as CustomEQ).gains.length === EQ_BANDS.length)
        .map((item) => ({ name: item.name.slice(0, 24), gains: item.gains.map((g) => clamp(Number(g) || 0)) }))
        .slice(0, MAX_CUSTOM_EQ);
    }
  } catch { customs = []; }
}

function saveCustoms(next: CustomEQ[]) {
  customs = next;
  try { localStorage.setItem(CUSTOM_KEY, JSON.stringify(customs)); } catch { /* sigue en memoria */ }
  customListeners.forEach((listener) => listener());
}

export function getCustomEQs(): CustomEQ[] { hydrateCustoms(); return customs; }

/** Guarda las bandas actuales con un nombre. Un nombre repetido se reemplaza; el más viejo sale si no caben. */
export function saveCustomEQ(name: string, gains: number[] = getEQState().gains): boolean {
  const clean = name.trim().replace(/\s+/g, " ").slice(0, 24);
  if (!clean || EQ_PRESETS[clean]) return false;
  hydrateCustoms();
  const rest = customs.filter((item) => item.name.toLowerCase() !== clean.toLowerCase());
  saveCustoms([...rest, { name: clean, gains: gains.map(clamp) }].slice(-MAX_CUSTOM_EQ));
  return true;
}

export function deleteCustomEQ(name: string): void {
  hydrateCustoms();
  saveCustoms(customs.filter((item) => item.name !== name));
}

export function useCustomEQs(): CustomEQ[] {
  return useSyncExternalStore(
    (listener) => { customListeners.add(listener); return () => { customListeners.delete(listener); }; },
    getCustomEQs,
    () => [],
  );
}

export function presetOf(gains: number[]): string | null {
  for (const [name, vals] of Object.entries(EQ_PRESETS)) {
    if (vals.length === gains.length && vals.every((v, i) => v === gains[i])) return name;
  }
  for (const item of getCustomEQs()) {
    if (item.gains.every((v, i) => v === gains[i])) return item.name;
  }
  return null;
}

/* ------------------------------ curva de respuesta ------------------------- */

const RESPONSE_RATE = 48000;
/** Respuesta en dB de un biquad RBJ (los mismos filtros que suena el ecualizador) en `freq`. */
function biquadDb(type: BiquadFilterType, f0: number, gainDb: number, freq: number, q = 1): number {
  if (gainDb === 0) return 0;
  const a = Math.pow(10, gainDb / 40);
  const w0 = (2 * Math.PI * f0) / RESPONSE_RATE;
  const cos = Math.cos(w0);
  const sin = Math.sin(w0);
  let b0: number, b1: number, b2: number, a0: number, a1: number, a2: number;
  if (type === "peaking") {
    const alpha = sin / (2 * q);
    b0 = 1 + alpha * a; b1 = -2 * cos; b2 = 1 - alpha * a; a0 = 1 + alpha / a; a1 = -2 * cos; a2 = 1 - alpha / a;
  } else {
    const alpha = (sin / 2) * Math.SQRT2;
    const k = 2 * Math.sqrt(a) * alpha;
    if (type === "lowshelf") {
      b0 = a * ((a + 1) - (a - 1) * cos + k); b1 = 2 * a * ((a - 1) - (a + 1) * cos); b2 = a * ((a + 1) - (a - 1) * cos - k);
      a0 = (a + 1) + (a - 1) * cos + k; a1 = -2 * ((a - 1) + (a + 1) * cos); a2 = (a + 1) + (a - 1) * cos - k;
    } else {
      b0 = a * ((a + 1) + (a - 1) * cos + k); b1 = -2 * a * ((a - 1) + (a + 1) * cos); b2 = a * ((a + 1) + (a - 1) * cos - k);
      a0 = (a + 1) - (a - 1) * cos + k; a1 = 2 * ((a - 1) - (a + 1) * cos); a2 = (a + 1) - (a - 1) * cos - k;
    }
  }
  const w = (2 * Math.PI * freq) / RESPONSE_RATE;
  const re = (c0: number, c1: number, c2: number) => c0 + c1 * Math.cos(w) + c2 * Math.cos(2 * w);
  const im = (c1: number, c2: number) => -(c1 * Math.sin(w) + c2 * Math.sin(2 * w));
  const num = Math.hypot(re(b0, b1, b2), im(b1, b2));
  const den = Math.hypot(re(a0, a1, a2), im(a1, a2));
  return 20 * Math.log10(num / den);
}

/** Cómo suena el ecualizador en cada frecuencia (dB), para dibujar su curva. */
export function eqResponseDb(gains: number[], freq: number, preamp = 0): number {
  return preamp + EQ_BANDS.reduce((sum, band, index) => sum + biquadDb(band.type, band.freq, gains[index] ?? 0, freq), 0);
}

/* ------------------------------- estado ---------------------------------- */

export interface EQState {
  gains: number[];
  preamp: number;
  enabled: boolean;
  /** Normalización de volumen: realce fijo (+3 dB) para canciones bajas. */
  normalize: boolean;
  supported: boolean;
}

const LS_KEY = "onda.eq";
let state: EQState = { gains: [...EQ_PRESETS.Plano], preamp: 0, enabled: true, normalize: true, supported: true };
let hydrated = false;

function hydrate() {
  if (hydrated || typeof window === "undefined") return;
  hydrated = true;
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return;
    const d = JSON.parse(raw) as { gains?: unknown; preamp?: unknown; enabled?: unknown; normalize?: unknown };
    if (
      Array.isArray(d.gains) &&
      d.gains.length === EQ_BANDS.length &&
      d.gains.every((g) => Number.isFinite(g))
    ) {
      state = {
        gains: (d.gains as number[]).map((g) => clamp(g)),
        preamp: Number.isFinite(d.preamp) ? clamp(d.preamp as number) : 0,
        enabled: d.enabled !== false,
        normalize: d.normalize === undefined ? true : d.normalize === true,
        supported: state.supported,
      };
    }
  } catch {
    /* valores por defecto */
  }
}

export function syncNativeEqualizer(): void {
  if (!isAndroid()) return;
  hydrate();
  void Onda.setEqualizer({ gains: state.gains, preamp: state.preamp, enabled: state.enabled, normalize: state.normalize }).then(({ supported }) => {
    if (state.supported !== supported) { state = { ...state, supported }; notify(); }
  }).catch(() => { state = { ...state, supported: false }; notify(); });
}

function persist() {
  syncNativeEqualizer();
  try {
    localStorage.setItem(
      LS_KEY,
      JSON.stringify({ gains: state.gains, preamp: state.preamp, enabled: state.enabled, normalize: state.normalize }),
    );
  } catch {
    /* noop */
  }
}

type Listener = () => void;
const listeners = new Set<Listener>();
function subscribe(l: Listener): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}
function getSnapshot(): EQState {
  hydrate();
  return state;
}
function notify() {
  for (const l of listeners) l();
}

/** Estado actual del EQ (para tests y sync puntuales; la UI usa useEqualizer). */
export function getEQState(): EQState {
  return getSnapshot();
}

export function clamp(db: number): number {
  const r = Math.round(db * 2) / 2;
  return Math.min(EQ_MAX, Math.max(EQ_MIN, r));
}

/* -------------------------------- grafo ----------------------------------- */

let ctx: AudioContext | null = null;
let filters: BiquadFilterNode[] = [];
let pre: GainNode | null = null;
/* Carácter del sonido (graves, claridad, amplitud, balance, volumen parejo). */
let toneIn: AudioNode | null = null;
let toneNodes: {
  bass: BiquadFilterNode; presence: BiquadFilterNode; treble: BiquadFilterNode;
  ll: GainNode; lr: GainNode; rl: GainNode; rr: GainNode; vocal: GainNode;
  pan: StereoPannerNode | null; comp: DynamicsCompressorNode; makeup: GainNode;
} | null = null;

function buildToneChain(ac: AudioContext): AudioNode {
  const bass = ac.createBiquadFilter();
  bass.type = "lowshelf"; bass.frequency.value = 100; bass.gain.value = 0;
  const presence = ac.createBiquadFilter();
  presence.type = "peaking"; presence.frequency.value = 3000; presence.Q.value = 0.9; presence.gain.value = 0;
  bass.connect(presence);
  const treble = ac.createBiquadFilter();
  treble.type = "highshelf"; treble.frequency.value = 8000; treble.gain.value = 0;
  presence.connect(treble);
  // Matriz estéreo (amplitud): L' = a·L + b·R, R' = b·L + a·R.
  const split = ac.createChannelSplitter(2);
  const merge = ac.createChannelMerger(2);
  const ll = ac.createGain(), lr = ac.createGain(), rl = ac.createGain(), rr = ac.createGain();
  treble.connect(split);
  split.connect(ll, 0); split.connect(rl, 0);
  split.connect(lr, 1); split.connect(rr, 1);
  ll.connect(merge, 0, 0); lr.connect(merge, 0, 0);
  rl.connect(merge, 0, 1); rr.connect(merge, 0, 1);
  // Quitar voz: resta a ambos lados el centro (L+R)/2 por encima de 150 Hz, donde vive la voz.
  const mid = ac.createGain();
  mid.gain.value = 0.5;
  split.connect(mid, 0); split.connect(mid, 1);
  const midHigh = ac.createBiquadFilter();
  midHigh.type = "highpass"; midHigh.frequency.value = 150; midHigh.Q.value = 0.707;
  const vocal = ac.createGain();
  vocal.gain.value = 0;
  mid.connect(midHigh); midHigh.connect(vocal);
  vocal.connect(merge, 0, 0); vocal.connect(merge, 0, 1);
  let last: AudioNode = merge;
  let pan: StereoPannerNode | null = null;
  try {
    pan = ac.createStereoPanner();
    merge.connect(pan);
    last = pan;
  } catch {
    pan = null;
  }
  const comp = ac.createDynamicsCompressor();
  const makeup = ac.createGain();
  last.connect(comp);
  comp.connect(makeup);
  makeup.connect(ac.destination);
  toneNodes = { bass, presence, treble, ll, lr, rl, rr, vocal, pan, comp, makeup };
  applyTone();
  return bass;
}

function applyTone() {
  if (!ctx || !toneNodes) return;
  const tone = getToneShaping();
  const t = ctx.currentTime;
  const n = toneNodes;
  n.bass.gain.setTargetAtTime(tone.bassDb, t, 0.03);
  n.presence.gain.setTargetAtTime(tone.presenceDb, t, 0.03);
  n.treble.gain.setTargetAtTime(tone.trebleDb, t, 0.03);
  n.vocal.gain.setTargetAtTime(-0.92 * tone.vocalCut, t, 0.03);
  const { direct, cross } = widthMatrix(tone.width);
  n.ll.gain.setTargetAtTime(direct, t, 0.03);
  n.rr.gain.setTargetAtTime(direct, t, 0.03);
  n.lr.gain.setTargetAtTime(cross, t, 0.03);
  n.rl.gain.setTargetAtTime(cross, t, 0.03);
  n.pan?.pan.setTargetAtTime(tone.balance, t, 0.03);
  // Volumen parejo: compresor 3:1 desde −20 dB y +6 dB de compensación; apagado = transparente.
  n.comp.threshold.setTargetAtTime(tone.leveler ? -20 : 0, t, 0.03);
  n.comp.ratio.setTargetAtTime(tone.leveler ? 3 : 1, t, 0.03);
  n.comp.knee.setTargetAtTime(tone.leveler ? 6 : 0, t, 0.03);
  n.comp.attack.setTargetAtTime(0.01, t, 0.03);
  n.comp.release.setTargetAtTime(0.25, t, 0.03);
  n.makeup.gain.setTargetAtTime(tone.leveler ? dbToGain(6) : 1, t, 0.03);
}
subscribeToneShaping(applyTone);

const dbToGain = (db: number) => Math.pow(10, db / 20);

/** Realce fijo de la normalización de volumen, sumado al preamp. */
export const NORMALIZE_BOOST_DB = 3;
/* El limitador PCM nativo protege el tope del preamp sin sumar efectos de sesión. */
const effectivePreamp = () => Math.min(12, state.preamp + (state.normalize ? NORMALIZE_BOOST_DB : 0));
function applyPreampToGraph() {
  if (ctx && pre) pre.gain.setTargetAtTime(dbToGain(effectivePreamp()), ctx.currentTime, 0.03);
}
const sources = new Map<HTMLAudioElement, MediaElementAudioSourceNode>();
/** Toma paralela para el visualizador (Laboratorio): no altera lo que suena. */
let analyser: AnalyserNode | null = null;
function tap(src: MediaElementAudioSourceNode) {
  if (!analyser) return;
  try { src.connect(analyser); } catch { /* noop */ }
}
/** Analizador del audio web (null en Android: allí suena en nativo). */
export function getVisualizerAnalyser(): AnalyserNode | null {
  const ac = ensureCtx();
  if (!ac) return null;
  if (!analyser) {
    analyser = ac.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.78;
    for (const src of sources.values()) tap(src);
  }
  void ac.resume().catch(() => {});
  return analyser;
}

function ensureCtx(): AudioContext | null {
  if (ctx) return ctx;
  if (typeof window === "undefined") return null;
  try {
    const AC =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) {
      state = { ...state, supported: false };
      return null;
    }
    const ac = new AC();
    const chain = EQ_BANDS.map((b) => {
      const f = ac.createBiquadFilter();
      f.type = b.type;
      f.frequency.value = b.freq;
      if (b.type === "peaking") f.Q.value = 1;
      f.gain.value = 0;
      return f;
    });
    for (let i = 0; i < chain.length - 1; i++) chain[i].connect(chain[i + 1]);
    ctx = ac;
    toneIn = buildToneChain(ac);
    chain[chain.length - 1].connect(toneIn);
    pre = ac.createGain();
    pre.gain.value = dbToGain(effectivePreamp());
    pre.connect(chain[0]);
    ctx = ac;
    filters = chain;
    applyGains();
    // El contexto nace suspendido sin gesto: reanudar al primer gesto + en cada play.
    const kick = () => {
      void ctx?.resume().catch(() => {});
    };
    document.addEventListener("pointerdown", kick, { once: true });
    document.addEventListener("keydown", kick, { once: true });
  } catch {
    ctx = null;
    state = { ...state, supported: false };
  }
  return ctx;
}

function applyGains() {
  if (!ctx || filters.length === 0) return;
  const t = ctx.currentTime;
  for (let i = 0; i < filters.length; i++) {
    filters[i].gain.setTargetAtTime(state.gains[i] ?? 0, t, 0.03);
  }
}

function wireAll() {
  if (!ctx) return;
  for (const src of sources.values()) {
    try {
      src.disconnect();
      if (state.enabled && pre) src.connect(pre);
      else if (!state.enabled) src.connect(toneIn ?? ctx.destination);
      tap(src);
    } catch {
      /* noop */
    }
  }
}

/**
 * Captura un <audio> en el grafo (idempotente). Si WebAudio no existe o el
 * elemento ya fue capturado, no hace nada: el audio sigue sonando sin EQ.
 * El elemento debe llevar crossOrigin="anonymous" para que la salida no mute.
 */
export function attachEQElement(el: HTMLAudioElement): void {
  if (sources.has(el)) return;
  const ac = ensureCtx();
  if (!ac) {
    notify();
    return;
  }
  try {
    const src = ac.createMediaElementSource(el);
    sources.set(el, src);
    try {
      if (state.enabled && pre) src.connect(pre);
      else if (!state.enabled) src.connect(toneIn ?? ac.destination);
      tap(src);
    } catch {
      /* noop */
    }
    el.addEventListener("play", () => {
      void ac.resume().catch(() => {});
    });
    void ac.resume().catch(() => {});
  } catch {
    /* ya capturado por otro contexto: suena sin EQ */
  }
}

export function resumeEQ(): void {
  void ctx?.resume().catch(() => {});
}

/* -------------------------------- acciones --------------------------------- */

export function setEQBand(index: number, db: number): void {
  if (index < 0 || index >= EQ_BANDS.length) return;
  hydrate();
  const v = clamp(db);
  if (state.gains[index] === v) return;
  const gains = [...state.gains];
  gains[index] = v;
  state = { ...state, gains };
  if (ctx && filters[index]) filters[index].gain.setTargetAtTime(v, ctx.currentTime, 0.03);
  persist();
  notify();
}

export function setEQEnabled(on: boolean): void {
  hydrate();
  if (state.enabled === on) return;
  state = { ...state, enabled: on };
  wireAll();
  if (on) resumeEQ();
  persist();
  notify();
}

export function setPreamp(db: number): void {
  hydrate();
  const v = clamp(db);
  if (state.preamp === v) return;
  state = { ...state, preamp: v };
  applyPreampToGraph();
  persist();
  notify();
}

export function setNormalize(on: boolean): void {
  hydrate();
  if (state.normalize === on) return;
  state = { ...state, normalize: on };
  applyPreampToGraph();
  persist();
  notify();
}

export function applyEQPreset(name: string): void {
  const p = EQ_PRESETS[name];
  if (!p) return;
  hydrate();
  state = { ...state, gains: [...p] };
  applyGains();
  persist();
  notify();
}

/** Aplica unas bandas de una vez (un ajuste guardado): una sola escritura y un solo envío al motor. */
export function applyEQGains(gains: number[]): void {
  if (gains.length !== EQ_BANDS.length) return;
  hydrate();
  state = { ...state, gains: gains.map(clamp) };
  applyGains();
  persist();
  notify();
}

export function resetEQ(): void {
  hydrate();
  state = { ...state, gains: [...EQ_PRESETS.Plano], preamp: 0 };
  applyGains();
  applyPreampToGraph();
  persist();
  notify();
}

export function useEqualizer() {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return {
    gains: snap.gains,
    preamp: snap.preamp,
    enabled: snap.enabled,
    normalize: snap.normalize,
    supported: snap.supported,
    setBand: setEQBand,
    setPreamp,
    setNormalize,
    setEnabled: setEQEnabled,
    applyPreset: applyEQPreset,
    applyGains: applyEQGains,
    reset: resetEQ,
  };
}
