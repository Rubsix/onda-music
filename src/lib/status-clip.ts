"use client";

import { Onda } from "@/lib/native";
import { renderShareCard } from "@/lib/share-card";
import type { Track } from "@/lib/types";

/** Clip para estados: video vertical con la tarjeta de la canción y el audio de un tramo. */
export const CLIP_MIN_MS = 5_000;
export const CLIP_MAX_MS = 30_000;

function canvasBase64(canvas: HTMLCanvasElement): string {
  return canvas.toDataURL("image/png").replace(/^data:image\/png;base64,/, "");
}

export async function clipAvailable(key: string): Promise<boolean> {
  try { return (await Onda.clipAvailable({ key })).available; } catch { return false; }
}

/** Crea el video y abre «Compartir». Lanza un error con mensaje para el usuario. */
export async function makeStatusClip(track: Track, lyrics: string[], startMs: number, durationMs: number): Promise<void> {
  const canvas = await renderShareCard(track, lyrics);
  await Onda.makeClip({
    key: track.key,
    imageBase64: canvasBase64(canvas),
    startMs: Math.max(0, Math.round(startMs)),
    durationMs: Math.round(durationMs),
    songMs: Math.round(track.durationMs || 0),
    text: `${track.title} · ${track.artists[0]?.name ?? ""} — en ONDA`,
  });
}

/**
 * Tramo de audio para las líneas elegidas de una letra sincronizada: desde la primera
 * hasta que empieza la línea siguiente a la última (entre 5 y 30 s).
 */
export function clipSpanForLines(lines: readonly { startMs: number }[], picked: readonly number[], songMs: number): { startMs: number; durationMs: number } | null {
  const sorted = [...picked].filter((index) => lines[index]).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const startMs = Math.max(0, lines[first].startMs - 300);
  const after = lines[last + 1]?.startMs ?? (songMs > 0 ? songMs : lines[last].startMs + 6_000);
  const durationMs = Math.max(CLIP_MIN_MS, Math.min(CLIP_MAX_MS, after - startMs));
  return { startMs, durationMs };
}
