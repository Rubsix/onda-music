"use client";
import useSWR from "swr";
import { apiFetch } from "@/lib/backend";
import { sessionHeaders } from "@/lib/api";
import { isOnline } from "@/lib/connectivity";
import type { Track } from "@/lib/types";
import type { LyricsResponse } from "@/lib/lyrics-types";

const KEY = "onda.lyrics.v1";
function read(): Record<string, LyricsResponse> {
  try { return JSON.parse(localStorage.getItem(KEY) || "{}") as Record<string, LyricsResponse>; }
  catch { return {}; }
}
export function getCachedLyrics(key: string): LyricsResponse | undefined { return read()[key]; }
export async function fetchLyrics(track: Track): Promise<LyricsResponse> {
  const cached = getCachedLyrics(track.key);
  if (!isOnline()) return cached || { synced: false, lines: [] };
  try {
    const query = new URLSearchParams({ id: track.spotifyId || "", title: track.title, artist: track.artists[0]?.name || "", album: track.album?.name || "", duration: String(track.durationMs / 1000) });
    const response = await apiFetch(`/api/lyrics?${query}`, { headers: sessionHeaders(), signal: AbortSignal.timeout(15_000) });
    if (!response.ok) return cached || { synced: false, lines: [] };
    const lyrics = await response.json() as LyricsResponse;
    // Una respuesta sin tiempos no sustituye a la letra sincronizada que ya estaba guardada.
    if (cached?.synced && !lyrics.synced) return cached;
    if (lyrics.lines?.length) {
      const entries = Object.entries(read()).filter(([key]) => key !== track.key).slice(-199);
      try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries([...entries, [track.key, lyrics]]))); }
      catch { /* el audio no depende de poder guardar las letras */ }
    }
    return lyrics;
  } catch { return cached || { synced: false, lines: [] }; }
}
export function useLyrics(track: Track | null) {
  return useSWR(track ? ["track-lyrics", track.key] : null, () => fetchLyrics(track!), {
    fallbackData: track ? getCachedLyrics(track.key) : undefined,
    revalidateOnFocus: false, shouldRetryOnError: false,
  });
}

const downloadLyricsQueue: Track[] = [];
const scheduled = new Set<string>();
let running = 0;
export function cacheDownloadLyrics(track: Track): void {
  if (!isOnline() || scheduled.has(track.key) || getCachedLyrics(track.key)) return;
  scheduled.add(track.key);
  downloadLyricsQueue.push(track);
  pumpLyrics();
}
function pumpLyrics(): void {
  while (running < 2 && downloadLyricsQueue.length) {
    const track = downloadLyricsQueue.shift()!;
    running++;
    void fetchLyrics(track).finally(() => { running--; scheduled.delete(track.key); pumpLyrics(); });
  }
}
