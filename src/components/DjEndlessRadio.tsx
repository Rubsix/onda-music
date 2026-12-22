"use client";

import { useEffect, useRef } from "react";
import { usePlayer } from "@/hooks/player";
import { djRefillTracks, dominantSessionArtists, needsDjRefill } from "@/lib/dj-live";
import { fetchSmartRecommendations } from "@/lib/shuffle-modes";
import { sp } from "@/lib/api";
import { trackCreditsArtist } from "@/lib/dj-artist-match";
import { toTrack, type SearchResults, type Track } from "@/lib/types";

/** Más canciones de esos artistas (y sus colaboraciones), desde una página al azar del catálogo. */
async function moreFromArtists(artists: readonly string[]): Promise<Track[]> {
  const pages = await Promise.all(artists.map(async (artist) => {
    const offset = Math.floor(Math.random() * 4) * 50;
    try {
      const data = await sp<SearchResults>(`search?q=${encodeURIComponent(`artist:"${artist}"`)}&type=track&limit=50&offset=${offset}&market=from_token`);
      return (data?.tracks?.items ?? []).filter((item) => item?.id).map((item) => toTrack(item));
    } catch {
      return [] as Track[];
    }
  }));
  const tracks = pages.flat().filter((track) => artists.some((artist) => trackCreditsArtist(track, artist)));
  for (let index = tracks.length - 1; index > 0; index--) {
    const swap = Math.floor(Math.random() * (index + 1));
    [tracks[index], tracks[swap]] = [tracks[swap], tracks[index]];
  }
  return tracks;
}

/**
 * Radio infinita de DJ Livi: cuando a la sesión le quedan pocas canciones,
 * añade más parecidas a lo último que sonó (o más del mismo artista si la sesión
 * es de un artista), sin cambiar de sesión, así Livi sigue presentándolas con su voz.
 */
export default function DjEndlessRadio() {
  const p = usePlayer();
  const latest = useRef(p);
  latest.current = p;
  const busy = useRef(false);
  const lastAttempt = useRef("");
  const { contextId, queue, queueIndex } = p;

  useEffect(() => {
    if (busy.current || !needsDjRefill(contextId, queue.length, queueIndex)) return;
    // Un intento por longitud de cola: si no hubo resultados no se reintenta en bucle.
    const attempt = `${contextId}:${queue.length}`;
    if (lastAttempt.current === attempt) return;
    lastAttempt.current = attempt;
    busy.current = true;
    const seeds = queue.slice(Math.max(0, queueIndex - 4), queueIndex + 1);
    // Sesión de un artista («2 horas de Bad Bunny»): sigue con ese artista, no con «parecidas».
    const artists = dominantSessionArtists(queue);
    void (artists.length ? moreFromArtists(artists) : fetchSmartRecommendations(seeds, 12))
      .then((recommendations) => {
        const now = latest.current;
        if (now.contextId !== contextId) return;
        const fresh = djRefillTracks(now.queue, recommendations);
        if (fresh.length) now.syncQueue([...now.queue, ...fresh], now.queueIndex, now.contextId);
      })
      .catch(() => { /* sin red: se reintenta cuando cambie la cola */ })
      .finally(() => { busy.current = false; });
  }, [contextId, queue, queueIndex]);

  return null;
}
