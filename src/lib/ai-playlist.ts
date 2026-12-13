import { songIdentity } from "@/lib/radio-sources";
import type { Track } from "@/lib/types";
import { isYouTubeOnlyTrack } from "@/lib/youtube-search";

/** Ideas rápidas para empezar (se tocan y se crean al momento). */
export const AI_PLAYLIST_IDEAS = [
  "Reguetón viejo para entrenar",
  "Lo-fi para estudiar",
  "Rock en español de los 90",
  "Canciones tristes en inglés",
  "Fiesta latina de los 2010",
  "Indie tranquilo para el domingo",
];

export const AI_PLAYLIST_MAX = 100;

/**
 * Limpia lo que devuelve el motor: sin duplicados (misma canción en otra
 * versión), sin YouTube si el Modo YouTube está apagado y sin etiquetas de
 * reproducción.
 */
export function cleanAiTracks(tracks: readonly Track[], youtubeMode: boolean): Track[] {
  const keys = new Set<string>();
  const songs = new Set<string>();
  const out: Track[] = [];
  for (const raw of tracks) {
    if (!raw?.key || !raw.title) continue;
    if (!youtubeMode && isYouTubeOnlyTrack(raw)) continue;
    const song = songIdentity(raw);
    if (keys.has(raw.key) || songs.has(song)) continue;
    keys.add(raw.key);
    songs.add(song);
    const { isRecommended: _r, recommendBadge: _b, themeTag: _t, ...track } = raw;
    out.push(track as Track);
    if (out.length >= AI_PLAYLIST_MAX) break;
  }
  return out;
}

/** Nombre propuesto: el título de la sesión del DJ o la petición en formato título. */
export function aiPlaylistName(prompt: string, sessionTitle?: string | null): string {
  const fromDj = sessionTitle?.trim();
  if (fromDj && fromDj.length <= 60) return fromDj;
  const clean = prompt
    .trim()
    .replace(/^(pon(me)?|crea(me)?|haz(me)?|quiero|dame)\s+(una\s+)?(playlist|lista|m[uú]sica)?\s*(de|con|para)?\s*/i, "")
    .replace(/,?\s*\d+\s*(canciones|temas)\s*$/i, "")
    .trim();
  const base = clean || prompt.trim() || "Mi playlist con IA";
  const titled = base.charAt(0).toUpperCase() + base.slice(1);
  return titled.length > 60 ? `${titled.slice(0, 57).trimEnd()}…` : titled;
}
