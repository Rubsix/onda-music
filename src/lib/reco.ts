"use client";

import { sp } from "@/lib/api";
import { toTrack, type SearchResults, type Track } from "@/lib/types";
import { fisherYatesShuffle } from "@/lib/random";

function dedupe(list: Track[]): Track[] {
  const seen = new Set<string>();
  return list.filter((t) => {
    const k = `${t.title.toLowerCase()}|${t.artists[0]?.name.toLowerCase()}`;
    if (seen.has(k) || seen.has(t.key)) return false;
    seen.add(k);
    seen.add(t.key);
    return true;
  });
}

/** Canciones de un artista vía búsqueda (el endpoint "top tracks" ya no existe). */
export async function artistTracks(name: string, pages = 2): Promise<Track[]> {
  const out: Track[] = [];
  const q = encodeURIComponent(`artist:"${name}"`);
  for (let p = 0; p < pages; p++) {
    const r = await sp<SearchResults>(
      `search?q=${q}&type=track&limit=10&offset=${p * 10}&market=from_token`,
    ).catch(() => null);
    const items = (r?.tracks?.items ?? []).filter((t) => t?.id).map((t) => toTrack(t));
    out.push(...items);
    if (!r?.tracks?.next) break;
  }
  const lower = name.toLowerCase();
  // Prioriza pistas donde el artista aparece como intérprete
  const own = out.filter((t) => t.artists.some((a) => a.name.toLowerCase() === lower));
  return dedupe(own.length >= 5 ? own : out);
}

/** Mezcla intercalada de varios artistas (tipo "Daily Mix"). */
export async function buildMix(artists: string[], exclude: Set<string> = new Set()): Promise<Track[]> {
  const lists = await Promise.all(artists.slice(0, 4).map((a) => artistTracks(a, 2)));
  const shuffled = lists.map((list) => fisherYatesShuffle(list));
  const out: Track[] = [];
  const max = Math.max(0, ...shuffled.map((l) => l.length));
  for (let i = 0; i < max; i++) {
    for (const l of shuffled) {
      const t = l[i];
      if (t && !exclude.has(t.key)) out.push(t);
    }
  }
  return dedupe(out).slice(0, 50);
}
