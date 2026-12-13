"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import {
  getArtistGenresVersion,
  genresFor,
  requestArtistGenres,
  subscribeArtistGenres,
} from "@/lib/artist-genres";
import { rankWrappedGenres, type WrappedGenreArtist } from "@/lib/wrapped-genres";

const MAX_GENRE_ARTISTS = 50;

/** Load genres lazily and memoize a listening-weighted Wrapped ranking. */
export function useWrappedGenreRanking(artists: readonly WrappedGenreArtist[]) {
  const candidates = useMemo(() => {
    const unique = new Map<string, WrappedGenreArtist>();
    for (const artist of artists) {
      if (!artist.id.startsWith("id:") || !artist.name.trim()) continue;
      if (!unique.has(artist.id)) unique.set(artist.id, artist);
      if (unique.size >= MAX_GENRE_ARTISTS) break;
    }
    return [...unique.values()];
  }, [artists]);

  useEffect(() => {
    requestArtistGenres(candidates.map((artist) => ({
      id: artist.id.slice(3),
      name: artist.name,
    })));
  }, [candidates]);

  const version = useSyncExternalStore(
    subscribeArtistGenres,
    getArtistGenresVersion,
    getArtistGenresVersion,
  );
  const allGenres = useMemo(
    () => {
      void version;
      return rankWrappedGenres(candidates, genresFor, Number.MAX_SAFE_INTEGER);
    },
    [candidates, version],
  );
  const pending = candidates.some((artist) => genresFor(artist.id.slice(3)) === undefined);

  return {
    genres: allGenres.slice(0, 20),
    genreCount: allGenres.length,
    pending,
    artistsChecked: candidates.length,
  };
}
