"use client";

import { useDeferredValue, useEffect, useMemo, useState } from "react";
import useSWR from "swr";
import { Gift, Loader2, Music2, Pause, Play, Search } from "lucide-react";
import { openDedicate } from "@/components/DedicateModal";
import { Cover } from "@/components/ui";
import { usePlayer } from "@/hooks/player";
import { useOnline } from "@/lib/connectivity";
import { artistLine, toTrack, type SearchResults } from "@/lib/types";

/** Entrada navegable para crear y compartir dedicatorias anónimas. */
export default function BuzonView() {
  const player = usePlayer();
  const online = useOnline();
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query.trim());
  const searchKey = online && deferredQuery.length >= 2
    ? `search?q=${encodeURIComponent(deferredQuery)}&type=track&limit=20&market=from_token`
    : null;
  const { data, error, isLoading, isValidating } = useSWR<SearchResults>(searchKey, {
    keepPreviousData: true,
    revalidateOnFocus: false,
    shouldRetryOnError: false,
    dedupingInterval: 60_000,
  });
  const tracks = useMemo(() => online ? (data?.tracks?.items ?? []).filter((track) => track?.id).map((track) => toTrack(track)) : [], [data, online]);

  useEffect(() => {
    if (tracks.length === 0) return;
    tracks.slice(0, 6).forEach(player.prefetch);
  }, [tracks, player.prefetch]);

  const current = player.current;
  const canDedicateCurrent = Boolean(online && current && (current.spotifyId || current.videoId));

  return (
    <div className="px-4 pb-10 pt-2 md:px-6">
      <section className="mailbox-hero buzon-view-hero relative mb-6 overflow-hidden rounded-[1.75rem] p-5 sm:p-8">
        <div aria-hidden="true" className="mailbox-hero__stripes" />
        <div aria-hidden="true" className="buzon-view-hero__letters">
          <span /><span /><span />
        </div>
        <div className="relative flex items-center gap-4">
          <span className="mailbox-hero__envelope" aria-hidden="true">
            <span className="mailbox-hero__flap" />
            <span className="mailbox-hero__heart">♥</span>
          </span>
          <div className="min-w-0">
            <p className="mb-1 text-xs font-extrabold uppercase tracking-[0.18em] text-[#ffd8a8]">Un detalle para alguien</p>
            <h1 className="text-3xl font-black tracking-tight sm:text-4xl">Buzón de canciones</h1>
          </div>
        </div>
        <p className="relative mt-3 max-w-2xl text-sm leading-relaxed text-white/85">
          Busca una canción, añade un mensaje opcional y comparte un enlace secreto. La persona que lo reciba podrá escucharla sin saber quién se la envió.
        </p>
        <ol className="relative mt-4 grid grid-cols-1 gap-2 text-xs font-bold sm:grid-cols-3">
          <li className="buzon-view-step"><Search className="h-4 w-4" /> 1. Elige la canción</li>
          <li className="buzon-view-step"><Gift className="h-4 w-4" /> 2. Escribe tu carta</li>
          <li className="buzon-view-step"><Music2 className="h-4 w-4" /> 3. Comparte el enlace</li>
        </ol>
      </section>

      <label htmlFor="buzon-song-search" className="mb-2 block text-sm font-bold">¿Qué canción quieres regalar?</label>
      <div className="mb-5 flex h-12 items-center gap-3 rounded-2xl border border-white/10 bg-elev px-4 focus-within:border-green/60 focus-within:ring-2 focus-within:ring-green/20">
        <Search className="h-5 w-5 shrink-0 text-sub" />
        <input
          id="buzon-song-search"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Busca por canción o artista…"
          className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-sub"
        />
        {isValidating && <Loader2 className="h-4 w-4 shrink-0 animate-spin text-green" aria-label="Buscando" />}
      </div>
      {!deferredQuery && (
        <div className="mb-6 rounded-2xl border border-white/10 bg-card p-4 sm:p-5">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/5 text-green"><Music2 className="h-4 w-4" /></span>
            <div className="min-w-0 flex-1">
              <p className="font-bold">Elige una canción para empezar</p>
              <p className="mt-1 text-xs leading-relaxed text-sub">También puedes dedicar la canción que está sonando desde el panel «Reproduciendo», tocando el icono de regalo.</p>
            </div>
          </div>
          {canDedicateCurrent && current && (
            <button
              type="button"
              onClick={() => openDedicate(current)}
              className="mt-4 inline-flex max-w-full items-center gap-2 rounded-full bg-green px-4 py-2.5 text-xs font-extrabold text-black transition-transform active:scale-95"
            >
              <Gift className="h-4 w-4 shrink-0" />
              <span className="truncate">Dedicar «{current.title}»</span>
            </button>
          )}
        </div>
      )}

      {error && deferredQuery && (
        <p role="status" className="mb-4 rounded-xl border border-amber-300/20 bg-amber-300/10 px-4 py-3 text-sm text-amber-100">
          No se pudo buscar en Spotify. Comprueba la conexión e inténtalo de nuevo.
        </p>
      )}
      {isLoading && deferredQuery && tracks.length === 0 && (
        <div className="flex items-center gap-2 py-8 text-sm text-sub"><Loader2 className="h-4 w-4 animate-spin" /> Buscando canciones…</div>
      )}
      {deferredQuery.length === 1 && (
        <p className="py-6 text-sm text-sub">Escribe al menos dos caracteres para buscar.</p>
      )}
      {deferredQuery.length >= 2 && !isLoading && !error && tracks.length === 0 && (
        <p className="py-8 text-center text-sm text-sub">No encontramos canciones para «{deferredQuery}».</p>
      )}
      {tracks.length > 0 && (
        <section aria-label="Resultados de canciones">
          <h2 className="mb-3 text-xs font-extrabold uppercase tracking-wider text-sub">Canciones para dedicar</h2>
          <div className="overflow-hidden rounded-2xl border border-white/10 bg-card">
            {tracks.map((track, index) => {
              const playing = current?.key === track.key && !player.paused;
              return (
                <div key={track.key} className="flex min-w-0 items-center gap-3 border-b border-white/5 px-3 py-2.5 last:border-b-0 sm:px-4">
                  <button
                    type="button"
                    aria-label={`${playing ? "Pausar" : "Reproducir"} ${track.title}`}
                    onClick={() => current?.key === track.key ? player.toggle() : player.play(tracks, index, `buzon:${deferredQuery}`)}
                    className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/5 text-white hover:bg-white/10"
                  >
                    {playing ? <Pause className="h-4 w-4 fill-current" /> : <Play className="h-4 w-4 translate-x-px fill-current" />}
                  </button>
                  <Cover src={track.image} alt={track.title} className="h-11 w-11 shrink-0" rounded="rounded-md" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold">{track.title}</p>
                    <p className="truncate text-xs text-sub">{artistLine(track)}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => openDedicate(track)}
                    aria-label={`Dedicar ${track.title}`}
                    title="Crear enlace de dedicatoria"
                    className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-green/30 bg-green/10 px-3 text-xs font-bold text-green hover:border-green/60 hover:bg-green/15"
                  >
                    <Gift className="h-4 w-4" />
                    <span>Dedicar</span>
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
