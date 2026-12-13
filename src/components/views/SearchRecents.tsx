"use client";

import { Check, CirclePlus, Search, X } from "lucide-react";
import { useEffect, useMemo } from "react";
import { usePlayer } from "@/hooks/player";
import { canLike, useLikes } from "@/hooks/useLikes";
import { artistLine, type Track, type View } from "@/lib/types";
import {
  clearRecentSearches,
  migrateFromSearchHistory,
  removeRecentSearch,
  useRecentSearches,
  type RecentSearchEntry,
} from "@/lib/recent-searches";
import { getSearchHistory, useSearchHistory } from "@/lib/search-history";
import { Cover } from "@/components/ui";

/**
 * «Recientes» de Buscar, estilo Spotify: lista vertical con lo tocado desde
 * la búsqueda. Filas de entidad (portada + «Canción • Artista» + «⊕» + «✕»)
 * y filas de TEXTO buscado (lupa + consulta; tap repite la búsqueda).
 * Al actualizar la app se siembra una vez desde el historial de textos viejo
 * para que la pantalla aparezca desde el primer arranque.
 */

const KIND_LABEL: Record<Exclude<RecentSearchEntry["kind"], "track" | "query">, string> = {
  artist: "Artista",
  album: "Álbum",
  playlist: "Playlist",
};

export default function SearchRecents({
  navigate,
  onSearch,
}: {
  navigate: (v: View) => void;
  /** Repite una búsqueda guardada (fila con lupa): confirma directamente. */
  onSearch: (q: string) => void;
}) {
  const recents = useRecentSearches();
  // Suscripción al historial de textos: si la migración corre en otro punto
  // de la app, este componente re-renderiza con los datos ya sembrados.
  useSearchHistory();
  const player = usePlayer();

  // Siembra única desde el historial viejo (no bloquea el primer render).
  useEffect(() => {
    migrateFromSearchHistory(getSearchHistory());
  }, []);

  const likableTracks = useMemo(
    () => recents.flatMap((e) => (e.kind === "track" && canLike(e.track) ? [e.track] : [])),
    [recents],
  );
  const { likedOf, toggle } = useLikes(likableTracks);

  if (recents.length === 0) return null;

  const open = (entry: RecentSearchEntry) => {
    if (entry.kind === "track") {
      player.play([entry.track], 0, "search-recent");
      return;
    }
    if (entry.kind === "query") {
      onSearch(entry.query);
      return;
    }
    navigate({ type: entry.kind, id: entry.id } as View);
  };

  return (
    <section className="mb-7" aria-label="Búsquedas recientes">
      <h2 className="mb-2 px-1 text-xl font-extrabold tracking-tight">Recientes</h2>
      <ul>
        {recents.map((entry) => {
          const track: Track | null = entry.kind === "track" ? entry.track : null;
          const { title, subtitle } =
            entry.kind === "track"
              ? { title: entry.track.title, subtitle: `Canción • ${artistLine(entry.track) || "Artista desconocido"}` }
              : entry.kind === "query"
                ? { title: entry.query, subtitle: null }
                : { title: entry.title, subtitle: entry.subtitle || KIND_LABEL[entry.kind] };
          return (
            <li key={entry.key} className="group flex items-center gap-3 rounded-lg px-1 py-2 transition-colors hover:bg-white/5">
              <button
                type="button"
                onClick={() => open(entry)}
                className="flex min-w-0 flex-1 items-center gap-3 text-left"
              >
                {entry.kind === "query" ? (
                  <span className="grid h-12 w-12 shrink-0 place-items-center rounded-[4px] bg-white/10">
                    <Search className="h-5 w-5 text-white/80" aria-hidden="true" />
                  </span>
                ) : (
                  <Cover
                    src={entry.kind === "track" ? entry.track.image : entry.image}
                    alt=""
                    className="h-12 w-12 shrink-0"
                    rounded={entry.kind === "artist" ? "rounded-full" : "rounded-[4px]"}
                  />
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-semibold text-white">{title}</span>
                  {subtitle && <span className="mt-0.5 block truncate text-[13px] text-sub">{subtitle}</span>}
                </span>
              </button>
              {track && canLike(track) && (
                <button
                  type="button"
                  aria-label={likedOf(track) ? `Quitar ${title} de Tus me gusta` : `Guardar ${title} en Tus me gusta`}
                  onClick={() => void toggle(track)}
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-sub transition-colors hover:text-white"
                >
                  {likedOf(track) ? (
                    <span className="grid h-5 w-5 place-items-center rounded-full bg-green text-black">
                      <Check className="h-3.5 w-3.5" strokeWidth={3} />
                    </span>
                  ) : (
                    <CirclePlus className="h-5 w-5" />
                  )}
                </button>
              )}
              <button
                type="button"
                aria-label={`Quitar ${title} de Recientes`}
                onClick={() => removeRecentSearch(entry.key)}
                className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-sub transition-colors hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </li>
          );
        })}
      </ul>
      <div className="mt-3 flex justify-center">
        <button
          type="button"
          onClick={clearRecentSearches}
          className="rounded-full border border-white/25 px-4 py-1.5 text-[13px] font-bold text-white transition-colors hover:border-white"
        >
          Borrar historial de búsqueda
        </button>
      </div>
    </section>
  );
}
