"use client";

import { Loader2, Pause, Play, Plus, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePlayer } from "@/hooks/player";
import { RECO_BATCH, buildPlaylistIndex, fetchPlaylistRecommendations, isInPlaylist, type Recommendation } from "@/lib/playlist-recommendations";
import type { Track } from "@/lib/types";
import { Cover } from "@/components/ui";

/**
 * Tanda de recomendaciones según una playlist, con «Actualizar» y relleno al
 * agregar (lo que se agrega deja su hueco a la siguiente recomendación).
 */
export function usePlaylistRecommendations(recentFirst: Track[], enabled = true) {
  // Filtro en vivo: lo que entra a la playlist (o termina de cargar) desaparece al instante.
  const index = useMemo(() => buildPlaylistIndex(recentFirst), [recentFirst]);
  const [items, setItems] = useState<Recommendation[]>([]);
  const [loading, setLoading] = useState(false);
  const round = useRef(0);
  const reserve = useRef<Recommendation[]>([]);
  const seen = useRef(new Set<string>());
  const tracksRef = useRef(recentFirst);
  const seq = useRef(0);
  useEffect(() => { tracksRef.current = recentFirst; }, [recentFirst]);
  const hasTracks = recentFirst.some((t) => t.spotifyId);

  const load = useCallback(async () => {
    const mySeq = ++seq.current;
    setLoading(true);
    try {
      const batch = await fetchPlaylistRecommendations(tracksRef.current, round.current, seen.current, RECO_BATCH * 2);
      if (mySeq !== seq.current) return;
      round.current += 1;
      for (const r of batch) seen.current.add(r.track.key);
      setItems(batch.slice(0, RECO_BATCH));
      reserve.current = batch.slice(RECO_BATCH);
    } finally {
      if (mySeq === seq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (enabled && hasTracks) void load();
  }, [enabled, hasTracks, load]);

  /** Quita una recomendación (agregada) y pone la siguiente de reserva en su lugar. */
  const consume = useCallback((key: string) => {
    setItems((current) => {
      const index = current.findIndex((r) => r.track.key === key);
      if (index < 0) return current;
      const next = [...current];
      const replacement = reserve.current.shift();
      if (replacement) next.splice(index, 1, replacement);
      else next.splice(index, 1);
      return next;
    });
  }, []);

  const visible = useMemo(() => items.filter((r) => !isInPlaylist(r.track, index)), [items, index]);
  return { items: visible, loading, refresh: load, consume, available: hasTracks };
}

/** Sección «Canciones recomendadas» al final de la playlist, como en Spotify. */
export default function PlaylistRecommendations({ recentFirst, ready, onAdd }: {
  recentFirst: Track[];
  /** La playlist terminó de cargar: antes, las recomendaciones no sabrían qué excluir. */
  ready: boolean;
  onAdd: (track: Track) => Promise<void>;
}) {
  const player = usePlayer();
  const { items, loading, refresh, consume, available } = usePlaylistRecommendations(recentFirst, ready);
  const [adding, setAdding] = useState<string | null>(null);
  if (!available) return null;

  const add = async (track: Track) => {
    if (adding) return;
    setAdding(track.key);
    try {
      const clean: Track = { ...track, isRecommended: undefined, recommendationReason: undefined };
      await onAdd(clean);
      consume(track.key);
      player.flash(`Se agregó «${track.title}» a esta playlist.`);
    } catch (error) {
      player.flash(error instanceof Error ? error.message : "No se pudo agregar la canción.");
    } finally {
      setAdding(null);
    }
  };

  return (
    <section className="mt-8 px-1" aria-label="Canciones recomendadas">
      <h2 className="text-xl font-black text-white">Canciones recomendadas</h2>
      <p className="mt-0.5 text-xs text-sub">Según las canciones de esta playlist, sobre todo las más nuevas</p>
      <div className="mt-3">
        {loading && items.length === 0 ? (
          <div className="flex items-center gap-2 py-6 text-sm text-sub">
            <Loader2 className="h-4 w-4 animate-spin" /> Buscando canciones parecidas…
          </div>
        ) : items.length === 0 ? (
          <p className="py-6 text-sm text-sub">No hay recomendaciones nuevas por ahora.</p>
        ) : (
          items.map((r) => {
            const t = r.track;
            const isCurrent = player.current?.key === t.key;
            const previewing = isCurrent && !player.paused;
            return (
              <div key={t.key} className="flex items-center gap-3 rounded-md py-1.5">
                <button
                  type="button"
                  onClick={() => (isCurrent ? void player.toggle() : void player.play([t], 0, "add-preview"))}
                  aria-label={previewing ? `Pausar ${t.title}` : `Escuchar ${t.title}`}
                  className="relative h-12 w-12 shrink-0 overflow-hidden rounded"
                >
                  <Cover src={t.image} alt="" className="h-12 w-12" />
                  <span className="absolute inset-0 grid place-items-center bg-black/30 opacity-0 transition-opacity hover:opacity-100 data-[on=true]:opacity-100" data-on={previewing}>
                    {previewing ? <Pause className="h-5 w-5 fill-white text-white" /> : <Play className="h-5 w-5 fill-white text-white" />}
                  </span>
                </button>
                <div className="min-w-0 flex-1">
                  <p className={`truncate text-[15px] font-medium ${isCurrent ? "text-green" : "text-white"}`}>{t.title}</p>
                  <p className="truncate text-xs text-sub">
                    {t.artists.map((a) => a.name).join(", ")}
                    <span className="text-sub/60"> · por «{r.because.title}»</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void add(t)}
                  disabled={adding !== null}
                  aria-label={`Agregar ${t.title} a esta playlist`}
                  className="grid h-11 w-11 shrink-0 place-items-center disabled:opacity-50"
                >
                  {adding === t.key ? (
                    <Loader2 className="h-5 w-5 animate-spin text-sub" />
                  ) : (
                    <span className="grid h-7 w-7 place-items-center rounded-full border-2 border-sub text-sub hover:border-white hover:text-white">
                      <Plus className="h-4 w-4" />
                    </span>
                  )}
                </button>
              </div>
            );
          })
        )}
      </div>
      <button
        type="button"
        onClick={() => void refresh()}
        disabled={loading}
        className="mx-auto mt-3 flex min-h-[40px] items-center gap-2 rounded-full border border-white/25 px-5 text-sm font-bold text-white hover:border-white disabled:opacity-60"
      >
        <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Actualizar
      </button>
    </section>
  );
}
