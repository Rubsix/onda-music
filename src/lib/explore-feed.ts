import { songIdentity } from "@/lib/radio-sources";
import type { Track } from "@/lib/types";
import { isYouTubeOnlyTrack } from "@/lib/youtube-search";

/** Contexto de reproducción del feed: no cuenta como escucha normal del perfil. */
export const EXPLORE_CONTEXT = "explore";
export const EXPLORE_BATCH = 20;

/** Dónde empieza la vista previa: hacia el 35 % (suele caer en el estribillo), sin pasar de 75 s. */
export function exploreHookMs(durationMs: number): number {
  if (!Number.isFinite(durationMs) || durationMs < 60_000) return 0;
  return Math.min(75_000, Math.round(durationMs * 0.35));
}

/**
 * Lote nuevo del feed: canciones que aún no has escuchado ni están ya en el
 * feed, una por artista seguido y sin YouTube si el modo está apagado.
 */
export function buildExploreFeed(
  candidates: readonly Track[],
  already: readonly Track[],
  known: ReadonlySet<string>,
  youtubeMode: boolean,
  size = EXPLORE_BATCH,
): Track[] {
  const seenSongs = new Set(already.map(songIdentity));
  const seenKeys = new Set(already.map((t) => t.key));
  const pool = candidates.filter((t) => {
    if (!t?.key || known.has(t.key) || seenKeys.has(t.key)) return false;
    if (!youtubeMode && isYouTubeOnlyTrack(t)) return false;
    const song = songIdentity(t);
    if (seenSongs.has(song)) return false;
    seenSongs.add(song);
    seenKeys.add(t.key);
    return true;
  });
  // Evitar dos seguidas del mismo artista (el feed se siente más variado).
  const out: Track[] = [];
  const rest = [...pool];
  let lastArtist = already[already.length - 1]?.artists[0]?.name ?? "";
  while (rest.length && out.length < size) {
    let i = rest.findIndex((t) => (t.artists[0]?.name ?? "") !== lastArtist);
    if (i < 0) i = 0;
    const [pick] = rest.splice(i, 1);
    out.push(pick);
    lastArtist = pick.artists[0]?.name ?? "";
  }
  return out;
}
