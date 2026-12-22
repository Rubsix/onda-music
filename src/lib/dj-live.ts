/**
 * DJ Livi «en vivo»: reacciones durante la sesión y presentaciones entre
 * canciones. Lógica pura (sin React) para poder probarla.
 */
import { artistLine, type Track } from "@/lib/types";
import { artistKey } from "@/lib/dj-artist-match";

export type DjHostMode = "off" | "sometimes" | "always";
export const DJ_HOST_MODES: { id: DjHostMode; label: string }[] = [
  { id: "off", label: "No" },
  { id: "sometimes", label: "Cada 3 canciones" },
  { id: "always", label: "Cada canción" },
];
const HOST_KEY = "onda.dj-host-mode.v1";
const HOST_EVERY = 3;

export function isDjContext(contextId: string | null | undefined): boolean {
  return Boolean(contextId?.startsWith("djlivi:"));
}

export function getDjHostMode(): DjHostMode {
  try {
    const value = localStorage.getItem(HOST_KEY);
    // Por defecto se mantiene lo de siempre: una presentación cada 3 canciones.
    return value === "off" || value === "always" ? value : "sometimes";
  } catch {
    return "sometimes";
  }
}

export function setDjHostMode(mode: DjHostMode): void {
  try { localStorage.setItem(HOST_KEY, mode); } catch { /* opcional */ }
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("onda:dj-host-mode", { detail: mode }));
}

/** ¿Livi presenta la canción en esta posición de la sesión? La primera la cubre el saludo. */
export function shouldAnnounce(mode: DjHostMode, queueIndex: number): boolean {
  if (queueIndex <= 0 || mode === "off") return false;
  if (mode === "always") return true;
  return queueIndex % HOST_EVERY === 0;
}

/** Lo que dice Livi al preguntarle «¿qué suena?», con un dato de tu historial. */
export function nowPlayingLine(track: Pick<Track, "title" | "artists">, playsBefore: number): string {
  const artist = artistLine(track as Track) || "artista desconocido";
  const fact = playsBefore <= 0
    ? "Es la primera vez que la escuchas, ¡estreno!"
    : playsBefore === 1
      ? "Ya la habías escuchado una vez."
      : `Ya la has escuchado ${playsBefore} veces; se nota que te gusta.`;
  return `Esto es ${track.title}, de ${artist}. ${fact}`;
}

/** Cuenta las escuchas previas de una canción en el historial. */
export function countPlays(history: readonly { track: { key: string } }[], key: string): number {
  let count = 0;
  for (const entry of history) if (entry.track.key === key) count++;
  return count;
}

const primaryArtist = (track: Track) => track.artists[0]?.name.trim().toLowerCase() ?? "";

/** Quita de lo que viene las canciones del artista; la actual y lo ya sonado quedan igual. */
export function removeArtistFromUpcoming(queue: readonly Track[], index: number, artistName: string): { queue: Track[]; removed: number } {
  const target = artistName.trim().toLowerCase();
  if (!target) return { queue: [...queue], removed: 0 };
  const head = queue.slice(0, index + 1);
  const upcoming = queue.slice(index + 1);
  const kept = upcoming.filter((track) => primaryArtist(track) !== target);
  return { queue: [...head, ...kept], removed: upcoming.length - kept.length };
}

/** Mete canciones justo después de la actual, sin repetir las que ya están en la cola. */
export function insertAfterCurrent(queue: readonly Track[], index: number, tracks: readonly Track[], max = 4): { queue: Track[]; added: Track[] } {
  const present = new Set(queue.map((track) => track.key));
  const added: Track[] = [];
  for (const track of tracks) {
    if (added.length >= max) break;
    if (present.has(track.key)) continue;
    present.add(track.key);
    added.push({ ...track, isRecommended: true, recommendBadge: "DJ Livi" });
  }
  return { queue: [...queue.slice(0, index + 1), ...added, ...queue.slice(index + 1)], added };
}

/** Radio infinita: recargar cuando a la sesión de DJ le quedan pocas canciones. */
export const DJ_REFILL_WHEN_LEFT = 2;
export function needsDjRefill(contextId: string | null | undefined, queueLength: number, index: number): boolean {
  return isDjContext(contextId) && index >= 0 && queueLength - index - 1 <= DJ_REFILL_WHEN_LEFT;
}
const songIdentity = (track: Track) => `${artistKey(track.title).replace(/\s*(remaster|live|en vivo|version)\b.*$/, "")}|${artistKey(track.artists[0]?.name ?? "")}`;

/** Canciones nuevas para seguir la sesión: sin repetir lo que ya está en la cola (ni otra versión). */
export function djRefillTracks(queue: readonly Track[], recommendations: readonly Track[], max = 8): Track[] {
  const seen = new Set(queue.map((track) => track.key));
  const seenSongs = new Set(queue.map(songIdentity));
  const out: Track[] = [];
  for (const track of recommendations) {
    if (seen.has(track.key) || seenSongs.has(songIdentity(track))) continue;
    seen.add(track.key);
    seenSongs.add(songIdentity(track));
    out.push(track);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * Artistas de los que es la sesión («2 horas de Bad Bunny», «Feid y Karol G»): hasta 3 que juntos
 * aparecen en casi todas las canciones. Vacío si la sesión es variada. La radio infinita usa esto
 * para seguir con los mismos artistas en vez de traer canciones parecidas de otros.
 */
export function dominantSessionArtists(queue: readonly Track[], coverage = 0.85): string[] {
  if (queue.length < 5) return [];
  const counts = new Map<string, { name: string; tracks: Set<number> }>();
  queue.forEach((track, index) => {
    for (const artist of track.artists) {
      const key = artistKey(artist.name);
      if (!key) continue;
      const entry = counts.get(key) ?? { name: artist.name, tracks: new Set<number>() };
      entry.tracks.add(index);
      counts.set(key, entry);
    }
  });
  const ranked = [...counts.values()].sort((a, b) => b.tracks.size - a.tracks.size);
  const covered = new Set<number>();
  const chosen: string[] = [];
  for (const entry of ranked.slice(0, 3)) {
    chosen.push(entry.name);
    entry.tracks.forEach((index) => covered.add(index));
    if (covered.size >= queue.length * coverage) return chosen;
  }
  return [];
}
