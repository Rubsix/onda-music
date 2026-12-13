"use client";

import { ArrowLeft, Check, Loader2, Pause, Play, Plus, RefreshCw, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { usePlayer } from "@/hooks/player";
import { useAndroidBack } from "@/hooks/useAndroidBack";
import { useLikes } from "@/hooks/useLikes";
import { sp } from "@/lib/api";
import {
  toTrack,
  type Paging,
  type SearchResults,
  type SpTrack,
  type Track,
} from "@/lib/types";
import { Cover } from "@/components/ui";
import { buildPlaylistIndex, fetchPlaylistRecommendations, isInPlaylist } from "@/lib/playlist-recommendations";

/* --------------------------------------------------------------------------
   Pantalla «Agregar canciones» estilo Spotify, compartida por «Tus me gusta»
   y las playlists: chips con fuentes de sugerencias (radio de Spotify basada
   en las canciones de la lista, top y recientes), filas con vista previa en
   la portada y «+» que agrega al instante, y búsqueda abajo. Lo que ya está
   en la lista NO se sugiere; al buscar sí se muestra todo (con su check).
   -------------------------------------------------------------------------- */

type SourceId = "suggested" | "top" | "recent";

const SOURCES: { id: SourceId; label: string }[] = [
  { id: "suggested", label: "Sugerencias" },
  { id: "top", label: "Lo más reproducido" },
  { id: "recent", label: "Recientemente reproducidas" },
];

async function fetchSource(source: SourceId, seeds: Track[], round = 0, exclude: ReadonlySet<string> = new Set()): Promise<Track[]> {
  if (source === "top") {
    // Primero el top REAL por reproducciones; si la cuota de Spotify lo deja
    // vacío, el top aproximado del backend (me gusta + playlists propias).
    const agg = await sp<Paging<SpTrack>>("me/top/tracks?limit=50&aggregate=1").catch(
      () => ({ items: [] as SpTrack[] }) as Paging<SpTrack>,
    );
    if ((agg.items ?? []).length > 0) return (agg.items ?? []).map((t) => toTrack(t));
    const r = await sp<Paging<SpTrack>>("me/top/tracks?limit=30&time_range=medium_term");
    return (r.items ?? []).map((t) => toTrack(t));
  }
  if (source === "recent") {
    const r = await sp<Paging<{ track: SpTrack }>>("me/player/recently-played?limit=50");
    return (r.items ?? []).filter((i) => i.track).map((i) => toTrack(i.track));
  }
  // Sugerencias: el mismo motor que «Canciones recomendadas» (semillas de
  // ESTA lista, con más peso para lo agregado hace poco; rota al actualizar).
  const batch = await fetchPlaylistRecommendations(seeds, round, exclude, 30);
  return batch.map((r) => r.track);
}

export default function AddSongsScreen({
  title,
  seeds,
  excludeKeys,
  custom,
  onClose,
}: {
  /** Título de la cabecera («Agregar a tus Me gusta», «Agregar a esta playlist»). */
  title: string;
  /** Canciones de la lista destino, de la más reciente a la más antigua (semillas). */
  seeds: Track[];
  /** Claves ya presentes en la lista: no se vuelven a sugerir. */
  excludeKeys: ReadonlySet<string>;
  /** Destino playlist: agrega/quita en la playlist. Sin esto, opera sobre Me gusta. */
  custom?: {
    isAdded: (t: Track) => boolean;
    add: (t: Track) => Promise<void> | void;
    remove?: (t: Track) => Promise<void> | void;
  };
  onClose: () => void;
}) {
  const player = usePlayer();
  const [source, setSource] = useState<SourceId>("suggested");
  const [tracksBySource, setTracksBySource] = useState<Partial<Record<SourceId, Track[]>>>({});
  const [loading, setLoading] = useState(false);
  /* «Actualizar» de Sugerencias: nueva ronda de semillas y sin repetir lo ya mostrado. */
  const [round, setRound] = useState(0);
  const shownSuggestions = useRef(new Set<string>());
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Track[] | null>(null);
  const [searching, setSearching] = useState(false);
  const searchSeq = useRef(0);
  // Lo agregado DESDE esta pantalla se marca al instante sin esperar al server.
  const [overrides, setOverrides] = useState<Map<string, boolean>>(new Map());
  /* La exclusión se congela al abrir: agregar una sugerencia no la hace
     desaparecer de la lista (queda con su check verde, como en Spotify). */
  const frozenExclude = useRef<ReadonlySet<string> | null>(null);
  if (frozenExclude.current === null) frozenExclude.current = new Set(excludeKeys);

  useAndroidBack(true, () => {
    onClose();
    return true;
  }, 85);

  // Carga perezosa por chip, una sola vez por fuente.
  useEffect(() => {
    if (tracksBySource[source]) return;
    let alive = true;
    setLoading(true);
    const exclude = new Set([...excludeKeys, ...shownSuggestions.current]);
    fetchSource(source, seeds, round, exclude)
      .then((list) => {
        if (source === "suggested") for (const t of list) shownSuggestions.current.add(t.key);
        if (alive) setTracksBySource((prev) => ({ ...prev, [source]: list }));
      })
      .catch(() => {
        if (alive) setTracksBySource((prev) => ({ ...prev, [source]: [] }));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, round]);

  const refreshSuggestions = () => {
    setTracksBySource((prev) => ({ ...prev, suggested: undefined }));
    setRound((r) => r + 1);
  };

  // Búsqueda con debounce: escribir abajo reemplaza las sugerencias.
  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setResults(null);
      setSearching(false);
      return;
    }
    setSearching(true);
    const seq = ++searchSeq.current;
    const timer = setTimeout(() => {
      sp<SearchResults>(`search?q=${encodeURIComponent(q)}&limit=25`)
        .then((r) => {
          if (searchSeq.current !== seq) return;
          setResults((r.tracks?.items ?? []).map((t) => toTrack(t)));
        })
        .catch(() => {
          if (searchSeq.current === seq) setResults([]);
        })
        .finally(() => {
          if (searchSeq.current === seq) setSearching(false);
        });
    }, 350);
    return () => clearTimeout(timer);
  }, [query]);

  // Índice EN VIVO de la lista destino (las playlists largas terminan de cargar
  // después de abrir esta pantalla) más lo que había al abrir.
  const listIndex = useMemo(
    () => buildPlaylistIndex([...seeds, ...[...excludeKeys].map((key) => ({ key, title: "", artists: [] }))]),
    [seeds, excludeKeys],
  );
  const suggested = useMemo(() => {
    const base = tracksBySource[source] ?? [];
    const seen = new Set<string>();
    const exclude = frozenExclude.current!;
    // Lo que ya está en la lista (en cualquier versión) no se sugiere; lo que se
    // agrega desde aquí se queda visible con su check, como en Spotify.
    return base.filter((t) => {
      if (seen.has(t.key)) return false;
      const addedHere = overrides.get(t.key) === true;
      if (!addedHere && (exclude.has(t.key) || isInPlaylist(t, listIndex))) return false;
      seen.add(t.key);
      return true;
    });
  }, [tracksBySource, source, listIndex, overrides]);

  const shown = results ?? suggested;
  const likes = useLikes(custom ? [] : shown);

  const isAdded = (t: Track): boolean => {
    const o = overrides.get(t.key);
    if (o !== undefined) return o;
    if (custom) return custom.isAdded(t) || excludeKeys.has(t.key);
    return likes.likedOf(t) || excludeKeys.has(t.key);
  };

  const toggleAdd = (t: Track) => {
    const next = !isAdded(t);
    setOverrides((prev) => new Map(prev).set(t.key, next));
    const run = custom
      ? next
        ? custom.add(t)
        : custom.remove?.(t)
      : likes.toggle(t);
    void Promise.resolve(run).catch(() => {
      // Si el servidor rechaza, revertir la marca local.
      setOverrides((prev) => new Map(prev).set(t.key, !next));
    });
  };

  // Vista previa: toca la portada para escuchar la canción en el reproductor.
  const previewToggle = (t: Track) => {
    if (player.current?.key === t.key) {
      void player.toggle();
      return;
    }
    void player.play([t], 0, "add-preview");
  };

  return (
    <div className="fixed inset-0 z-[100] flex flex-col bg-[#121212]">
      {/* Cabecera */}
      <div className="flex items-center gap-2 px-2 py-3">
        <button
          type="button"
          aria-label="Volver"
          onClick={onClose}
          className="grid h-11 w-11 place-items-center rounded-full hover:bg-white/10"
        >
          <ArrowLeft className="h-6 w-6" />
        </button>
        <h2 className="flex-1 text-center text-base font-bold">{title}</h2>
        <span className="h-11 w-11" aria-hidden />
      </div>

      {/* Chips de fuente, deslizables como en Spotify */}
      {!results && (
        <div className="no-scrollbar flex gap-2 overflow-x-auto px-4 pb-3">
          {SOURCES.map((s) => {
            const active = source === s.id;
            return (
              <button
                key={s.id}
                type="button"
                aria-pressed={active}
                onClick={() => setSource(s.id)}
                className={`shrink-0 whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors ${
                  active ? "bg-green text-black" : "bg-white/10 text-white hover:bg-white/20"
                }`}
              >
                {s.label}
              </button>
            );
          })}
          {source === "suggested" && (
            <button
              type="button"
              onClick={refreshSuggestions}
              disabled={loading}
              aria-label="Actualizar sugerencias"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/20 px-3.5 py-1.5 text-sm font-medium text-white hover:border-white disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Actualizar
            </button>
          )}
        </div>
      )}

      {/* Lista de sugerencias o resultados */}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-28">
        {(loading && !results) || (searching && results === null) ? (
          <div className="flex items-center justify-center gap-3 py-16 text-sub">
            <Loader2 className="h-5 w-5 animate-spin" />
            <span className="text-sm">Buscando canciones…</span>
          </div>
        ) : shown.length === 0 ? (
          <p className="px-4 py-16 text-center text-sm text-sub">
            {results
              ? "Sin resultados. Prueba con otro título o artista."
              : "No hay sugerencias nuevas aquí por ahora. Prueba otro chip o busca abajo."}
          </p>
        ) : (
          shown.map((t, i) => {
            const added = isAdded(t);
            const isCurrent = player.current?.key === t.key;
            const previewing = isCurrent && !player.paused;
            return (
              <div key={`${t.key}-${i}`} className="flex items-center gap-3 rounded-md px-2 py-2">
                <button
                  type="button"
                  aria-label={previewing ? `Pausar ${t.title}` : `Escuchar ${t.title}`}
                  title={previewing ? "Pausar la vista previa" : "Escuchar antes de agregar"}
                  onClick={() => previewToggle(t)}
                  className="relative h-12 w-12 shrink-0 overflow-hidden rounded"
                >
                  <Cover src={t.image} alt="" className="h-12 w-12" />
                  <span className="absolute inset-0 grid place-items-center bg-black/35">
                    {previewing ? (
                      <Pause className="h-5 w-5 fill-white text-white" />
                    ) : (
                      <Play className="h-5 w-5 fill-white text-white" />
                    )}
                  </span>
                </button>
                <div className="min-w-0 flex-1">
                  <p className={`truncate text-[15px] font-medium ${isCurrent ? "text-green" : "text-white"}`}>
                    {t.title}
                  </p>
                  <p className="truncate text-sm text-sub">
                    {t.artists.map((a) => a.name).join(", ")}
                    {!results && t.recommendationReason && <span className="text-sub/60"> · {t.recommendationReason.toLowerCase()}</span>}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label={added ? `Quitar ${t.title}` : `Agregar ${t.title}`}
                  onClick={() => toggleAdd(t)}
                  className="grid h-11 w-11 shrink-0 place-items-center"
                >
                  {added ? (
                    <span className="grid h-7 w-7 place-items-center rounded-full bg-green">
                      <Check className="h-4.5 w-4.5 text-black" />
                    </span>
                  ) : (
                    <span className="grid h-7 w-7 place-items-center rounded-full border-2 border-sub text-sub">
                      <Plus className="h-4.5 w-4.5" />
                    </span>
                  )}
                </button>
              </div>
            );
          })
        )}
      </div>

      {/* Búsqueda fija abajo, como la píldora de Spotify */}
      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black via-black/90 to-transparent px-4 pb-5 pt-8">
        <div className="flex items-center gap-2.5 rounded-full bg-[#2a2a2a] px-4 py-3">
          <Search className="h-5 w-5 shrink-0 text-sub" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="¿Qué te gustaría agregar?"
            aria-label="Buscar canciones para agregar"
            className="w-full bg-transparent text-[15px] text-white placeholder:text-sub focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Limpiar búsqueda"
              className="shrink-0 text-sub hover:text-white"
            >
              ✕
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
