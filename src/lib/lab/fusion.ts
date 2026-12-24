import type { ChatTrack } from "@/lib/social-types";

/**
 * Playlist fusión (Laboratorio): combina los gustos de dos personas. Cada una comparte
 * con sus amigos una muestra de lo que más escucha (hasta 50 canciones y 20 artistas).
 */
export const TASTE_TRACKS = 50;
export const TASTE_ARTISTS = 20;

export interface TasteSample { tracks: ChatTrack[]; artists: string[]; updatedAt: number }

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

/* ------------------------------ fusión en grupo ------------------------------ */

export interface FusionPerson { id: string; name: string; sample: TasteSample }
export interface GroupFusionTrack extends ChatTrack { by: string[] }
export interface GroupFusionResult { tracks: GroupFusionTrack[]; shared: number; sharedArtists: string[]; affinity: number }

/**
 * Fusión de 2 o más personas: primero lo que les gusta a varias (más votos, antes); luego
 * canciones de artistas que escuchan al menos dos, turnándose; y después una de cada
 * persona por turno. `by` dice a quién le gusta cada canción.
 */
export function buildGroupFusion(people: readonly FusionPerson[], limit = 60): GroupFusionResult {
  const owners = new Map<string, Set<string>>();
  for (const person of people) for (const track of person.sample.tracks) {
    const id = identity(track);
    if (!owners.has(id)) owners.set(id, new Set());
    owners.get(id)!.add(person.name);
  }
  const artistOwners = new Map<string, Set<string>>();
  for (const person of people) {
    for (const artist of [...person.sample.artists.map(norm), ...person.sample.tracks.map(firstArtist)]) {
      if (!artist) continue;
      if (!artistOwners.has(artist)) artistOwners.set(artist, new Set());
      artistOwners.get(artist)!.add(person.id);
    }
  }
  const sharedArtistKeys = new Set([...artistOwners].filter(([, set]) => set.size >= 2).map(([artist]) => artist));
  const seen = new Set<string>();
  const out: GroupFusionTrack[] = [];
  const push = (track: ChatTrack) => {
    const id = identity(track);
    if (seen.has(id) || seen.has(track.key) || out.length >= limit) return;
    seen.add(id);
    seen.add(track.key);
    out.push({ ...track, by: [...(owners.get(id) ?? [])] });
  };
  const all = people.flatMap((person) => person.sample.tracks);
  all.filter((track) => (owners.get(identity(track))?.size ?? 0) >= 2)
    .sort((a, b) => (owners.get(identity(b))?.size ?? 0) - (owners.get(identity(a))?.size ?? 0))
    .forEach(push);
  const shared = out.length;
  const turns = (pick: (track: ChatTrack) => boolean) => {
    const lists = people.map((person) => person.sample.tracks.filter(pick));
    const longest = Math.max(0, ...lists.map((list) => list.length));
    for (let i = 0; i < longest && out.length < limit; i++) for (const list of lists) if (list[i]) push(list[i]);
  };
  turns((track) => sharedArtistKeys.has(firstArtist(track)));
  turns(() => true);
  const names = new Map<string, string>();
  for (const person of people) for (const name of [...person.sample.artists, ...person.sample.tracks.map((track) => (track.artist.split(",")[0] ?? "").trim())]) {
    if (name && sharedArtistKeys.has(norm(name)) && !names.has(norm(name))) names.set(norm(name), name);
  }
  const sharedArtists = [...names.values()]
    .sort((a, b) => (artistOwners.get(norm(b))?.size ?? 0) - (artistOwners.get(norm(a))?.size ?? 0))
    .slice(0, 8);
  let total = 0, pairs = 0;
  for (let i = 0; i < people.length; i++) for (let j = i + 1; j < people.length; j++) { total += tasteAffinity(people[i].sample, people[j].sample); pairs++; }
  return { tracks: out, shared, sharedArtists, affinity: pairs ? Math.round(total / pairs) : 0 };
}
