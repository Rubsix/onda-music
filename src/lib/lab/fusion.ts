import type { ChatTrack } from "@/lib/social-types";

/**
 * Playlist fusión (Laboratorio): combina los gustos de dos personas. Cada una comparte
 * con sus amigos una muestra de lo que más escucha (hasta 50 canciones y 20 artistas).
 */
export const TASTE_TRACKS = 50;
export const TASTE_ARTISTS = 20;

export interface TasteSample { tracks: ChatTrack[]; artists: string[]; updatedAt: number }
export interface FusionTrack extends ChatTrack { from: "both" | "me" | "friend" }
export interface FusionResult { tracks: FusionTrack[]; shared: number; sharedArtists: string[]; affinity: number }

const norm = (value: string) => value.toLocaleLowerCase("es").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();
const identity = (track: ChatTrack) => `${norm(track.title)}|${norm(track.artist.split(",")[0] ?? "")}`;
const firstArtist = (track: ChatTrack) => norm(track.artist.split(",")[0] ?? "");

/** Artistas más repetidos de una lista de canciones, del que más al que menos. */
export function topArtists(tracks: readonly ChatTrack[], limit = TASTE_ARTISTS): string[] {
  const counts = new Map<string, { name: string; count: number }>();
  for (const track of tracks) {
    const name = (track.artist.split(",")[0] ?? "").trim();
    if (!name) continue;
    const key = norm(name);
    const current = counts.get(key) ?? { name, count: 0 };
    current.count++;
    counts.set(key, current);
  }
  return [...counts.values()].sort((a, b) => b.count - a.count).slice(0, limit).map((item) => item.name);
}

/**
 * Afinidad de 0 a 100: mitad por canciones en común y mitad por artistas en común,
 * medidas sobre la muestra más corta (así una muestra pequeña no castiga).
 */
export function tasteAffinity(mine: TasteSample, theirs: TasteSample): number {
  const ratio = (a: string[], b: string[]) => {
    const setB = new Set(b);
    const common = new Set(a.filter((item) => setB.has(item))).size;
    const base = Math.min(new Set(a).size, setB.size);
    return base ? common / base : 0;
  };
  const tracks = ratio(mine.tracks.map(identity), theirs.tracks.map(identity));
  const artists = ratio(
    [...mine.artists.map(norm), ...mine.tracks.map(firstArtist)],
    [...theirs.artists.map(norm), ...theirs.tracks.map(firstArtist)],
  );
  return Math.round(Math.min(1, tracks * 0.5 + artists * 0.5) * 100);
}

/**
 * Lista fusión: primero lo que les gusta a los dos; luego canciones de artistas que ambos
 * escuchan; luego se turnan una y una. Sin repetir.
 */
export function buildFusion(mine: TasteSample, theirs: TasteSample, limit = 60): FusionResult {
  const theirIds = new Set(theirs.tracks.map(identity));
  const myArtists = new Set([...mine.artists.map(norm), ...mine.tracks.map(firstArtist)]);
  const theirArtists = new Set([...theirs.artists.map(norm), ...theirs.tracks.map(firstArtist)]);
  const sharedArtistKeys = new Set([...myArtists].filter((artist) => artist && theirArtists.has(artist)));
  const seen = new Set<string>();
  const out: FusionTrack[] = [];
  const push = (track: ChatTrack, from: FusionTrack["from"]) => {
    const id = identity(track);
    if (seen.has(id) || seen.has(track.key) || out.length >= limit) return;
    seen.add(id);
    seen.add(track.key);
    out.push({ ...track, from });
  };
  for (const track of mine.tracks) if (theirIds.has(identity(track))) push(track, "both");
  const shared = out.length;
  const bySharedArtist = (list: ChatTrack[], from: "me" | "friend") => list.filter((track) => sharedArtistKeys.has(firstArtist(track))).forEach((track) => push(track, from));
  bySharedArtist(mine.tracks, "me");
  bySharedArtist(theirs.tracks, "friend");
  const longest = Math.max(mine.tracks.length, theirs.tracks.length);
  for (let i = 0; i < longest && out.length < limit; i++) {
    if (mine.tracks[i]) push(mine.tracks[i], "me");
    if (theirs.tracks[i]) push(theirs.tracks[i], "friend");
  }
  const sharedArtists = [...mine.artists, ...mine.tracks.map((track) => (track.artist.split(",")[0] ?? "").trim())]
    .filter((name, index, list) => name && sharedArtistKeys.has(norm(name)) && list.findIndex((other) => norm(other) === norm(name)) === index)
    .slice(0, 8);
  return { tracks: out, shared, sharedArtists, affinity: tasteAffinity(mine, theirs) };
}
