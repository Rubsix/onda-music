"use client";

import { Clapperboard, LoaderCircle, Music2, SearchX } from "lucide-react";
import { useDeferredValue, useEffect, useMemo, useRef, useState, type CSSProperties, type TouchEvent } from "react";
import useSWR from "swr";
import { usePlayer } from "@/hooks/player";
import { pickImage, toTrack, type SearchResults, type Track, type View } from "@/lib/types";
import { recordSearch } from "@/lib/search-history";
import { queryEntry, recordRecentSearch, useRecentSearches } from "@/lib/recent-searches";
import { useWebDesktop } from "@/lib/surface";
import SearchRecents from "@/components/views/SearchRecents";
import SearchSuggestions from "@/components/views/SearchSuggestions";
import { dedupeYouTubeTracks } from "@/lib/youtube-search";
import { useYouTubeMode } from "@/lib/youtube-mode";
import { apiFetch } from "@/lib/backend";
import { CardGrid, Cover, EntityCard, ErrorState, SectionHead, TrackTable } from "@/components/ui";

interface YouTubeSearchResponse {
  tracks: Track[];
  videos: Track[];
}

const GENRES = [
  ["Pop", "#e13300", "🎤"], ["Reguetón", "#e61e32", "🔥"], ["Rock", "#b026c1", "🎸"], ["Hip-Hop", "#ba5d07", "🎧"],
  ["Latina", "#e1118c", "💃"], ["Electrónica", "#148a08", "🎛️"], ["Indie", "#0d73ec", "🌙"], ["R&B", "#8d67ab", "💜"],
  ["Cumbia", "#608108", "🪗"], ["Jazz", "#f59b23", "🎷"], ["Metal", "#6f1313", "🤘"], ["Lo-fi", "#477d95", "☕"],
  ["Clásica", "#7d4b32", "🎻"], ["K-Pop", "#0d7373", "🌸"], ["Salsa", "#dc148c", "🕺"], ["Para entrenar", "#1e3264", "💪"],
] as const;

/* Convierte el título de una canción en una etiqueta corta estilo #hashtag. */
function trackHashtag(track: Track): string {
  const base = (track.title || track.artists[0]?.name || "música")
    .replace(/\s*[([].*$/, "")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .join("")
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
  return `#${base || "música"}`;
}

/* Tarjeta de categoría estilo Spotify: color plano + lámina girada con un emoji. */
function BrowseCard({
  title,
  color,
  emoji,
  onClick,
  tall = false,
}: {
  title: string;
  color: string;
  emoji: string;
  onClick: () => void;
  tall?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`relative ${tall ? "h-28" : "h-24"} overflow-hidden rounded-lg p-3.5 text-left transition-[filter,transform] duration-150 hover:brightness-110 active:scale-[0.97]`}
      style={{ backgroundColor: color }}
    >
      <span className="relative z-10 block max-w-[72%] text-base font-extrabold leading-tight text-white drop-shadow-sm">
        {title}
      </span>
      <span
        aria-hidden
        className="absolute -bottom-2 -right-3 grid h-[4.5rem] w-[4.5rem] rotate-[25deg] place-items-center rounded-lg bg-black/25 text-[2rem] shadow-[0_6px_14px_rgba(0,0,0,0.45)]"
      >
        {emoji}
      </span>
    </button>
  );
}

export default function SearchView({
  query,
  setQuery,
  typeQuery,
  submitted = true,
  active = false,
  navigate,
  discoveries = [],
}: {
  query: string;
  /** Confirma la búsqueda (muestra resultados completos). */
  setQuery: (q: string) => void;
  /** Rellena la caja sin confirmar (flecha «↖» de las sugerencias). */
  typeQuery?: (q: string) => void;
  /** Mientras se escribe (false) solo se muestran sugerencias; los
      resultados completos aparecen al confirmar con Enter o la lupa. */
  submitted?: boolean;
  /** Caja de búsqueda tocada (sin escribir): pantalla completa de
      «Recientes», como Spotify. Sin activar se ve la exploración. */
  active?: boolean;
  navigate: (v: View) => void;
  /** Descubrimientos diarios para el carrusel «Descubre algo nuevo para ti». */
  discoveries?: Track[];
}) {
  const player = usePlayer();
  const prefetch = player.prefetch;
  const prefetchMatch = player.prefetchMatch;
  /* Reproducir desde resultados también alimenta «Recientes» (captura 1). */
  const playFromResults = (list: Track[], i: number, ctx: string) => {
    const t = list[i];
    if (t) {
      recordRecentSearch({ kind: "track", key: t.key, track: t });
      player.prefetch(t);
    }
    player.play(list, i, ctx);
  };
  const youtubeMode = useYouTubeMode();
  // Escribo al instante y dejo que React difiera el render: la caja nunca se congela.
  const deferredQuery = useDeferredValue(query.trim());
  const recentSearches = useRecentSearches();
  // En PC (como Spotify web) la caja muestra «Explorar todo» con las búsquedas recientes arriba.
  const webDesktop = useWebDesktop();
  // PC: resultados mientras escribes (Spotify web). Teléfono: sugerencias hasta confirmar (app de Spotify).
  const live = submitted || webDesktop;
  const [dq, setDq] = useState(deferredQuery);
  const [activeYouTubeTab, setActiveYouTubeTab] = useState<"songs" | "videos">("songs");
  const swipeStart = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    const touch = event.touches[0];
    if (touch) swipeStart.current = { x: touch.clientX, y: touch.clientY };
  };
  const onTouchEnd = (event: TouchEvent<HTMLDivElement>) => {
    const start = swipeStart.current;
    const touch = event.changedTouches[0];
    swipeStart.current = null;
    if (!start || !touch) return;
    const deltaX = touch.clientX - start.x;
    const deltaY = touch.clientY - start.y;
    if (Math.abs(deltaX) < 64 || Math.abs(deltaX) < Math.abs(deltaY) * 1.25) return;
    setActiveYouTubeTab(deltaX > 0 ? "videos" : "songs");
  };

  useEffect(() => {
    // Debounce corto (150 ms): suficiente para no pedir en cada tecla,
    // imperceptible para el usuario.
    const t = setTimeout(() => setDq(deferredQuery), 150);
    return () => clearTimeout(t);
  }, [deferredQuery]);

  const { data, error } = useSWR<SearchResults>(
    live && dq ? `search?q=${encodeURIComponent(dq)}&type=track,artist,album&limit=20&market=from_token` : null,
    {
      // Mantiene los resultados anteriores visibles mientras llegan los nuevos:
      // no hay parpadeo de skeletons ni saltos de layout.
      keepPreviousData: true,
      revalidateOnFocus: false,
      shouldRetryOnError: false,
      dedupingInterval: 60_000,
    },
  );
  const youtubeSearchEnabled = live && youtubeMode && dq.length >= 2;
  const youtubeVideosEnabled = youtubeSearchEnabled && activeYouTubeTab === "videos";
  // Canciones y videos son búsquedas independientes: al abrir Canciones no
  // esperamos otra consulta de YouTube para Videos, que es una pantalla aparte.
  const { data: youtubeSongsData, error: youtubeSongsError, isLoading: youtubeSongsLoading } = useSWR<YouTubeSearchResponse>(
    youtubeSearchEnabled ? `youtube-search:songs:${encodeURIComponent(dq)}` : null,
    async () => {
      const response = await apiFetch(`/api/yt/search?q=${encodeURIComponent(dq)}&kind=songs`);
      if (!response.ok) throw new Error(`YouTube song search failed (${response.status})`);
      return response.json() as Promise<YouTubeSearchResponse>;
    },
    { keepPreviousData: false, revalidateOnFocus: false, shouldRetryOnError: false, dedupingInterval: 60_000 },
  );
  const { data: youtubeVideosData, error: youtubeVideosError, isLoading: youtubeVideosLoading } = useSWR<YouTubeSearchResponse>(
    youtubeVideosEnabled ? `youtube-search:videos:${encodeURIComponent(dq)}` : null,
    async () => {
      const response = await apiFetch(`/api/yt/search?q=${encodeURIComponent(dq)}&kind=videos`);
      if (!response.ok) throw new Error(`YouTube video search failed (${response.status})`);
      return response.json() as Promise<YouTubeSearchResponse>;
    },
    { keepPreviousData: false, revalidateOnFocus: false, shouldRetryOnError: false, dedupingInterval: 60_000 },
  );

  /* Historial de TEXTOS buscados (alimenta las sugerencias): solo se
     registra al CONFIRMAR la búsqueda, no mientras se escribe. */
  const recordedRef = useRef(new Set<string>());
  useEffect(() => {
    if (!submitted || !dq || dq.length < 3 || (data === undefined && !error)) return;
    if (recordedRef.current.has(dq)) return;
    recordedRef.current.add(dq);
    recordSearch(dq);
    // La búsqueda confirmada también aparece en «Recientes» (fila con lupa).
    recordRecentSearch(queryEntry(dq));
  }, [submitted, dq, data, error]);

  const tracks = useMemo(
    () => (data?.tracks?.items ?? []).filter((t) => t?.id).map((t) => toTrack(t)),
    [data],
  );
  const youtubeTracks = useMemo(
    () => (youtubeMode ? dedupeYouTubeTracks(youtubeSongsData?.tracks ?? []).slice(0, 15) : []),
    [youtubeSongsData, youtubeMode],
  );
  const youtubeVideos = useMemo(
    () => (youtubeMode ? dedupeYouTubeTracks(youtubeVideosData?.videos ?? []).slice(0, 15) : []),
    [youtubeVideosData, youtubeMode],
  );
  const artists = useMemo(() => data?.artists?.items ?? [], [data]);
  const albums = useMemo(() => data?.albums?.items ?? [], [data]);
  const playlists = useMemo(() => data?.playlists?.items ?? [], [data]);
  const best = artists[0];
  const searchComplete =
    (data !== undefined || Boolean(error)) &&
    (!youtubeSearchEnabled || youtubeSongsData !== undefined || Boolean(youtubeSongsError));
  const hasSearchResults = tracks.length > 0 || youtubeTracks.length > 0 || youtubeVideos.length > 0 || artists.length > 0 || albums.length > 0 || playlists.length > 0;

  // Calienta únicamente lo visible y probable. Buscar canciones ya resolvía
  // 21 pistas (incluidos videos ocultos) y competía con el toque del usuario.
  useEffect(() => {
    const toPrefetch = !youtubeSearchEnabled
      ? tracks.slice(0, 3)
      : activeYouTubeTab === "videos"
        ? youtubeVideos.slice(0, 2)
        : [...youtubeTracks.slice(0, 2), ...tracks.slice(0, 1)];
    if (toPrefetch.length === 0) return;
    const id = window.setTimeout(() => {
      toPrefetch.forEach((track) => prefetch(track));
    }, 120);
    // Más abajo solo se adelanta la BÚSQUEDA de la coincidencia (sin audio): es el paso
    // lento y el que decide la versión correcta. Va después de las primeras para no
    // competir con ellas en la cola de precarga nativa.
    const matchAhead = !youtubeSearchEnabled ? tracks.slice(3, 8)
      : activeYouTubeTab !== "videos" ? tracks.slice(1, 6) : [];
    const matchId = matchAhead.length && prefetchMatch
      ? window.setTimeout(() => matchAhead.forEach((track) => prefetchMatch(track)), 450)
      : undefined;
    return () => { window.clearTimeout(id); if (matchId !== undefined) window.clearTimeout(matchId); };
  }, [activeYouTubeTab, tracks, youtubeTracks, youtubeVideos, youtubeSearchEnabled, prefetch, prefetchMatch]);

  if (!deferredQuery) {
    /* Caja tocada sin texto en el teléfono: pantalla completa de «Recientes» (menú 2).
       Sin búsquedas recientes no hay nada que mostrar: se queda la exploración. */
    if (active && !webDesktop && recentSearches.length > 0) {
      return (
        <div className="px-4 pt-2 md:px-6">
          <SearchRecents navigate={navigate} onSearch={setQuery} />
        </div>
      );
    }
    const discoverRow = discoveries.filter((t) => t.image).slice(0, 12);
    return (
      <div className="px-4 pt-2 md:px-6">
        {webDesktop && recentSearches.length > 0 && (
          <div className="mb-7"><SearchRecents navigate={navigate} onSearch={setQuery} /></div>
        )}
        {/* Accesos directos, como las tarjetas grandes de Spotify */}
        <div className="mb-7 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
          <BrowseCard title="Música" color="#e8115b" emoji="🎵" onClick={() => setQuery("Éxitos del momento")} />
          <BrowseCard title="DJ Livi" color="#27856a" emoji="✨" onClick={() => navigate({ type: "dj" })} />
          <BrowseCard title="Buzón musical" color="#283ea3" emoji="🎁" onClick={() => navigate({ type: "buzon" })} />
          <BrowseCard title="Novedades" color="#8400e7" emoji="🔔" onClick={() => navigate({ type: "notifications" })} />
        </div>

        {/* Carrusel de descubrimientos con portadas grandes */}
        {discoverRow.length > 0 && (
          <section className="mb-7">
            <h2 className="mb-3 text-xl font-extrabold tracking-tight">Descubre algo nuevo para ti</h2>
            <div className="-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-2 md:mx-0 md:px-0 [&::-webkit-scrollbar]:hidden">
              {discoverRow.map((track, i) => (
                <button
                  key={track.key}
                  type="button"
                  onClick={() => player.play(discoverRow, i, "search-discover")}
                  className="relative h-56 w-36 shrink-0 snap-start overflow-hidden rounded-xl bg-card text-left transition-transform duration-150 active:scale-[0.97] md:h-60 md:w-40"
                  style={{ backgroundImage: `url(${track.image})`, backgroundSize: "cover", backgroundPosition: "center" } as CSSProperties}
                  aria-label={`Reproducir ${track.title}`}
                >
                  <span aria-hidden className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-black/85 to-transparent" />
                  <span className="absolute inset-x-2.5 bottom-2.5">
                    <span className="block truncate text-base font-extrabold text-white">{trackHashtag(track)}</span>
                    <span className="mt-0.5 block truncate text-xs font-medium text-white/70">
                      {track.artists[0]?.name ?? ""}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Hecho a tu medida */}
        <div className="mb-7 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
          <BrowseCard title="Creado para ti" color="#7358ff" emoji="💿" onClick={() => navigate({ type: "taste" })} />
          <BrowseCard title="Tu historial" color="#006450" emoji="🕒" onClick={() => navigate({ type: "history" })} />
        </div>

        <h2 className="mb-3 text-xl font-extrabold tracking-tight">Explorar todo</h2>
        <div className="grid grid-cols-2 gap-3 pb-4 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
          {GENRES.map(([name, color, emoji]) => (
            <BrowseCard key={name} title={name} color={color} emoji={emoji} tall onClick={() => setQuery(name)} />
          ))}
        </div>
      </div>
    );
  }

  /* Mientras se escribe (sin confirmar): SOLO sugerencias, como Spotify. */
  if (!live) {
    return <SearchSuggestions query={query} onSubmit={setQuery} onType={typeQuery ?? setQuery} navigate={navigate} />;
  }

  return (
    <div
      className="touch-pan-y px-4 pt-2 md:px-6"
      onTouchStart={youtubeSearchEnabled ? onTouchStart : undefined}
      onTouchEnd={youtubeSearchEnabled ? onTouchEnd : undefined}
    >
      {youtubeSearchEnabled && (
        <>
          <div role="tablist" aria-label="Tipo de búsqueda de YouTube" className="mb-5 grid grid-cols-2 gap-1 rounded-xl bg-white/5 p-1">
            <button
              type="button"
              role="tab"
              aria-selected={activeYouTubeTab === "songs"}
              onClick={() => setActiveYouTubeTab("songs")}
              className={`flex min-h-11 items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-bold transition-colors ${activeYouTubeTab === "songs" ? "bg-white/15 text-white" : "text-sub hover:text-white"}`}
            >
              <Music2 className="h-4 w-4" /> Canciones
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeYouTubeTab === "videos"}
              onClick={() => setActiveYouTubeTab("videos")}
              className={`flex min-h-11 items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-bold transition-colors ${activeYouTubeTab === "videos" ? "bg-white/15 text-white" : "text-sub hover:text-white"}`}
            >
              <Clapperboard className="h-4 w-4" /> Videos
            </button>
          </div>
          {activeYouTubeTab === "songs" ? (
            <section className="mb-8" role="tabpanel" aria-label="Canciones">
              <SectionHead title="Canciones de YouTube Music" />
              <p className="mb-3 flex items-center gap-2 px-1 text-xs text-sub">
                <Music2 className="h-4 w-4 text-green" />
                Búsqueda independiente: estas canciones se reproducen desde YouTube y se guardan solo en ONDA.
              </p>
              {youtubeSongsLoading && (
                <p className="flex items-center gap-2 px-1 py-4 text-sm text-sub" role="status">
                  <LoaderCircle className="h-4 w-4 animate-spin" /> Buscando canciones…
                </p>
              )}
              {youtubeSongsError && !youtubeSongsLoading && (
                <p className="rounded-lg bg-white/5 px-4 py-3 text-sm text-sub" role="status">
                  No se pudieron cargar las canciones de YouTube. Puedes seguir buscando en Spotify.
                </p>
              )}
              {!youtubeSongsLoading && !youtubeSongsError && youtubeTracks.length > 0 && (
                <TrackTable
                  tracks={youtubeTracks}
                  showHeader={false}
                  showAlbum={false}
                  onPlayRow={(i) => playFromResults(youtubeTracks, i, `youtube-search:${dq}`)}
                />
              )}
              {!youtubeSongsLoading && !youtubeSongsError && youtubeSongsData && youtubeTracks.length === 0 && (
                <p className="rounded-lg bg-white/5 px-4 py-3 text-sm text-sub" role="status">
                  No encontramos canciones para «{dq}» en YouTube Music.
                </p>
              )}
            </section>
          ) : (
            <section className="mb-8" role="tabpanel" aria-label="Videos">
              <SectionHead title="Videos de YouTube" />
              <p className="mb-3 flex items-center gap-2 px-1 text-xs text-sub">
                <Clapperboard className="h-4 w-4 text-red-300" />
                Videos, presentaciones y otros contenidos del catálogo de YouTube.
              </p>
              {youtubeVideosLoading && (
                <p className="flex items-center gap-2 px-1 py-4 text-sm text-sub" role="status">
                  <LoaderCircle className="h-4 w-4 animate-spin" /> Buscando videos en YouTube…
                </p>
              )}
              {youtubeVideosError && !youtubeVideosLoading && (
                <p className="rounded-lg bg-white/5 px-4 py-3 text-sm text-sub" role="status">
                  No se pudieron cargar los videos de YouTube.
                </p>
              )}
              {!youtubeVideosLoading && !youtubeVideosError && youtubeVideos.length > 0 && (
                <TrackTable
                  tracks={youtubeVideos}
                  showHeader={false}
                  showAlbum={false}
                  onPlayRow={(i) => playFromResults(youtubeVideos, i, `youtube-search:${dq}:videos`)}
                />
              )}
              {!youtubeVideosLoading && !youtubeVideosError && youtubeVideosData && youtubeVideos.length === 0 && (
                <p className="rounded-lg bg-white/5 px-4 py-3 text-sm text-sub" role="status">
                  No encontramos videos para «{dq}» en YouTube.
                </p>
              )}
            </section>
          )}
        </>
      )}
      {(!youtubeSearchEnabled || activeYouTubeTab === "songs") && (
        <>
          {error && <ErrorState title="La búsqueda falló" text="Spotify no respondió. Inténtalo de nuevo." />}
          {searchComplete && !hasSearchResults && !youtubeSearchEnabled && (
            <div className="flex flex-col items-center gap-3 py-20 text-center">
              <SearchX className="h-10 w-10 text-dim" />
              <p className="text-lg font-bold">No encontramos resultados para «{dq}»</p>
            </div>
          )}

          {(best || tracks.length > 0) && (
            <div className="mb-8 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
              {best && (
                <section>
                  <SectionHead title="Resultado principal" />
                  <button
                    type="button"
                    onClick={() => {
                      recordRecentSearch({ kind: "artist", key: `artist:${best.id}`, id: best.id, title: best.name, subtitle: "Artista", image: pickImage(best.images, "md") });
                      navigate({ type: "artist", id: best.id });
                    }}
                    className="w-full rounded-lg bg-card p-5 text-left transition-colors hover:bg-cardh"
                  >
                    <Cover src={pickImage(best.images, "md")} alt={best.name} className="mb-5 h-24 w-24 shadow-2xl" rounded="rounded-full" />
                    <p className="mb-2 truncate text-3xl font-extrabold">{best.name}</p>
                    <span className="rounded-full bg-black/50 px-3 py-1 text-xs font-bold">Artista</span>
                  </button>
                </section>
              )}
              {tracks.length > 0 && (
                <section>
                  <SectionHead title="Canciones" />
                  <TrackTable
                    tracks={tracks.slice(0, 5)}
                    showHeader={false}
                    showAlbum={false}
                    onPlayRow={(i) => playFromResults(tracks, i, `search:${dq}`)}
                    onOpenArtist={(a) => navigate({ type: "artist", id: a })}
                  />
                </section>
              )}
            </div>
          )}

          {tracks.length > 5 && (
            <section className="mb-8">
              <TrackTable
                tracks={tracks.slice(5)}
                showHeader={false}
                onPlayRow={(i) => playFromResults(tracks, i + 5, `search:${dq}`)}
                onOpenAlbum={(a) => navigate({ type: "album", id: a })}
                onOpenArtist={(a) => navigate({ type: "artist", id: a })}
              />
            </section>
          )}

          {artists.length > 0 && (
            <section className="mb-8">
              <SectionHead title="Artistas" />
              <CardGrid>
                {artists.map((a) => (
                  <EntityCard
                    key={a.id}
                    image={pickImage(a.images, "md")}
                    title={a.name}
                    subtitle="Artista"
                    round
                    onOpen={() => {
                      recordRecentSearch({ kind: "artist", key: `artist:${a.id}`, id: a.id, title: a.name, subtitle: "Artista", image: pickImage(a.images, "md") });
                      navigate({ type: "artist", id: a.id });
                    }}
                  />
                ))}
              </CardGrid>
            </section>
          )}

          {albums.length > 0 && (
            <section className="mb-8">
              <SectionHead title="Álbumes" />
              <CardGrid>
                {albums.map((al) => (
                  <EntityCard
                    key={al.id ?? al.name}
                    image={pickImage(al.images, "md")}
                    title={al.name}
                    subtitle={`${al.release_date?.slice(0, 4) ?? ""} · ${(al.artists ?? []).map((a) => a.name).join(", ")}`}
                    onOpen={() => {
                      if (!al.id) return;
                      recordRecentSearch({ kind: "album", key: `album:${al.id}`, id: al.id, title: al.name, subtitle: `Álbum • ${(al.artists ?? []).map((a) => a.name).join(", ")}`, image: pickImage(al.images, "md") });
                      navigate({ type: "album", id: al.id });
                    }}
                  />
                ))}
              </CardGrid>
            </section>
          )}

          {playlists.length > 0 && (
            <section className="mb-6">
              <SectionHead title="Playlists" />
              <CardGrid>
                {playlists.map((pl) => (
                  <EntityCard
                    key={pl.id}
                    image={pickImage(pl.images, "md")}
                    title={pl.name}
                    subtitle={`De ${pl.owner?.display_name ?? "Spotify"}`}
                    onOpen={() => {
                      recordRecentSearch({ kind: "playlist", key: `playlist:${pl.id}`, id: pl.id, title: pl.name, subtitle: `Playlist • ${pl.owner?.display_name ?? "Spotify"}`, image: pickImage(pl.images, "md") });
                      navigate({ type: "playlist", id: pl.id });
                    }}
                  />
                ))}
              </CardGrid>
            </section>
          )}
        </>
      )}
    </div>
  );
}
