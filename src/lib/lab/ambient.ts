"use client";

import { isAndroid, Onda } from "@/lib/native";

/** Sonidos para dormir: en Android los genera el teléfono (suenan con la pantalla apagada); en la web, WebAudio. */
export type AmbientKind = "lluvia" | "olas" | "rosa" | "blanco";
export const AMBIENT_KINDS: { id: AmbientKind; label: string }[] = [
  { id: "lluvia", label: "Lluvia" },
  { id: "olas", label: "Olas" },
  { id: "rosa", label: "Ruido rosa" },
  { id: "blanco", label: "Ruido blanco" },
];

let webKind: AmbientKind | null = null;
let web: { ctx: AudioContext; gain: GainNode; source: AudioBufferSourceNode; endTimer: number | null } | null = null;

/** Muestras de un bucle de 18 s (dos olas de 9 s) para la web. */
export function ambientSamples(kind: AmbientKind, rate: number, seconds = 18, random = Math.random): Float32Array {
  const out = new Float32Array(Math.floor(rate * seconds));
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, brown = 0, low = 0, drop = 0;
  const pink = (white: number) => {
    b0 = 0.99886 * b0 + white * 0.0555179; b1 = 0.99332 * b1 + white * 0.0750759; b2 = 0.969 * b2 + white * 0.153852;
    b3 = 0.8665 * b3 + white * 0.3104856; b4 = 0.55 * b4 + white * 0.5329522; b5 = -0.7616 * b5 - white * 0.016898;
    const value = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11; b6 = white * 0.115926; return value;
  };
  for (let i = 0; i < out.length; i++) {
    const white = random() * 2 - 1;
    let value: number;
    if (kind === "blanco") value = white * 0.35;
    else if (kind === "rosa") value = pink(white);
    else if (kind === "olas") {
      brown = (brown + 0.02 * white) / 1.02;
      const swell = 0.3 + 0.7 * Math.pow(0.5 * (1 + Math.sin((i / rate) * 2 * Math.PI / 9)), 2);
      value = brown * 3.5 * swell;
    } else {
      low += 0.35 * (pink(white) - low);
      if (random() < 0.0009) drop = 0.35 + random() * 0.4;
      drop *= 0.985;
      value = low * 0.9 + (random() * 2 - 1) * drop * 0.6;
    }
    out[i] = Math.max(-1, Math.min(1, value * 0.5));
  }
  return out;
}

export async function startAmbient(kind: AmbientKind, volume: number, durationMin = 0): Promise<void> {
  if (isAndroid()) {
    await Onda.labAmbient({ action: "start", kind, volume, fadeInMs: 4_000, durationMin, fadeOutMs: 5 * 60_000 });
    return;
  }
  stopWebNow();
  const ctx = new AudioContext();
  const buffer = ctx.createBuffer(1, ctx.sampleRate * 18, ctx.sampleRate);
  buffer.copyToChannel(ambientSamples(kind, ctx.sampleRate) as Float32Array<ArrayBuffer>, 0);
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0, ctx.currentTime);
  gain.gain.linearRampToValueAtTime(volume, ctx.currentTime + 4);
  source.connect(gain).connect(ctx.destination);
  source.start();
  let endTimer: number | null = null;
  if (durationMin > 0) {
    // Los últimos 5 minutos baja poco a poco.
    const fadeSec = Math.min(300, durationMin * 30);
    endTimer = window.setTimeout(() => void stopAmbient(fadeSec * 1000), Math.max(0, durationMin * 60_000 - fadeSec * 1000));
  }
  web = { ctx, gain, source, endTimer };
  webKind = kind;
}

/** Qué sonido de fondo está sonando ahora (sigue sonando aunque salgas del Laboratorio). */
export async function ambientStatus(): Promise<{ running: boolean; kind: AmbientKind | null }> {
  if (isAndroid()) {
    const state = await Onda.labAmbient({ action: "get" });
    const kind = AMBIENT_KINDS.find((item) => item.id === state.kind)?.id ?? null;
    return { running: state.running, kind };
  }
  return { running: webKind !== null, kind: webKind };
}

export async function setAmbientVolume(volume: number): Promise<void> {
  if (isAndroid()) { await Onda.labAmbient({ action: "volume", volume, rampMs: 600 }); return; }
  if (web) web.gain.gain.linearRampToValueAtTime(volume, web.ctx.currentTime + 0.6);
}

export async function stopAmbient(fadeMs = 3_000): Promise<void> {
  if (isAndroid()) { await Onda.labAmbient({ action: "stop", fadeOutMs: fadeMs }); return; }
  webKind = null;
  const current = web;
  if (!current) return;
  if (current.endTimer !== null) window.clearTimeout(current.endTimer);
  current.gain.gain.cancelScheduledValues(current.ctx.currentTime);
  current.gain.gain.setValueAtTime(current.gain.gain.value, current.ctx.currentTime);
  current.gain.gain.linearRampToValueAtTime(0, current.ctx.currentTime + fadeMs / 1000);
  window.setTimeout(() => { if (web === current) stopWebNow(); }, fadeMs + 100);
}

function stopWebNow(): void {
  if (!web) return;
  try { web.source.stop(); } catch { /* ya detenido */ }
  void web.ctx.close();
  if (web.endTimer !== null) window.clearTimeout(web.endTimer);
  web = null;
}
