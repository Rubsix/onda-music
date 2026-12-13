"use client";

import { ChevronDown, ChevronUp, Loader2, Radio } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import useSWR from "swr";
import { usePlayer } from "@/hooks/player";
import { useSaved } from "@/hooks/useSaved";
import {
  albumEditionGroupKey,
  countAlbumEditions,
  filterAndSortArtistDiscography,
  loadArtistDiscography,
  type ArtistDiscographyFilter,
  type ArtistDiscographyOrder,
} from "@/lib/artist-discography";
import { artistTracks } from "@/lib/reco";
import {
  pickImage,
  toTrack,
  type SpAlbumLite,
  type SpArtist,
  type SpTrack,
  type View,
} from "@/lib/types";
import {
  CardGrid,
  EntityCard,
  ErrorState,
  PlayButton,
  SectionHead,
  TableSkeleton,
  TrackTable,
} from "@/components/ui";

interface ArtistOverviewData extends SpArtist {
  monthlyListeners?: number | null;
  biography?: string | null;
  topTracks?: SpTrack[];
  albums?: SpAlbumLite[];
  relatedArtists?: SpArtist[];
}

const EMPTY_ALBUMS: SpAlbumLite[] = [];

function albumTypeLabel(type: string | undefined): string {
  switch (type?.toLowerCase()) {
    case "single": return "Sencillo";
    case "ep": return "EP";
    case "compilation": return "Compilación";
    default: return "Álbum";
  }
}

export default function ArtistView({ id, navigate }: { id: string; navigate: (v: View) => void }) {
  const player = usePlayer();
  const [expandedDiscographyFor, setExpandedDiscographyFor] = useState<string | null>(null);
  const [savedDiscographyControls, setSavedDiscographyControls] = useState<{
    artistId: string;
    filter: ArtistDiscographyFilter;
    order: ArtistDiscographyOrder;
  }>(() => ({ artistId: id, filter: "all", order: "newest" }));
  const discographyControls = savedDiscographyControls.artistId === id
    ? savedDiscographyControls
    : { artistId: id, filter: "all" as const, order: "newest" as const };
  const discographyFilter = discographyControls.filter;
  const discographyOrder = discographyControls.order;
  const setDiscographyFilter = (filter: ArtistDiscographyFilter) => {
    setSavedDiscographyControls((previous) => ({
      artistId: id,
      filter,
      order: previous.artistId === id ? previous.order : "newest",
    }));
  };
  const setDiscographyOrder = (order: ArtistDiscographyOrder) => {
    setSavedDiscographyControls((previous) => ({
      artistId: id,
      filter: previous.artistId === id ? previous.filter : "all",
      order,
    }));
  };
  const radioTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showAllAlbums = expandedDiscographyFor === id;

  useEffect(() => () => {
    if (radioTimerRef.current) clearTimeout(radioTimerRef.current);
  }, []);
  const { data: artist, error } = useSWR<ArtistOverviewData>(`artists/${id}`);
  const { data: fallbackTracks, isLoading: fallbackTracksLoading } = useSWR(
    artist && (!artist.topTracks || artist.topTracks.length < 2)
      ? `artist-tracks-${id}`
      : null,
    () => artistTracks(artist!.name, 2),
  );
  const {
    data: fetchedAlbums,
    error: albumsError,
    isLoading: albumsLoading,
    mutate: reloadAlbums,
  } = useSWR<SpAlbumLite[]>(
    showAllAlbums ? `artist-all-albums:${id}:${artist?.name ?? ""}` : null,
    () => loadArtistDiscography(id, artist?.name ?? ""),
    { dedupingInterval: 600_000, revalidateOnFocus: false },
  );

  const { saved: following, ready, toggle } = useSaved(artist?.uri);
  const banner = pickImage(artist?.images, "lg");
  const ctx = `artist:${id}`;

  const topTracks = artist?.topTracks;
  const gqlTracks = useMemo(() => (topTracks ?? []).map((t) => toTrack(t)), [topTracks]);
  const list = useMemo(() => {
    const seen = new Set<string>();
    return [...gqlTracks, ...(fallbackTracks ?? [])].filter((track) => {
      if (seen.has(track.key)) return false;
      seen.add(track.key);
      return true;
    });
  }, [gqlTracks, fallbackTracks]);
  const overviewAlbums = artist?.albums ?? EMPTY_ALBUMS;
  const allAlbums = useMemo(
    () => filterAndSortArtistDiscography([...overviewAlbums, ...(fetchedAlbums ?? [])]),
    [overviewAlbums, fetchedAlbums],
  );
  const albums = useMemo(
    () => filterAndSortArtistDiscography(allAlbums, discographyFilter, discographyOrder),
    [allAlbums, discographyFilter, discographyOrder],
  );
  const discographyCounts = useMemo(() => ({
    all: allAlbums.length,
    album: allAlbums.filter((album) => (album.album_type ?? "album").toLowerCase() === "album").length,
    single: allAlbums.filter((album) => album.album_type?.toLowerCase() === "single").length,
    compilation: allAlbums.filter((album) => {
      const type = album.album_type?.toLowerCase();
      return type === "compilation" || type === "ep";
    }).length,
  }), [allAlbums]);
  const editionCounts = useMemo(() => countAlbumEditions(allAlbums), [allAlbums]);
  const related = artist?.relatedArtists ?? [];
  const visibleAlbums = showAllAlbums ? albums : overviewAlbums.slice(0, 12);
  const cancelPendingRadio = () => {
    if (radioTimerRef.current) {
      clearTimeout(radioTimerRef.current);
      radioTimerRef.current = null;
    }
  };
  const playArtistTrack = (index: number) => {
    cancelPendingRadio();
    player.play(list, index, ctx);
  };

  if (error) return <ErrorState title="No pudimos cargar este artista" />;

  return (
    <div>
      <div className="relative flex min-h-[280px] items-end overflow-hidden px-4 pb-6 md:min-h-[340px] md:px-6">
        {banner && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={banner} alt="" className="absolute inset-0 h-full w-full object-cover object-[center_25%]" />
        )}
        <div className="absolute inset-0 bg-gradient-to-b from-black/10 via-black/30 to-panel" />
        <div className="relative">
          <p className="mb-2 text-sm font-medium">Artista</p>
          <h1 className="text-5xl font-extrabold tracking-tight drop-shadow-lg md:text-7xl lg:text-8xl">
            {artist?.name ?? " "}
          </h1>
          {artist?.monthlyListeners ? (
            <p className="mt-3 text-sm text-white/80">
              {artist.monthlyListeners.toLocaleString("es")} oyentes mensuales
            </p>
          ) : null}
        </div>
      </div>

      <div className="flex items-center gap-5 px-4 py-5 md:px-6">
        <PlayButton
          className="h-14 w-14"
          playing={player.contextId === ctx && !player.paused}
          onClick={() => {
            cancelPendingRadio();
            if (player.contextId === ctx) player.toggle();
            else if (list.length) player.play(list, 0, ctx);
          }}
        />
        {ready && (
          <button
            type="button"
            onClick={() => void toggle()}
            className="rounded-full border border-white/40 px-4 py-1.5 text-sm font-bold hover:scale-105 hover:border-white"
          >
            {following ? "Siguiendo" : "Seguir"}
          </button>
        )}
        {list.length > 0 && (
          <button
            type="button"
            title="Radio del artista"
            onClick={() => {
              cancelPendingRadio();
              player.play(list, 0, ctx);
              radioTimerRef.current = setTimeout(() => {
                radioTimerRef.current = null;
                void player.startRadio(ctx);
              }, 1500);
            }}
            className="flex items-center gap-2 text-sm font-bold text-sub hover:text-white"
          >
            <Radio className="h-5 w-5" /> Radio
          </button>
        )}
      </div>

      <section className="mb-10">
        <h2 className="mb-3 px-4 text-2xl font-bold md:px-6">Populares</h2>
        {!artist || (gqlTracks.length < 2 && fallbackTracksLoading) ? (
          <TableSkeleton count={5} />
        ) : (
          <TrackTable
            tracks={list.slice(0, 10)}
            showHeader={false}
            showAlbum={false}
            onPlayRow={playArtistTrack}
            onOpenArtist={(a) => a !== id && navigate({ type: "artist", id: a })}
          />
        )}
      </section>

      {artist && (
        <section className="mb-10 px-4 md:px-6">
          <SectionHead
            title="Discografía"
            action={
              <button
                type="button"
                aria-expanded={showAllAlbums}
                aria-controls={`artist-discography-${id}`}
                onClick={() => setExpandedDiscographyFor(showAllAlbums ? null : id)}
                className="inline-flex items-center gap-1 rounded-full border border-white/15 px-3 py-1.5 text-xs font-bold text-sub transition-colors hover:border-white/40 hover:text-white"
              >
                {showAllAlbums ? (
                  <>
                    Ver menos <ChevronUp className="h-4 w-4" />
                  </>
                ) : (
                  <>
                    {overviewAlbums.length > 0 ? "Ver toda la discografía" : "Cargar discografía completa"}
                    <ChevronDown className="h-4 w-4" />
                  </>
                )}
              </button>
            }
          />
          {showAllAlbums && (
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-2 rounded-full border border-white/10 bg-black/20 px-3 py-2 text-xs text-sub">
                <span>Tipo</span>
                <select
                  aria-label="Filtrar discografía por tipo"
                  value={discographyFilter}
                  onChange={(event) => setDiscographyFilter(event.target.value as ArtistDiscographyFilter)}
                  className="bg-transparent font-bold text-white outline-none"
                >
                  <option value="all" className="bg-panel">Todo · {discographyCounts.all}</option>
                  <option value="album" className="bg-panel">Álbumes · {discographyCounts.album}</option>
                  <option value="single" className="bg-panel">Sencillos · {discographyCounts.single}</option>
                  <option value="compilation" className="bg-panel">Compilaciones / EP · {discographyCounts.compilation}</option>
                </select>
              </label>
              <label className="flex items-center gap-2 rounded-full border border-white/10 bg-black/20 px-3 py-2 text-xs text-sub">
                <span>Orden</span>
                <select
                  aria-label="Ordenar discografía por fecha"
                  value={discographyOrder}
                  onChange={(event) => setDiscographyOrder(event.target.value as ArtistDiscographyOrder)}
                  className="bg-transparent font-bold text-white outline-none"
                >
                  <option value="newest" className="bg-panel">Más recientes</option>
                  <option value="oldest" className="bg-panel">Más antiguos</option>
                </select>
              </label>
            </div>
          )}
          <div id={`artist-discography-${id}`}>
            {showAllAlbums && !albumsLoading && albums.length === 0 && !albumsError && (
              <p className="mb-3 rounded-xl border border-white/10 bg-black/15 px-4 py-3 text-sm text-sub">
                No encontramos lanzamientos para este filtro. Prueba otro tipo de publicación.
              </p>
            )}
            {!showAllAlbums && overviewAlbums.length === 0 && (
              <p className="mb-3 rounded-xl border border-white/10 bg-black/15 px-4 py-3 text-sm text-sub">
                El resumen de Spotify no trajo lanzamientos. Puedes cargar el catálogo completo para buscar álbumes, sencillos, EP y compilaciones.
              </p>
            )}
            <CardGrid>
              {visibleAlbums.map((al) => (
                <EntityCard
                  key={al.id ?? al.uri ?? `${al.name}-${al.release_date ?? ""}`}
                  image={pickImage(al.images, "md")}
                  title={al.name}
                  subtitle={[
                    al.release_date?.slice(0, 4),
                    albumTypeLabel(al.album_type),
                    al.total_tracks ? `${al.total_tracks} canciones` : null,
                    (editionCounts.get(albumEditionGroupKey(al.name)) ?? 1) > 1
                      ? `${editionCounts.get(albumEditionGroupKey(al.name))} versiones relacionadas`
                      : null,
                  ].filter(Boolean).join(" · ")}
                  onOpen={() => al.id && navigate({ type: "album", id: al.id })}
                />
              ))}
            </CardGrid>
            {showAllAlbums && albumsLoading && (
              <p className="mt-4 flex items-center gap-2 text-sm text-sub">
                <Loader2 className="h-4 w-4 animate-spin" /> Cargando álbumes, sencillos, EP y compilaciones…
              </p>
            )}
            {showAllAlbums && albumsError && (
              <div className="mt-4 flex flex-wrap items-center gap-3 text-sm text-sub">
                <span>No se pudo cargar la discografía completa.</span>
                <button
                  type="button"
                  onClick={() => void reloadAlbums()}
                  className="font-bold text-green-hi hover:text-white"
                >
                  Reintentar
                </button>
              </div>
            )}
          </div>
        </section>
      )}

      {related.length > 0 && (
        <section className="mb-6 px-4 md:px-6">
          <SectionHead title="Sus fans también escuchan" />
          <CardGrid>
            {related.slice(0, 12).map((ra) => (
              <EntityCard
                key={ra.id}
                image={pickImage(ra.images, "md")}
                title={ra.name}
                subtitle="Artista"
                round
                onOpen={() => navigate({ type: "artist", id: ra.id })}
              />
            ))}
          </CardGrid>
        </section>
      )}
    </div>
  );
}
