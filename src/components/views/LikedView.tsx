"use client";

import { ArrowUpDown, Heart, ListChecks, Plus, Search, SlidersHorizontal } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { usePlayer } from "@/hooks/player";
import {
  getLocalLikedEntries,
  getLocalLikesVersion,
  isHiddenByUnlike,
  seedServerLikedTracks,
  setTracksLiked,
  subscribeLocalLikes,
} from "@/hooks/useLikes";
import { spAllFastStreaming } from "@/lib/api";
import AddSongsScreen from "@/components/AddSongsScreen";
import AddTracksSheet from "@/components/AddTracksSheet";
import {
  CollectionChip,
  FilterBar,
  SelectionBar,
  ShuffleToggle,
  SortSheet,
  likedSortChoices,
  sortChoiceLabel,
} from "@/components/CollectionControls";
import { useCollapsingTitle } from "@/lib/page-title";
import { useWebDesktop } from "@/lib/surface";
import { toast } from "@/lib/toast";
import { DownloadButton } from "@/components/DownloadButton";
import { humanDuration } from "@/lib/format";
import { sortLikedEntries } from "@/lib/liked-tracks";
import {
  genreLabel,
  genresFor,
  getArtistGenresVersion,
  requestArtistGenres,
  subscribeArtistGenres,
} from "@/lib/artist-genres";
import { toTrack, type SpTrack, type SpUser, type Track, type View } from "@/lib/types";
import { useSpAllFast } from "@/lib/use-sp-fast";
import {
  ErrorState,
  PlayButton,
  PlaylistModeBar,
  TableSkeleton,
  TrackTable,
  sortTracks,
  type TrackSortBy,
} from "@/components/ui";

type LikedEntry = { added_at: string; track: SpTrack };
const NO_KEYS: ReadonlySet<string> = new Set();
const LIKED_COLOR = "#2a4bcb";

export default function LikedView({ me, navigate }: { me: SpUser; navigate: (v: View) => void }) {
  const player = usePlayer();
  const webDesktop = useWebDesktop();
  // Carga PROGRESIVA: las primeras ~100 canciones llegan en 1 request (~medio
  // segundo) y el resto sigue llegando en segundo plano mientras la tabla crece.
  // La cache de useSpAllFast persiste en la pagina: reabrir la vista es instantaneo.
  const {
    items: rawLiked,
    done: likedDone,
    error: likedErr,
  } = useSpAllFast<LikedEntry>(
    "liked-all",
    (push) => spAllFastStreaming<LikedEntry>("me/tracks?limit=100&market=from_token", 10_000, push),
  );

  // Versión reactiva de los likes locales: re-render solo cuando cambian.
  const localVersion = useSyncExternalStore(subscribeLocalLikes, getLocalLikesVersion, () => 0);

  const serverEntries = useMemo(
    () =>
      rawLiked
        .filter((i) => i.track)
        .map((i) => ({ added_at: i.added_at, track: toTrack(i.track) })),
    [rawLiked],
  );

  useEffect(() => {
    // Se siembra cuando llega la carga completa (una sola vez).
    if (likedDone && serverEntries.length > 0) {
      seedServerLikedTracks(serverEntries);
    }
  }, [likedDone, serverEntries]);

  /* Mezcla memoizada: con miles de canciones no se puede reconstruir en cada
     tick del reproductor. Los unlikes locales ocultan la entrada del servidor
     al instante, sin esperar a que Spotify confirme el cambio. */
  const merged = useMemo(() => {
    const localEntries = getLocalLikedEntries();
    const seen = new Set<string>();
    const out: { added_at: string; track: Track }[] = [];
    for (const entry of [...localEntries, ...serverEntries]) {
      if (isHiddenByUnlike(entry.track)) continue;
      if (!seen.has(entry.track.key)) {
        seen.add(entry.track.key);
        out.push(entry);
      }
    }
    // Mantén arriba lo añadido más recientemente, mezclando los likes locales
    // inmediatos con el orden/fechas devueltos por Spotify.
    return sortLikedEntries(out);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverEntries, localVersion]);

  const isCtx = player.contextId === "liked";
  const shuffledCtx = isCtx && player.shuffleMode !== "off" && player.queue.length > 0;
  const allTracks = useMemo(() => merged.map((i) => i.track), [merged]);
  /* La biblioteca conserva su orden por fecha de agregado incluso mientras
     suena una cola barajada/temática; las etiquetas de reproducción no cambian
     el orden ni se mezclan como si fueran canciones recién agregadas. */
  const [filter, setFilter] = useState("");
  const q = filter.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const filterTrack = (t: Track) =>
    !q ||
    `${t.title} ${(t.artists ?? []).map((a) => a.name).join(" ")} ${t.album?.name ?? ""}`
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .includes(q);
  /* Chips de géneros REALES de Spotify (del objeto de artista), cargados por
     lotes y cacheados en localStorage. Filtran lo que se ve y se reproduce,
     sin alterar el orden real de los me gusta. */
  const genresVersion = useSyncExternalStore(
    subscribeArtistGenres,
    getArtistGenresVersion,
    () => 0,
  );
  useEffect(() => {
    // Los artistas más repetidos van primero: aunque Spotify corte la cuota a
    // mitad de carga, los chips de los géneros dominantes ya estarán listos.
    const counts = new Map<string, { name: string; n: number }>();
    for (const t of allTracks) {
      for (const a of t.artists) {
        if (!a.id) continue;
        const prev = counts.get(a.id);
        if (prev) prev.n += 1;
        else counts.set(a.id, { name: a.name, n: 1 });
      }
    }
    if (counts.size === 0) return;
    const ids = [...counts.entries()]
      .sort((x, y) => y[1].n - x[1].n)
      .map(([id, v]) => ({ id, name: v.name }));
    requestArtistGenres(ids);
  }, [allTracks]);
  const [genreFilter, setGenreFilter] = useState<string | null>(null);
  // Pantalla «Agregar a tus Me gusta» (sugerencias + búsqueda con «+»).
  const [addOpen, setAddOpen] = useState(false);
  const likedKeys = useMemo(() => new Set(allTracks.map((t) => t.key)), [allTracks]);
  const genresByTrack = useMemo(() => {
    const m = new Map<Track, string[]>();
    for (const t of allTracks) {
      const gs = new Set<string>();
      for (const a of t.artists) {
        if (!a.id) continue;
        for (const g of genresFor(a.id) ?? []) gs.add(g);
      }
      m.set(t, [...gs]);
    }
    return m;
    // genresVersion: cada lote cargado añade géneros nuevos al mapa.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allTracks, genresVersion]);
  const genreChips = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of allTracks) {
      for (const g of genresByTrack.get(t) ?? []) counts.set(g, (counts.get(g) ?? 0) + 1);
    }
    const top = [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 15)
      .map(([g]) => g);
    // El chip seleccionado nunca desaparece de la barra.
    if (genreFilter && !top.includes(genreFilter)) top.unshift(genreFilter);
    return top;
  }, [allTracks, genresByTrack, genreFilter]);
  const displayedTracks = useMemo(
    () =>
      q || genreFilter
        ? allTracks.filter(
            (t) =>
              filterTrack(t) &&
              (!genreFilter || (genresByTrack.get(t) ?? []).includes(genreFilter)),
          )
        : allTracks,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allTracks, q, genreFilter, genresByTrack],
  );
  const addedAtsByTrack = useMemo(() => {
    const m = new Map<Track, string>();
    merged.forEach((e) => m.set(e.track, e.added_at));
    return m;
  }, [merged]);
  // Orden visual por parámetros predefinidos (no destructivo: no toca el
  // orden real de "Tus me gusta" de Spotify; solo lo que se ve y se
  // reproduce).
  const [sortBy, setSortBy] = useState<TrackSortBy>("original");
  const sortedTracks = useMemo(
    () => sortTracks(displayedTracks, sortBy, (t) => Date.parse(addedAtsByTrack.get(t) ?? "") || 0),
    [displayedTracks, sortBy, addedAtsByTrack],
  );
  /* Base de los modos: la lista real de «Tus me gusta» (con filtro y orden
     visual), nunca la cola transformada. Si se pasa la cola viva, apagar el
     modo deja como «original» la mezcla anterior y sus insignias se quedan. */
  const modeBarTracks = useMemo(
    () =>
      sortTracks(
        displayedTracks,
        sortBy,
        (t) => Date.parse(addedAtsByTrack.get(t) ?? "") || 0,
      ),
    [displayedTracks, sortBy, addedAtsByTrack],
  );
  const sortChoices = likedSortChoices();
  const sortLabel = sortChoiceLabel(sortChoices, sortBy);
  const [sortOpen, setSortOpen] = useState(false);
  // «Filtrar»: barra flotante con los géneros reales de la lista.
  const [filterOpen, setFilterOpen] = useState(false);
  // «Seleccionar»: casillas + barra con acciones para varias a la vez.
  const [selection, setSelection] = useState<ReadonlySet<string> | null>(null);
  const selecting = selection !== null;
  const selectedKeys = selection ?? NO_KEYS;
  const [addSelectedOpen, setAddSelectedOpen] = useState(false);
  const selectedTracks = useMemo(
    () => (selectedKeys.size ? sortedTracks.filter((t) => selectedKeys.has(t.key)) : []),
    [sortedTracks, selectedKeys],
  );
  const toggleSelected = (key: string) =>
    setSelection((previous) => {
      const keys = new Set(previous ?? NO_KEYS);
      if (keys.has(key)) keys.delete(key);
      else keys.add(key);
      return keys;
    });
  const allSelected = sortedTracks.length > 0 && selectedTracks.length >= sortedTracks.length;
  const queueSelected = () => {
    if (!selectedTracks.length) return;
    player.addTracksToQueue(selectedTracks);
    toast(selectedTracks.length === 1 ? "Se agregó a la fila" : `Se agregaron ${selectedTracks.length} a la fila`);
    setSelection(null);
  };
  const unlikeSelected = () => {
    const list = selectedTracks;
    if (!list.length) return;
    setSelection(null);
    const dates = new Map(list.map((t) => [t.key, addedAtsByTrack.get(t)]));
    void setTracksLiked(list, false);
    toast(list.length === 1 ? `«${list[0]!.title}» quitada de Tus me gusta` : `${list.length} canciones quitadas de Tus me gusta`, {
      action: { label: "Deshacer", fn: () => void setTracksLiked(list, true, (t) => dates.get(t.key)) },
    });
  };
  // Al bajar, «Tus me gusta» pasa a la barra de arriba (como Spotify).
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  useCollapsingTitle(titleRef, "Tus me gusta", LIKED_COLOR);
  const addedAts = useMemo(
    () => sortedTracks.map((t) => addedAtsByTrack.get(t)),
    [sortedTracks, addedAtsByTrack],
  );
  const total = useMemo(
    () => displayedTracks.reduce((a, t) => a + t.durationMs, 0),
    [displayedTracks],
  );
  const playing = isCtx && !player.paused;

  return (
    <div data-tour="liked-view">
      {/* Cabecera estilo Spotify. Teléfono: degradado azul con búsqueda arriba (app de Spotify).
          PC (md+): portada morada con corazón a la izquierda y título enorme (Spotify web);
          play primero y búsqueda debajo. Mismo DOM, reordenado con `order`. */}
      <div className="flex flex-col bg-gradient-to-b from-[#2a4bcb] via-[#1d349b]/65 to-transparent px-4 pb-1 pt-4 md:from-[#5038a0] md:via-[#3b2a78]/60 md:px-6 md:pt-10">
        {allTracks.length > 0 && (
          <div className="order-1 flex items-center gap-2 md:order-4 md:mt-5">
            <div className="flex h-11 min-w-0 flex-1 items-center gap-2.5 rounded-lg bg-white/15 px-3.5 sm:max-w-md">
              <Search className="h-4 w-4 shrink-0 text-white/80" />
              <input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Buscar en la playlist"
                aria-label="Buscar en tus me gusta"
                className="w-full bg-transparent text-[15px] text-white placeholder:text-white/70 focus:outline-none"
              />
              {filter && (
                <button
                  type="button"
                  onClick={() => setFilter("")}
                  aria-label="Limpiar búsqueda"
                  className="shrink-0 text-white/70 hover:text-white"
                >
                  ✕
                </button>
              )}
            </div>
          </div>
        )}

        <div className="order-2 md:order-1 md:flex md:items-end md:gap-6">
          <span aria-hidden className="hidden h-56 w-56 shrink-0 place-items-center rounded-[4px] bg-gradient-to-br from-liked-1 to-liked-2 shadow-[0_20px_60px_rgba(0,0,0,0.6)] md:grid xl:h-60 xl:w-60">
            <Heart className="h-20 w-20 fill-white text-white" />
          </span>
          <div className="min-w-0 md:flex-1 md:pb-1">
            <p className="hidden text-sm font-medium text-white md:block">Playlist</p>
            <h1 ref={titleRef} className="mt-8 text-[32px] font-extrabold leading-tight tracking-tight md:mt-1 md:text-[clamp(2.5rem,5.5vw,5.75rem)] md:font-black md:leading-[1.05]">
              Tus me gusta
            </h1>
            <p className="mt-1.5 text-sm font-medium text-white/75 md:mt-3">
              <b className="font-semibold text-white">{me.display_name}</b>
              {(rawLiked.length > 0 || likedDone) &&
                ` · ${displayedTracks.length} canciones${total ? `, ${humanDuration(total)}` : ""}`}
            </p>
          </div>
        </div>

        {allTracks.length > 0 && (
          <>
            {/* Descarga a la izquierda; aleatorio y play a la derecha (en PC, play primero). */}
            <div className="order-3 mt-3 flex items-center justify-between gap-3 md:order-2 md:mt-6 md:flex-row-reverse md:justify-end md:gap-5">
              <DownloadButton tracks={allTracks} disabled={!likedDone} compact />
              <div className="flex shrink-0 items-center gap-1 md:flex-row-reverse md:gap-4">
                <ShuffleToggle tracks={modeBarTracks} contextId="liked" loading={!likedDone} />
                <PlayButton
                  className="h-14 w-14 shrink-0"
                  playing={playing}
                  label="Reproducir Tus me gusta"
                  onClick={() => (isCtx ? player.toggle() : player.play(sortedTracks, 0, "liked"))}
                />
              </div>
            </div>
            {/* Píldoras deslizables, como en Spotify: Agregar · Filtrar · Ordenar · Seleccionar. */}
            <div className="no-scrollbar order-4 -mx-4 mt-3 flex items-center gap-2 overflow-x-auto px-4 md:order-3 md:-mx-6 md:px-6">
              <CollectionChip
                icon={Plus}
                label="Agregar"
                title="Agregar a esta playlist"
                onClick={() => setAddOpen(true)}
              />
              {/* Géneros reales de Spotify: la barra «Filtrar» los muestra abajo, como sus moods. */}
              {(genreChips.length > 1 || genreFilter) && (
                <CollectionChip
                  icon={SlidersHorizontal}
                  label={genreFilter ? `Filtrar: ${genreLabel(genreFilter)}` : "Filtrar"}
                  pressed={filterOpen || Boolean(genreFilter)}
                  onClick={() => setFilterOpen((open) => !open)}
                />
              )}
              <CollectionChip
                icon={ArrowUpDown}
                label={sortLabel ? `Ordenar: ${sortLabel}` : "Ordenar"}
                onClick={() => setSortOpen(true)}
              />
              <CollectionChip
                icon={ListChecks}
                label="Seleccionar"
                pressed={selecting}
                onClick={() => setSelection(selecting ? null : new Set())}
              />
            </div>
            <div className="order-5 mt-2 pb-3 md:order-6">
              <PlaylistModeBar tracks={modeBarTracks} contextId="liked" loading={!likedDone} besidePlay />
            </div>
          </>
        )}
      </div>

      {addOpen && (
        <AddSongsScreen
          title="Agregar a tus Me gusta"
          seeds={allTracks}
          excludeKeys={likedKeys}
          onClose={() => setAddOpen(false)}
        />
      )}
      {sortOpen && (
        <SortSheet
          value={sortBy}
          choices={sortChoices}
          onChange={setSortBy}
          onClose={() => setSortOpen(false)}
        />
      )}
      {addSelectedOpen && (
        <AddTracksSheet
          tracks={selectedTracks}
          onClose={() => setAddSelectedOpen(false)}
          onDone={() => setSelection(null)}
        />
      )}
      {likedErr && allTracks.length === 0 ? (
        <ErrorState title="No pudimos cargar tus me gusta" text="Vuelve a intentarlo en unos segundos." />
      ) : !likedDone && allTracks.length === 0 ? (
        <TableSkeleton />
      ) : allTracks.length === 0 ? (
        <ErrorState title="Aún no tienes canciones guardadas" text="Toca el corazón en cualquier canción y aparecerá aquí (y en tu Spotify)." />
      ) : displayedTracks.length === 0 ? (
        <div className="mx-4 my-8 rounded-xl border border-dashed border-white/10 p-8 text-center md:mx-6">
          <p className="font-bold text-white">
            Sin resultados para «
            {filter.trim() || (genreFilter ? genreLabel(genreFilter) : filter)}
            »
          </p>
          <p className="mt-1 text-xs text-sub">
            {genreFilter
              ? "Prueba con otro género o quita el filtro."
              : "Prueba con otro título, artista o álbum."}
          </p>
        </div>
      ) : (
        <TrackTable
          tracks={sortedTracks}
          addedAts={shuffledCtx ? undefined : addedAts}
          showDate
          onPlayRow={(i) => {
            const track = sortedTracks[i];
            const queueIndex = shuffledCtx && track
              ? player.queue.findIndex((queued) => queued.key === track.key)
              : -1;
            if (queueIndex >= 0) player.playAt(queueIndex);
            else player.play(sortedTracks, i, "liked");
          }}
          onOpenAlbum={(id) => navigate({ type: "album", id })}
          onOpenArtist={(id) => navigate({ type: "artist", id })}
          selectMode={selecting}
          selectedKeys={selectedKeys}
          onToggleSelect={(t) => toggleSelected(t.key)}
          /* Mantener pulsada una canción empieza a seleccionar (en PC queda el arrastre a playlists). */
          onLongPress={webDesktop ? undefined : (t) => setSelection(new Set([t.key]))}
        />
      )}

      {/* Barras flotantes sobre el reproductor: selección o filtros por género. */}
      {selecting && (
        <SelectionBar
          count={selectedTracks.length}
          total={sortedTracks.length}
          onExit={() => setSelection(null)}
          onToggleAll={() => setSelection(allSelected ? new Set() : new Set(sortedTracks.map((t) => t.key)))}
          actions={[
            { id: "playlist", label: "Agregar a playlist", onClick: () => setAddSelectedOpen(true) },
            { id: "queue", label: "Agregar a la fila", onClick: queueSelected },
            { id: "remove", label: "Eliminar", ariaLabel: "Quitar de Tus me gusta", danger: true, onClick: unlikeSelected },
          ]}
        />
      )}
      {filterOpen && !selecting && (
        <FilterBar
          chips={genreChips}
          active={genreFilter}
          labelOf={genreLabel}
          onPick={setGenreFilter}
          onClose={() => {
            setGenreFilter(null);
            setFilterOpen(false);
          }}
        />
      )}
    </div>
  );
}
