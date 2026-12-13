"use client";

import { ArrowUpLeft, Check, LoaderCircle, Search } from "lucide-react";
import { canLike, useLikes } from "@/hooks/useLikes";
import { useEffect, useMemo, useRef, useState } from "react";
import useSWR from "swr";
import { usePlayer } from "@/hooks/player";
import { apiFetch } from "@/lib/backend";
import { recordRecentSearch } from "@/lib/recent-searches";
import { useSearchHistory } from "@/lib/search-history";
import { getSearchQuerySuggestions } from "@/lib/search-suggestions";
import { artistLine, pickImage, toTrack, type SearchResults, type Track, type View } from "@/lib/types";
import { dedupeYouTubeTracks } from "@/lib/youtube-search";
import { useYouTubeMode } from "@/lib/youtube-mode";
import { Cover } from "@/components/ui";

interface YouTubeSearchResponse {
  tracks: Track[];
}

/**
 * Sugerencias en vivo mientras se ESCRIBE en Buscar (estilo Spotify):
 * textos de búsqueda con lupa y flecha «↖» (la flecha solo rellena la caja),
 * y debajo canciones con portada y check. Los resultados completos aparecen
 * únicamente al confirmar la búsqueda (Enter / lupa del teclado).
 */
export default function SearchSuggestions({
  query,
  onSubmit,
  onType,
  navigate,
}: {
  query: string;
  /** Confirma la búsqueda con ese texto (muestra los resultados completos). */
  onSubmit: (q: string) => void;
  /** Rellena la caja sin confirmar (flecha «↖»). */
  onType: (q: string) => void;
  /** Abre artistas sugeridos (fila redonda «Artista»). */
  navigate?: (v: View) => void;
}) {
  const player = usePlayer();
  const prefetch = player.prefetch;
  const youtubeMode = useYouTubeMode();
  const history = useSearchHistory();
  const q = query.trim();
  const [dq, setDq] = useState(q);

  useEffect(() => {
    const t = setTimeout(() => setDq(q), 150);
    return () => clearTimeout(t);
  }, [q]);

  const { data, isLoading, isValidating } = useSWR<SearchResults>(
    dq.length >= 2 ? `search?q=${encodeURIComponent(dq)}&type=track,artist&limit=10&market=from_token` : null,
    { keepPreviousData: true, revalidateOnFocus: false, shouldRetryOnError: false, dedupingInterval: 60_000 },
  );
  const youtubeEnabled = youtubeMode && dq.length >= 2;
  const {
    data: youtubeData,
    isLoading: youtubeLoading,
    isValidating: youtubeValidating,
  } = useSWR<YouTubeSearchResponse>(
    youtubeEnabled ? `youtube-autocomplete:${encodeURIComponent(dq)}` : null,
    async () => {
      const response = await apiFetch(`/api/yt/search?q=${encodeURIComponent(dq)}&kind=songs`);
      if (!response.ok) throw new Error(`YouTube search failed (${response.status})`);
      return response.json() as Promise<YouTubeSearchResponse>;
    },
    { keepPreviousData: true, revalidateOnFocus: false, shouldRetryOnError: false, dedupingInterval: 60_000 },
  );

  const queryOptions = useMemo(() => {
    const fromHistory = getSearchQuerySuggestions(history, q, 3).filter(
      (v) => v.toLocaleLowerCase() !== q.toLocaleLowerCase(),
    );
    return [q, ...fromHistory];
  }, [history, q]);

  const tracks = useMemo(
    () =>
      (data?.tracks?.items ?? [])
        .filter((t) => Boolean(t?.id || t?.uri))
        .slice(0, 6)
        .map((t) => toTrack(t)),
    [data],
  );
  const youtubeTracks = useMemo(
    () => (youtubeMode ? dedupeYouTubeTracks(youtubeData?.tracks ?? []).slice(0, 3) : []),
    [youtubeData, youtubeMode],
  );
  const artists = useMemo(() => (data?.artists?.items ?? []).filter((a) => a?.id).slice(0, 2), [data]);
  const allTracks = useMemo(() => [...tracks, ...youtubeTracks], [tracks, youtubeTracks]);
  const prefetchedTrackKeys = useRef(new Set<string>());
  const spotifyReady = dq === q && !isLoading && !isValidating;
  const youtubeReady = youtubeEnabled && !youtubeLoading && !youtubeValidating;
  const tracksToWarm = useMemo(() => {
    if (!spotifyReady) return [];
    const candidates = tracks.slice(0, youtubeEnabled ? 2 : 3);
    if (youtubeReady) candidates.push(...youtubeTracks.slice(0, 1));
    return candidates;
  }, [spotifyReady, tracks, youtubeEnabled, youtubeReady, youtubeTracks]);

  // Mientras el usuario lee/decide, resuelve y calienta solo los primeros
  // resultados. Limitado a tres para no saturar la red con cada tecla.
  useEffect(() => {
    if (tracksToWarm.length === 0) return;
    const id = window.setTimeout(() => {
      for (const track of tracksToWarm) {
        if (prefetchedTrackKeys.current.has(track.key)) continue;
        if (prefetchedTrackKeys.current.size > 500) prefetchedTrackKeys.current.clear();
        prefetchedTrackKeys.current.add(track.key);
        prefetch(track);
      }
    }, 180);
    return () => window.clearTimeout(id);
  }, [prefetch, tracksToWarm]);

  // El check verde solo marca lo que YA está en Tus me gusta (como Spotify).
  const { likedOf } = useLikes(allTracks);

  const playTrack = (track: Track) => {
    recordRecentSearch({ kind: "track", key: track.key, track });
    // Si el usuario toca antes de que termine el warm-up automático, comparte
    // la misma resolución con Play en vez de empezar a buscar después del tap.
    player.prefetch(track);
    player.play([track], 0, `search-suggestion:${dq}`);
  };

  const waiting =
    dq !== q || isLoading || isValidating ||
    (youtubeEnabled && (youtubeLoading || youtubeValidating));

  return (
    <div className="px-2 pt-1 md:px-4" aria-label="Sugerencias de búsqueda">
      {queryOptions.map((value) => (
        <div key={`q:${value}`} className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onSubmit(value)}
            className="flex min-w-0 flex-1 items-center gap-4 rounded-lg px-2 py-3 text-left transition-colors hover:bg-white/5"
          >
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[4px] bg-white/10">
              <Search className="h-5 w-5 text-white/80" aria-hidden="true" />
            </span>
            <span className="min-w-0 truncate text-[15px] font-semibold text-white">
              <SuggestionLabel value={value} query={q} />
            </span>
          </button>
          <button
            type="button"
            aria-label={`Escribir «${value}» en la búsqueda`}
            onClick={() => onType(value)}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-sub transition-colors hover:text-white"
          >
            <ArrowUpLeft className="h-5 w-5" />
          </button>
        </div>
      ))}

      {artists.map((artist) => (
        <button
          key={`artist:${artist.id}`}
          type="button"
          onClick={() => {
            recordRecentSearch({ kind: "artist", key: `artist:${artist.id}`, id: artist.id, title: artist.name, subtitle: "Artista", image: pickImage(artist.images, "md") });
            navigate?.({ type: "artist", id: artist.id });
          }}
          className="flex w-full items-center gap-4 rounded-lg px-2 py-2 text-left transition-colors hover:bg-white/5"
        >
          <Cover src={pickImage(artist.images, "md")} alt="" className="h-11 w-11 shrink-0" rounded="rounded-full" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[15px] font-semibold text-white">{artist.name}</span>
            <span className="mt-0.5 block truncate text-[13px] text-sub">Artista</span>
          </span>
        </button>
      ))}

      {allTracks.map((track) => (
        <button
          key={track.key}
          type="button"
          onClick={() => playTrack(track)}
          className="flex w-full items-center gap-4 rounded-lg px-2 py-2 text-left transition-colors hover:bg-white/5"
        >
          <Cover src={track.image} alt="" className="h-11 w-11 shrink-0" rounded="rounded-[4px]" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[15px] font-semibold text-white">{track.title}</span>
            <span className="mt-0.5 block truncate text-[13px] text-sub">
              Canción • {artistLine(track) || "Artista desconocido"}
            </span>
          </span>
          {canLike(track) && likedOf(track) && (
            <span
              className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-green text-black"
              aria-label="En Tus me gusta"
              role="img"
            >
              <Check className="h-3.5 w-3.5" strokeWidth={3} />
            </span>
          )}
        </button>
      ))}

      {waiting && (
        <p className="flex items-center gap-2 px-3 py-3 text-xs text-sub" role="status">
          <LoaderCircle className="h-4 w-4 animate-spin" /> Buscando coincidencias…
        </p>
      )}
    </div>
  );
}

function SuggestionLabel({ value, query }: { value: string; query: string }) {
  const prefix = value.slice(0, query.length);
  if (prefix.toLocaleLowerCase() !== query.toLocaleLowerCase()) return <>{value}</>;
  return (
    <>
      <span className="text-white">{prefix}</span>
      <span className="text-white/60">{value.slice(query.length)}</span>
    </>
  );
}
