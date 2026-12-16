import { sp } from "@/lib/api";
import { toTrack, type SearchResults, type Track } from "@/lib/types";

/** Busca canciones para un ambiente (varias búsquedas, mezcladas y sin repetir). */
export async function moodTracks(queries: readonly string[], limit = 40): Promise<Track[]> {
  const perQuery = Math.max(10, Math.min(50, Math.ceil((limit * 1.5) / Math.max(1, queries.length))));
  const results = await Promise.all(queries.map(async (query) => {
    try {
      const data = await sp<SearchResults>(`search?q=${encodeURIComponent(query)}&type=track&limit=${perQuery}&market=from_token`);
      return (data?.tracks?.items ?? []).filter((item) => item?.id).map((item) => toTrack(item));
    } catch {
      return [] as Track[];
    }
  }));
  return interleaveUnique(results, limit);
}

/** Intercala las listas (una de cada búsqueda) y quita repetidas por id y por título+artista. */
export function interleaveUnique(lists: readonly Track[][], limit: number): Track[] {
  const seen = new Set<string>();
  const out: Track[] = [];
  const longest = Math.max(0, ...lists.map((list) => list.length));
  for (let index = 0; index < longest && out.length < limit; index++) {
    for (const list of lists) {
      const track = list[index];
      if (!track) continue;
      const identity = `${track.title.toLowerCase()}|${track.artists[0]?.name?.toLowerCase() ?? ""}`;
      if (seen.has(track.key) || seen.has(identity)) continue;
      seen.add(track.key);
      seen.add(identity);
      out.push(track);
      if (out.length >= limit) break;
    }
  }
  return out;
}
