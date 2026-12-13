"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { genresFor, getArtistGenresVersion, requestArtistGenres, subscribeArtistGenres } from "@/lib/artist-genres";
import type { Track } from "@/lib/types";

/** Listas a partir de este tamaño muestran chips de género (como Spotify). */
export const GENRE_CHIPS_MIN_TRACKS = 30;

/**
 * Géneros reales de los artistas de una lista: carga por lotes (los artistas
 * más repetidos primero), devuelve los 15 géneros más frecuentes y un
 * predicado para filtrar por el elegido.
 */
export function useGenreChips(tracks: readonly Track[], selected: string | null, enabled = true) {
  const version = useSyncExternalStore(subscribeArtistGenres, getArtistGenresVersion, () => 0);
  useEffect(() => {
    if (!enabled) return;
    const counts = new Map<string, { name: string; n: number }>();
    for (const track of tracks) {
      for (const artist of track.artists) {
        if (!artist.id) continue;
        const prev = counts.get(artist.id);
        if (prev) prev.n += 1;
        else counts.set(artist.id, { name: artist.name, n: 1 });
      }
    }
    if (counts.size === 0) return;
    requestArtistGenres([...counts.entries()].sort((x, y) => y[1].n - x[1].n).map(([id, v]) => ({ id, name: v.name })));
  }, [tracks, enabled]);

  const genresByTrack = useMemo(() => {
    const map = new Map<Track, string[]>();
    if (!enabled) return map;
    for (const track of tracks) {
      const set = new Set<string>();
      for (const artist of track.artists) if (artist.id) for (const genre of genresFor(artist.id) ?? []) set.add(genre);
      map.set(track, [...set]);
    }
    return map;
    // version: cada lote cargado añade géneros nuevos.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tracks, enabled, version]);

  const chips = useMemo(() => {
    const counts = new Map<string, number>();
    for (const genres of genresByTrack.values()) for (const genre of genres) counts.set(genre, (counts.get(genre) ?? 0) + 1);
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([genre]) => genre);
    if (selected && !top.includes(selected)) top.unshift(selected);
    return top;
  }, [genresByTrack, selected]);

  const matches = (track: Track) => !selected || (genresByTrack.get(track) ?? genresOf(track)).includes(selected);
  return { chips, genresByTrack, matches };
}

function genresOf(track: Track): string[] {
  const set = new Set<string>();
  for (const artist of track.artists) if (artist.id) for (const genre of genresFor(artist.id) ?? []) set.add(genre);
  return [...set];
}
