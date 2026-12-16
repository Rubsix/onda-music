/** Visualizador: frecuencias reales en la web; en Android, el pulso del BPM y la onda analizada. */

/** 0..1: golpe de cada tiempo (sube de inmediato y cae en ~40% del pulso). */
export function beatPulse(positionMs: number, bpm: number, downbeatMs = 0): number {
  if (!(bpm > 0)) return 0;
  const beatMs = 60_000 / bpm;
  const phase = ((((positionMs - downbeatMs) % beatMs) + beatMs) % beatMs) / beatMs;
  return Math.exp(-phase * 6);
}

/** Índice de compás (cada 4 tiempos): para cambiar el color en el primer tiempo. */
export function barIndex(positionMs: number, bpm: number, downbeatMs = 0): number {
  if (!(bpm > 0)) return 0;
  return Math.floor((positionMs - downbeatMs) / (60_000 / bpm) / 4);
}

/** Energía de la onda analizada en esta posición (si cae dentro de la ventana analizada). */
export function peakAt(positionMs: number, analysis: { windowStartMs: number; bucketMs: number; peaks: number[] } | null): number | null {
  if (!analysis || !analysis.peaks.length || !(analysis.bucketMs > 0)) return null;
  const index = Math.floor((positionMs - analysis.windowStartMs) / analysis.bucketMs);
  if (index < 0 || index >= analysis.peaks.length) return null;
  return Math.max(0, Math.min(1, analysis.peaks[index]));
}

/**
 * Bandas sintéticas (graves a agudos) para cuando no hay audio que medir:
 * los graves siguen el golpe, los agudos se mueven con ruido suave.
 */
export function synthBands(count: number, timeMs: number, pulse: number, energy: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const x = i / Math.max(1, count - 1);
    const bass = Math.max(0, 1 - x * 2.2) * pulse;
    const wobble = 0.5 + 0.5 * Math.sin(timeMs / (180 + i * 23) + i * 1.7) * Math.sin(timeMs / (410 + i * 11));
    const value = (bass * 0.75 + wobble * (0.25 + 0.35 * (1 - x))) * (0.45 + 0.55 * energy);
    out.push(Math.max(0.04, Math.min(1, value)));
  }
  return out;
}

/** Agrupa el espectro FFT (0..255) en bandas logarítmicas 0..1. */
export function spectrumBands(data: Uint8Array, count: number): number[] {
  const out: number[] = [];
  const usable = Math.floor(data.length * 0.75);
  for (let i = 0; i < count; i++) {
    const start = Math.floor(Math.pow(usable, i / count));
    const end = Math.max(start + 1, Math.floor(Math.pow(usable, (i + 1) / count)));
    let sum = 0;
    for (let j = start; j < end && j < data.length; j++) sum += data[j];
    out.push(sum / (end - start) / 255);
  }
  return out;
}

export function hueFor(key: string): number {
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) | 0;
  return Math.abs(hash) % 360;
}
