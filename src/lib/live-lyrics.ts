"use client";
import { useLyrics } from "@/lib/lyrics";
import type { LyricsResponse } from "@/lib/lyrics-types";
import type { Track } from "@/lib/types";

/**
 * Verso que corresponde a la posición: con letra sincronizada, el último que ya
 * empezó (-1 antes del primero); sin marcas de tiempo, avance proporcional.
 */
export function lyricIndexAt(lyrics: LyricsResponse | undefined | null, positionMs: number, durationMs: number): number {
  const lines = lyrics?.lines ?? [];
  if (lines.length === 0) return -1;
  if (lyrics?.synced) {
    let active = -1;
    for (let index = 0; index < lines.length; index++) {
      if (lines[index].startMs <= positionMs) active = index;
      else break;
    }
    return active;
  }
  if (durationMs <= 0) return 0;
  return Math.min(lines.length - 1, Math.floor((Math.max(0, positionMs) / durationMs) * lines.length));
}

export interface LiveLyric {
  status: "loading" | "none" | "instrumental" | "ready";
  previous: string | null;
  current: string | null;
  next: string | null;
  synced: boolean;
}

export function liveLyricAt(lyrics: LyricsResponse | undefined | null, loading: boolean, positionMs: number, durationMs: number): LiveLyric {
  if (!lyrics) return { status: loading ? "loading" : "none", previous: null, current: null, next: null, synced: false };
  if (lyrics.instrumental && lyrics.lines.length === 0) return { status: "instrumental", previous: null, current: null, next: null, synced: false };
  if (lyrics.lines.length === 0) return { status: loading ? "loading" : "none", previous: null, current: null, next: null, synced: false };
  const index = lyricIndexAt(lyrics, positionMs, durationMs);
  const words = (at: number) => (at >= 0 && at < lyrics.lines.length ? lyrics.lines[at].words.trim() || "♪" : null);
  return {
    status: "ready",
    previous: words(index - 1),
    current: index < 0 ? "♪" : words(index),
    next: words(index + 1),
    synced: Boolean(lyrics.synced),
  };
}

/** Letra en vivo de una canción, recalculada con la posición que le pases. */
export function useLiveLyric(track: Track | null, positionMs: number, durationMs: number): LiveLyric {
  const { data, isLoading } = useLyrics(track);
  return liveLyricAt(data, isLoading, positionMs, durationMs);
}
