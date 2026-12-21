"use client";

import { setPrivateSession, usePrivateSession } from "@/lib/private-session";
import DaylistCard from "@/components/DaylistCard";
import HomeMixes from "@/components/HomeMixes";
import { BarChart3, Link2, ListMusic, Play, Sparkles } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import useSWR from "swr";
import { primeVideoIds, usePlayer } from "@/hooks/player";
import { getLocalLikedEntries } from "@/hooks/useLikes";
import { getTasteScopeId, seedFromSpotifyTaste, useTasteProfile } from "@/lib/taste-profile";
import type { DailyDiscoveriesStatus } from "@/hooks/useDailyDiscoveries";
import { sp, spAllFast } from "@/lib/api";
import { greeting, humanDuration } from "@/lib/format";
import {
  pickImage,
  toTrack,
  type Paging,
  type SpAlbumLite,
  type SpArtist,
  type SpTrack,
  type SpUser,
  type Track,
  type View,
} from "@/lib/types";
import { dailyDiscoveriesPlaylistId, useLocalPlaylists } from "@/hooks/useLocalPlaylists";
import { registerListeningPlaylistContexts } from "@/lib/listening-playlists";
import type { HomeSection } from "@/lib/spotui-engine";
import { DjLiviHomeSection } from "@/components/DjLivi";
import { myPlaylistsFetcher } from "@/components/Sidebar";
import HomeExperiences from "@/components/HomeExperiences";
import { CardGrid, CardsSkeleton, Chip, Cover, EntityCard, QuickTile, SectionHead, SortSelect, TrackTable } from "@/components/ui";
import { useWebDesktop } from "@/lib/surface";

/** Filtros del inicio en la web de escritorio (como los chips de Spotify web). */
type HomeFilter = "all" | "music" | "foryou";
const HOME_FILTERS: { id: HomeFilter; label: string }[] = [
  { id: "all", label: "Todo" },
  { id: "music", label: "Música" },
  { id: "foryou", label: "Hecho para ti" },
];

const MIX_COLORS = ["#e8115b", "#1e3264", "#8d67ab", "#148a08", "#dc148c", "#e13300", "#0d73ec", "#b49bc8"];

interface PlaylistEntry {
  item?: SpTrack | null;
  track?: SpTrack | null;
}

async function top<T>(kind: "tracks" | "artists"): Promise<T[]> {
  for (const range of ["short_term", "medium_term", "long_term"]) {
    const r = await sp<Paging<T>>(`me/top/${kind}?limit=20&time_range=${range}`).catch(() => null);
    if (r?.items?.length) return r.items;
  }
  return [];
}

/** Interpreta un enlace o URI de Spotify (playlist, album, artist) como DeepLinkHandler en Spotui. */
function parseSpotifyDeepLink(raw: string): View | null {
  const txt = raw.trim();
  const urlMatch = txt.match(
    /open\.spotify\.com\/(?:intl-[a-z-]+\/)?(playlist|album|artist)\/([a-zA-Z0-9]+)/i,
  );
  if (urlMatch) {
    const kind = urlMatch[1].toLowerCase() as "playlist" | "album" | "artist";
    return { type: kind, id: urlMatch[2] };
  }
  const uriMatch = txt.match(/spotify:(playlist|album|artist):([a-zA-Z0-9]+)/i);
  if (uriMatch) {
    const kind = uriMatch[1].toLowerCase() as "playlist" | "album" | "artist";
    return { type: kind, id: uriMatch[2] };
  }
  return null;
}

export default function HomeView({
  me,
  navigate,
  onOpenDj,
  dailyTracks,
  dailyStatus,
  onRecognized,
}: {
  me: SpUser;
  navigate: (v: View) => void;
  onOpenDj?: (prompt?: string) => void;
  onRecognized: (query: string) => void;
  dailyTracks: Track[];
  dailyStatus: DailyDiscoveriesStatus;
}) {
  const player = usePlayer();
  const privateSession = usePrivateSession();
  const webDesktop = useWebDesktop();
  const [homeFilter, setHomeFilter] = useState<HomeFilter>("all");
  /** Qué bloques se ven con el filtro activo (en la app siempre se ven todos). */
  const showMusic = !webDesktop || homeFilter !== "foryou";
  const showForYou = !webDesktop || homeFilter !== "music";
  const blindDuelActive = player.contextId?.startsWith("home-blind-duel:") ?? false;
  const taste = useTasteProfile();
  const [linkInput, setLinkInput] = useState("");
  const [linkErr, setLinkErr] = useState(false);

  const queueUpcoming = player.queue.length - (player.queueIndex + 1);
  const queueRemainingMs = player.queue.slice(player.queueIndex + 1).reduce((a, t) => a + (t.durationMs || 0), 0);
  const tasteNames = taste.topArtists.slice(0, 3).map((a) => a.name);

  const uk = me.id || "srv";
  const accountScope = getTasteScopeId();
  const { playlists: allLocalPlaylists } = useLocalPlaylists();
  const localPlaylists = useMemo(
    () => allLocalPlaylists.filter((playlist) => !playlist.managed),
    [allLocalPlaylists],
  );
  const dailyPlaylist = useMemo(
    () =>
      allLocalPlaylists.find(
        (playlist) => playlist.managed === "daily-discoveries" && playlist.ownerUserId === accountScope,
      ) ?? null,
    [allLocalPlaylists, accountScope],
  );
  const dailyPlaylistId = dailyDiscoveriesPlaylistId(accountScope);
  const weeklyPlaylists = useMemo(
    () => (["weekly-discovery", "release-radar"] as const)
      .map((kind) => allLocalPlaylists.find((playlist) => playlist.managed === kind && playlist.ownerUserId === accountScope))
      .filter((playlist): playlist is NonNullable<typeof playlist> => Boolean(playlist && playlist.tracks.length > 0)),
    [allLocalPlaylists, accountScope],
  );
  const { data: homeFeed } = useSWR<{ greeting: string; sections: HomeSection[] }>("home");
  const { data: playlists } = useSWR(`my-playlists:${uk}`, myPlaylistsFetcher);
  const { data: topArtists } = useSWR(`top-artists:${uk}`, () => top<SpArtist>("artists"));
  const { data: topTracks } = useSWR(`top-tracks:${uk}`, () => top<SpTrack>("tracks"));
  const { data: recent } = useSWR(`recent:${uk}`, () =>
    sp<Paging<{ track: SpTrack }>>("me/player/recently-played?limit=50")
      .then((d) => {
        const seen = new Set<string>();
        return (d.items ?? [])
          .map((i) => i.track)
          .filter((t) => t?.id && !seen.has(t.id) && seen.add(t.id))
          .map((t) => toTrack(t));
      })
      .catch(() => [] as Track[]),
  );
  const { data: albums } = useSWR(`my-albums:${uk}`, () => spAllFast<{ album: SpAlbumLite }>("me/albums?limit=100", 500));
  const liked = useSWR(`liked-preview:${uk}`, () => sp<Paging<{ track: SpTrack }>>("me/tracks?limit=50&market=from_token"));

  useEffect(() => {
    registerListeningPlaylistContexts([
      ...localPlaylists.map(({ id, name, image }) => ({ id, name, image })),
      ...(dailyPlaylist ? [{ id: dailyPlaylist.id, name: dailyPlaylist.name, image: dailyPlaylist.image }] : []),
      ...(playlists ?? []).map((playlist) => ({ id: playlist.id, name: playlist.name, image: pickImage(playlist.images, "md") })),
    ]);
  }, [dailyPlaylist, localPlaylists, playlists]);

  /* Novedades de tus artistas principales: la consulta solo se invalida si cambian sus IDs. */
  const topArtistIds = useMemo(
    () => (topArtists ?? []).slice(0, 8).map((a) => a?.id).filter((x): x is string => Boolean(x)),
    [topArtists],
  );
  const artistIdsKey = topArtistIds.join(",");
  const { data: freshReleases } = useSWR<{ album: SpAlbumLite; artistName: string }[]>(
    artistIdsKey ? `home-new-releases:${uk}:${artistIdsKey}` : null,
    async () => {
      const out: { album: SpAlbumLite; artistName: string }[] = [];
      for (let i = 0; i < topArtistIds.length; i += 4) {
        const chunk = topArtistIds.slice(i, i + 4);
        const results = await Promise.all(
          chunk.map(async (id) => {
            try {
              const d = await sp<Paging<SpAlbumLite>>(
                `artists/${id}/albums?limit=1&include_groups=album,single&market=from_token`,
              );
              const album = d.items?.[0];
              const artistName = (topArtists ?? []).find((a) => a?.id === id)?.name ?? "";
              return album?.id ? { album, artistName } : null;
            } catch {
              return null;
            }
          }),
        );
        out.push(...results.filter((x): x is { album: SpAlbumLite; artistName: string } => x !== null));
      }
      // Solo novedades de verdad (≤120 días): si el orden del endpoint no
      // fuera el esperado, la tarjeta simplemente no aparece.
      const cutoff = Date.now() - 120 * 24 * 3600 * 1000;
      return out
        .filter((x) => {
          const t = Date.parse(x.album.release_date ?? "");
          return Number.isFinite(t) && t >= cutoff;
        })
        .slice(0, 8);
    },
    { revalidateOnFocus: false, shouldRetryOnError: false, dedupingInterval: 6 * 3600 * 1000 },
  );
  // Orden de "Escuchado recientemente": Spotify devuelve las entradas en
  // orden cronológico descendente (la posición en la lista ES su fecha).
  const [recentSort, setRecentSort] = useState<"recent" | "oldest" | "duration-desc" | "duration-asc" | "title-asc" | "title-desc">("recent");
  const sortedRecent = useMemo(() => {
    const base = recent ?? [];
    if (recentSort === "recent") return base;
    const list = [...base];
    switch (recentSort) {
      case "oldest":
        list.reverse();
        break;
      case "duration-desc":
        list.sort((a, b) => (b.durationMs || 0) - (a.durationMs || 0));
        break;
      case "duration-asc":
        list.sort((a, b) => (a.durationMs || 0) - (b.durationMs || 0));
        break;
      case "title-asc":
        list.sort((a, b) => a.title.localeCompare(b.title, "es", { sensitivity: "base" }));
        break;
      case "title-desc":
        list.sort((a, b) => b.title.localeCompare(a.title, "es", { sensitivity: "base" }));
        break;
    }
    return list;
  }, [recent, recentSort]);

  const topTrackList = useMemo(() => (topTracks ?? []).map((t) => toTrack(t)), [topTracks]);
  const artists = useMemo(() => topArtists ?? [], [topArtists]);
  const likedTracks = useMemo(
    () => (liked.data?.items ?? []).map((item) => toTrack(item.track)),
    [liked.data?.items],
  );

  // Alimenta el algoritmo de gustos con los datos reales de la cuenta activa.
  useEffect(() => {
    if (artists.length > 0 || topTrackList.length > 0 || likedTracks.length > 0 || (recent?.length ?? 0) > 0) {
      seedFromSpotifyTaste({
        topArtists: artists,
        topTracks: topTrackList,
        likedTracks,
        recentTracks: recent ?? [],
      });
    }
  }, [artists, topTrackList, likedTracks, recent]);

  // Primar lo visible (taps instantáneos): recientes + top.
  useEffect(() => {
    primeVideoIds([...(recent ?? []).slice(0, 6), ...topTrackList.slice(0, 6)], 12);
  }, [recent, topTrackList]);
  const mixes = artists.slice(0, 8).map((a, i) => {
    const seeds = [a, artists[(i + 1) % artists.length], artists[(i + 3) % artists.length]].filter(
      (x, j, arr) => x && arr.findIndex((y) => y?.id === x.id) === j,
    ) as SpArtist[];
    return {
      title: `Mix de ${a.name}`,
      artists: seeds.map((s) => s.name),
      image: pickImage(a.images, "md"),
      color: MIX_COLORS[i % MIX_COLORS.length],
    };
  });

  const playLiked = () => {
    if (player.contextId === "liked") {
      player.toggle();
      return;
    }
    const serverTracks = (liked.data?.items ?? []).map((i) => toTrack(i.track));
    const localTracks = getLocalLikedEntries().map((i) => i.track);
    const all = [...localTracks, ...serverTracks];
    if (all.length) player.play(all, 0, "liked");
    else navigate({ type: "liked" });
  };

  // Reproducción directa desde las portadas (hover-play) sin abrir el detalle.
  const [loadingCardId, setLoadingCardId] = useState<string | null>(null);

  const toggleCollection = (
    tracks: Track[],
    id: string,
    open: () => void,
    playlistContext?: { name: string; image: string | null },
  ) => {
    if (tracks.length === 0) {
      open();
      return;
    }
    if (playlistContext?.name.trim()) {
      registerListeningPlaylistContexts([{ id, name: playlistContext.name, image: playlistContext.image }]);
    }
    if (player.contextId === id) player.toggle();
    else player.play(tracks, 0, id);
  };

  const playSpotifyPlaylist = async (id: string, playlistName?: string, playlistImage?: string | null) => {
    const knownPlaylist = (playlists ?? []).find((playlist) => playlist.id === id);
    const name = playlistName?.trim() || knownPlaylist?.name;
    if (name) {
      registerListeningPlaylistContexts([{
        id,
        name,
        image: playlistImage ?? (knownPlaylist ? pickImage(knownPlaylist.images, "md") : null),
      }]);
    }
    if (player.contextId === id) {
      player.toggle();
      return;
    }
    setLoadingCardId(`playlist:${id}`);
    try {
      const entries = await spAllFast<PlaylistEntry>(
        `playlists/${id}/items?limit=100&market=from_token&additional_types=track`,
        10_000,
      );
      const tracks = entries
        .map((e) => e.item ?? e.track)
        .filter((t): t is SpTrack => Boolean(t?.name) && (t?.type ?? "track") === "track")
        .map((t) => toTrack(t));
      toggleCollection(tracks, id, () => navigate({ type: "playlist", id }));
    } catch {
      navigate({ type: "playlist", id });
    } finally {
      setLoadingCardId(null);
    }
  };

  const playAlbum = async (id: string) => {
    if (player.contextId === id) {
      player.toggle();
      return;
    }
    setLoadingCardId(`album:${id}`);
    try {
      const al = await sp<SpAlbumLite & { tracks?: { items?: SpTrack[]; next?: string | null } }>(
        `albums/${id}?market=from_token`,
      );
      let items = al.tracks?.items ?? [];
      if (al.tracks?.next) items = [...items, ...(await spAllFast<SpTrack>(al.tracks.next, 500))];
      const tracks = items.map((t) => toTrack(t, t.album ?? al));
      toggleCollection(tracks, id, () => navigate({ type: "album", id }));
    } catch {
      navigate({ type: "album", id });
    } finally {
      setLoadingCardId(null);
    }
  };

  const openDeepLink = (e: React.FormEvent) => {
    e.preventDefault();
    const target = parseSpotifyDeepLink(linkInput);
    if (!target) {
      setLinkErr(true);
      return;
    }
    setLinkErr(false);
    setLinkInput("");
    navigate(target);
  };

  return (
    <div className={`px-4 pt-2 md:px-6 ${webDesktop ? "onda-web-home relative" : ""}`}>
      {webDesktop && <div aria-hidden="true" className="onda-web-home-wash pointer-events-none absolute inset-x-0 -top-16 h-80" />}
      {webDesktop && (
        <div className="relative mb-6 flex items-center gap-2" role="toolbar" aria-label="Filtrar el inicio">
          {HOME_FILTERS.map((filter) => (
            <Chip key={filter.id} active={homeFilter === filter.id} onClick={() => setHomeFilter(filter.id)}>
              {filter.label}
            </Chip>
          ))}
        </div>
      )}
      <div className="relative mb-5 animate-fade-up flex flex-col justify-between gap-3 lg:flex-row lg:items-center">
        <h1 className="text-2xl font-extrabold tracking-tight md:text-3xl">
          {greeting()}
          {me.display_name && me.display_name !== "Spotify"
            ? `, ${me.display_name.split(" ")[0]}`
            : ""}
        </h1>

        {/* Abrir cualquier link de Spotify (Playlist, Álbum o Artista) directamente */}
        <form onSubmit={openDeepLink} className="flex max-w-md flex-1 items-center gap-2">
          <div
            className={`flex h-10 flex-1 items-center gap-2 rounded-full bg-elev px-3.5 ring-1 transition-colors ${
              linkErr ? "ring-red-400/60" : "ring-white/10 focus-within:ring-green"
            }`}
          >
            <Link2 className="h-4 w-4 shrink-0 text-sub" />
            <input
              value={linkInput}
              onChange={(e) => {
                setLinkInput(e.target.value);
                setLinkErr(false);
              }}
              placeholder="Pega cualquier link de playlist, álbum o artista de Spotify…"
              aria-label="Enlace de Spotify"
              className="w-full bg-transparent text-xs text-white outline-none placeholder:text-sub"
            />
          </div>
          {linkInput.trim() && (
            <button
              type="submit"
              className="h-10 shrink-0 rounded-full bg-green px-4 text-xs font-bold text-black hover:bg-green-hi"
            >
              Abrir
            </button>
          )}
        </form>
      </div>

      {privateSession && (
        <div className="mb-5 flex items-center gap-3 rounded-xl border border-sky-300/30 bg-sky-400/10 px-4 py-3 text-sm" role="status">
          <span aria-hidden>🔒</span>
          <span className="min-w-0 flex-1"><b>Sesión privada.</b> Lo que escuches no cuenta para tus gustos ni tu historial.</span>
          <button type="button" onClick={() => setPrivateSession(false)} className="shrink-0 rounded-full bg-white/10 px-3 py-1.5 text-xs font-bold hover:bg-white/20">Terminar</button>
        </div>
      )}

      <div className="stagger relative mb-10 grid grid-cols-2 gap-2 xl:grid-cols-4">
        <QuickTile
          image={null}
          liked
          title="Tus me gusta"
          active={player.contextId === "liked"}
          playing={!player.paused}
          onClick={() => navigate({ type: "liked" })}
          onPlay={playLiked}
        />
        {dailyPlaylist && (
          <QuickTile
            image={dailyPlaylist.image}
            title="Descubrimientos diarios"
            active={player.contextId === dailyPlaylist.id}
            playing={player.contextId === dailyPlaylist.id && !player.paused}
            onClick={() => navigate({ type: "playlist", id: dailyPlaylist.id })}
            onPlay={() =>
              toggleCollection(
                dailyPlaylist.tracks,
                dailyPlaylist.id,
                () => navigate({ type: "playlist", id: dailyPlaylist.id }),
                { name: dailyPlaylist.name, image: dailyPlaylist.image },
              )
            }
          />
        )}
        {localPlaylists.slice(0, dailyPlaylist ? 2 : 3).map((p) => (
          <QuickTile
            key={p.id}
            image={p.image}
            title={p.name}
            active={player.contextId === p.id}
            playing={player.contextId === p.id && !player.paused}
            onClick={() => navigate({ type: "playlist", id: p.id })}
            onPlay={() => toggleCollection(
              p.tracks,
              p.id,
              () => navigate({ type: "playlist", id: p.id }),
              { name: p.name, image: p.image },
            )}
          />
        ))}
        {(playlists ?? []).slice(0, Math.max(1, 7 - localPlaylists.length - (dailyPlaylist ? 1 : 0))).map((p) => (
          <QuickTile
            key={p.id}
            image={pickImage(p.images, "sm")}
            title={p.name}
            active={player.contextId === p.id}
            playing={player.contextId === p.id && !player.paused}
            onClick={() => navigate({ type: "playlist", id: p.id })}
            onPlay={() => playSpotifyPlaylist(p.id, p.name, pickImage(p.images, "sm"))}
          />
        ))}
      </div>

      {webDesktop && showForYou && (
        <section className="mb-10" data-tour="weekly-playlists">
          <SectionHead title="Hecho para ti" />
          <CardGrid>
            <DaylistCard variant="tile" />
            {dailyPlaylist && (
              <EntityCard
                image={dailyPlaylist.image}
                title="Descubrimientos diarios"
                subtitle="Canciones nuevas según tus gustos · se renueva cada día"
                onOpen={() => navigate({ type: "playlist", id: dailyPlaylist.id })}
                onPlay={() => toggleCollection(dailyPlaylist.tracks, dailyPlaylist.id, () => navigate({ type: "playlist", id: dailyPlaylist.id }), { name: dailyPlaylist.name, image: dailyPlaylist.image })}
                playing={player.contextId === dailyPlaylist.id && !player.paused}
              />
            )}
            {weeklyPlaylists.map((playlist) => (
              <EntityCard
                key={playlist.id}
                image={playlist.image}
                title={playlist.name}
                subtitle={`${playlist.managed === "release-radar" ? "Lo nuevo de tus artistas" : "Nuevas para ti"} · se renueva el lunes`}
                onOpen={() => navigate({ type: "playlist", id: playlist.id })}
                onPlay={() => player.play(playlist.tracks, 0, playlist.id)}
                playing={player.contextId === playlist.id && !player.paused}
              />
            ))}
            <EntityCard
              image={null}
              title="Explorar"
              subtitle="Desliza y escucha el gancho de canciones nuevas"
              onOpen={() => navigate({ type: "explore" })}
              badge={<span aria-hidden className="absolute inset-0 grid place-items-center rounded-md bg-gradient-to-br from-fuchsia-500 via-violet-600 to-cyan-500 text-5xl text-white/90">✦</span>}
            />
            {taste.topArtists.length > 0 && (
              <EntityCard
                image={taste.topArtists[0]?.image ?? null}
                title="Tu perfil musical"
                subtitle={tasteNames.join(", ")}
                onOpen={() => navigate({ type: "taste" })}
                badge={<span aria-hidden className="absolute inset-0 flex items-end rounded-md bg-gradient-to-t from-black/80 via-black/10 to-transparent p-3"><BarChart3 className="h-7 w-7 text-green" /></span>}
              />
            )}
            {(queueUpcoming > 0 || player.current) && (
              <EntityCard
                image={player.current?.image ?? null}
                title="Cola de reproducción"
                subtitle={queueUpcoming > 0 ? `Siguen ${queueUpcoming} ${queueUpcoming === 1 ? "canción" : "canciones"}` : "Ver qué sigue"}
                onOpen={() => navigate({ type: "queue" })}
                badge={<span aria-hidden className="absolute inset-0 flex items-end rounded-md bg-gradient-to-t from-black/80 via-black/10 to-transparent p-3"><ListMusic className="h-7 w-7 text-white" /></span>}
              />
            )}
          </CardGrid>
        </section>
      )}

      {/* Accesos: cola de reproducción y perfil musical */}
      {!webDesktop && (queueUpcoming > 0 || player.current || taste.topArtists.length > 0) && (
        <div className="stagger mb-10 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {(queueUpcoming > 0 || player.current) && (
            <button
              type="button"
              onClick={() => navigate({ type: "queue" })}
              className="group flex min-w-0 items-center gap-3 rounded-2xl border border-white/10 bg-card p-4 text-left transition-colors hover:border-white/25"
            >
              <div className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-green/15 text-green">
                <ListMusic className="h-6 w-6" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold">Cola de reproducción</p>
                <p className="truncate text-xs text-sub">
                  {player.current ? (
                    <>
                      {blindDuelActive ? `Duelo a ciegas · Pista ${player.contextId?.split(":").at(-1) ?? "?"}` : <>Sonando <b className="text-white/80">{player.current.title}</b></>}
                      {queueUpcoming > 0 && (
                        <>
                          {" "}
                          · siguen {queueUpcoming} {queueUpcoming === 1 ? "canción" : "canciones"}
                          {queueRemainingMs > 0 && <> · {humanDuration(queueRemainingMs)}</>}
                        </>
                      )}
                    </>
                  ) : (
                    "Ver qué sigue"
                  )}
                </p>
              </div>
              <span className="shrink-0 text-xs font-bold text-green opacity-0 transition-opacity group-hover:opacity-100">
                Ver →
              </span>
            </button>
          )}
          {taste.topArtists.length > 0 && (
            <button
              type="button"
              onClick={() => navigate({ type: "taste" })}
              className="group flex min-w-0 items-center gap-3 rounded-2xl border border-white/10 bg-card p-4 text-left transition-colors hover:border-white/25"
            >
              <div className="flex shrink-0 -space-x-2">
                {taste.topArtists.slice(0, 3).map((a) => (
                  <Cover
                    key={a.name}
                    src={a.image}
                    alt={a.name}
                    className="h-12 w-12 border-2 border-card"
                    rounded="rounded-full"
                  />
                ))}
              </div>
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1.5 text-sm font-bold">
                  <BarChart3 className="h-4 w-4 shrink-0 text-green" />
                  Tu perfil musical
                </p>
                <p className="truncate text-xs text-sub">
                  {tasteNames.join(", ")}
                  {taste.topArtists.length > 3 && ` y ${taste.topArtists.length - 3} más`}
                </p>
              </div>
              <span className="shrink-0 text-xs font-bold text-green opacity-0 transition-opacity group-hover:opacity-100">
                Ver →
              </span>
            </button>
          )}
        </div>
      )}

      {!webDesktop && <DaylistCard />}

      {!webDesktop && (
      <button
        type="button"
        onClick={() => navigate({ type: "explore" })}
        className="mb-6 flex w-full items-center gap-3 rounded-2xl border border-white/10 bg-gradient-to-r from-fuchsia-500/20 via-violet-500/15 to-cyan-500/15 px-4 py-3.5 text-left active:scale-[0.99]"
      >
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-white/10 text-xl" aria-hidden>✦</span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-extrabold">Explorar</span>
          <span className="block text-xs text-sub">Desliza y escucha el gancho de canciones nuevas para ti</span>
        </span>
        <span className="text-[11px] font-black uppercase tracking-wider text-fuchsia-200">Abrir</span>
      </button>
      )}

      {!webDesktop && weeklyPlaylists.length > 0 && (
        <div data-tour="weekly-playlists" className="mb-8 grid grid-cols-1 gap-3 sm:grid-cols-2">
          {weeklyPlaylists.map((playlist) => (
            <div key={playlist.id} className={`flex items-center gap-3 rounded-2xl border border-white/10 p-3 ${playlist.managed === "release-radar" ? "bg-gradient-to-r from-amber-500/20 to-rose-500/10" : "bg-gradient-to-r from-emerald-500/20 to-sky-500/10"}`}>
              <button type="button" onClick={() => navigate({ type: "playlist", id: playlist.id })} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                <Cover src={playlist.image} alt="" className="h-16 w-16 shrink-0" rounded="rounded-lg" />
                <span className="min-w-0">
                  <span className="block truncate text-base font-extrabold">{playlist.name}</span>
                  <span className="block truncate text-xs text-sub">
                    {playlist.managed === "release-radar" ? "Lo nuevo de tus artistas" : "Nuevas para ti"} · {playlist.tracks.length} canciones · se renueva el lunes
                  </span>
                </span>
              </button>
              <button
                type="button"
                aria-label={`Reproducir ${playlist.name}`}
                onClick={() => player.play(playlist.tracks, 0, playlist.id)}
                className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-green text-black hover:scale-105"
              >
                <Play className="h-5 w-5 fill-current" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Experiencias de ONDA arriba, como en la app original. */}
      {(!webDesktop || homeFilter === "all") && <HomeExperiences
        seedTracks={[...(recent ?? []), ...topTrackList, ...dailyTracks]}
        spotifyPlaylists={playlists ?? []}
        localPlaylists={localPlaylists}
        onRecognized={onRecognized}
        onOpenHistory={() => navigate({ type: "history" })}
      />}

      {showForYou && <HomeMixes />}

      {/* DJ Livi · IA Musical personalizada según gustos y clima/tema + Chat */}
      {showForYou && (
      <DjLiviHomeSection
        me={me}
        favoriteArtists={artists}
        favoriteTracks={[
          ...topTrackList,
          ...(recent ?? []),
          ...((liked.data?.items ?? []).map((i) => toTrack(i.track))),
        ]}
        onOpenFullDj={(prompt) => {
          if (onOpenDj) onOpenDj(prompt);
          else navigate({ type: "dj" });
        }}
      />
      )}

      {/* Secciones reales del Home de Spotify (GQL home: Daily Mix, Discover Weekly, etc.) */}
      {showMusic && (homeFeed?.sections ?? []).map((sec) => (
        <section key={sec.title} className="mb-10">
          <SectionHead title={sec.title} />
          <CardGrid>
            {sec.items.slice(0, 12).map((it) => (
              <EntityCard
                key={`${it.kind}:${it.id}`}
                image={it.image}
                title={it.name}
                subtitle={it.subtitle}
                round={it.kind === "artist"}
                onOpen={() => navigate({ type: it.kind, id: it.id })}
                onPlay={
                  it.kind === "playlist"
                    ? () => playSpotifyPlaylist(it.id, it.name, it.image)
                    : it.kind === "album"
                      ? () => playAlbum(it.id)
                      : undefined
                }
                playing={player.contextId === it.id && !player.paused}
                loading={loadingCardId === `${it.kind}:${it.id}`}
              />
            ))}
          </CardGrid>
        </section>
      ))}

      {showForYou && mixes.length > 0 && (
        <section className="mb-10">
          <SectionHead title="Mixes de tus artistas" />
          <CardGrid>
            {mixes.map((m) => (
              <EntityCard
                key={m.title}
                image={m.image}
                title={m.title}
                subtitle={m.artists.join(", ")}
                onOpen={() => navigate({ type: "mix", title: m.title, artists: m.artists, image: m.image })}
                badge={
                  <span
                    className="absolute inset-x-0 bottom-0 rounded-b-md px-3 py-2 text-sm font-extrabold"
                    style={{ background: `linear-gradient(0deg, ${m.color}, transparent)` }}
                  >
                    Mix
                  </span>
                }
              />
            ))}
          </CardGrid>
        </section>
      )}

      {showMusic && (recent?.length ?? 0) > 0 && (
        <section className="mb-10">
          <SectionHead
            title="Escuchado recientemente"
            action={
              <SortSelect
                value={recentSort}
                onChange={(v) => setRecentSort(v as typeof recentSort)}
                options={[
                  { value: "recent", label: "Más recientes" },
                  { value: "oldest", label: "Más antiguas" },
                  { value: "duration-desc", label: "Duración ↓" },
                  { value: "duration-asc", label: "Duración ↑" },
                  { value: "title-asc", label: "Título A-Z" },
                  { value: "title-desc", label: "Título Z-A" },
                ]}
                ariaLabel="Ordenar canciones recientes por"
              />
            }
          />
          <CardGrid>
            {sortedRecent.slice(0, 12).map((t, i) => (
              <EntityCard
                key={t.key}
                image={t.image}
                title={t.title}
                subtitle={t.artists.map((a) => a.name).join(", ")}
                onOpen={() => player.play(sortedRecent, i, "recent")}
                onPlay={() => player.play(sortedRecent, i, "recent")}
                playing={player.current?.key === t.key && !player.paused}
                track={t}
                onOpenAlbum={(id) => navigate({ type: "album", id })}
                onOpenArtist={(id) => navigate({ type: "artist", id })}
              />
            ))}
          </CardGrid>
        </section>
      )}

      {showMusic && freshReleases && freshReleases.length > 0 && (
        <section className="mb-10">
          <SectionHead title="Nuevos lanzamientos" />
          <CardGrid>
            {freshReleases.map(({ album, artistName }) => (
              <EntityCard
                key={album.id ?? album.name}
                image={pickImage(album.images, "md")}
                title={album.name}
                subtitle={`${album.release_date?.slice(0, 4) ?? ""} · ${artistName}`}
                onOpen={() => album.id && navigate({ type: "album", id: album.id })}
              />
            ))}
          </CardGrid>
        </section>
      )}

      {showForYou && (
      <section className="mb-10">
        <SectionHead
          title="Descubrimientos diarios"
          action={
            dailyTracks.length > 0 ? (
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => player.play(dailyTracks, 0, dailyPlaylistId)}
                  className="text-sm font-bold text-sub hover:text-white"
                >
                  Reproducir todo
                </button>
                <button
                  type="button"
                  onClick={() => navigate({ type: "playlist", id: dailyPlaylistId })}
                  className="text-sm font-bold text-green hover:text-green-hi"
                >
                  Abrir playlist
                </button>
              </div>
            ) : undefined
          }
        />
        <div className="mb-3 flex items-center gap-2 text-xs text-sub">
          <Sparkles className="h-3.5 w-3.5 text-green" />
          {dailyStatus === "loading"
            ? dailyPlaylist
              ? "Preparando la selección de hoy…"
              : "Buscando canciones nuevas según tus gustos…"
            : dailyStatus === "stale"
              ? "No pudimos renovarla hoy; conservamos la selección anterior."
              : "Personalizada según tus gustos · se renueva al abrir ONDA cada día · solo en este navegador."}
        </div>
        {dailyTracks.length > 0 ? (
          <TrackTable
            tracks={dailyTracks}
            onPlayRow={(i) => player.play(dailyTracks, i, dailyPlaylistId)}
            onOpenAlbum={(id) => navigate({ type: "album", id })}
            onOpenArtist={(id) => navigate({ type: "artist", id })}
          />
        ) : dailyStatus === "loading" || dailyStatus === "waiting" ? (
          <div className="rounded-xl border border-white/10 bg-card px-5 py-8 text-center text-sm text-sub">
            Preparando tu selección diaria…
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-white/10 px-5 py-8 text-center">
            <p className="font-bold text-white">Aún no hay suficientes señales musicales</p>
            <p className="mx-auto mt-1 max-w-lg text-xs text-sub">
              Escucha música o dale «me gusta» a algunas canciones. ONDA usará esos gustos para crear tu primera selección.
            </p>
          </div>
        )}
      </section>
      )}

      {showMusic && topTrackList.length > 0 && (
        <section className="mb-10">
          <SectionHead
            title="Tus canciones más escuchadas"
            action={
              <button type="button" onClick={() => player.play(topTrackList, 0, "top")} className="text-sm font-bold text-sub hover:text-white">
                Reproducir todo
              </button>
            }
          />
          <CardGrid>
            {topTrackList.slice(0, 12).map((t, i) => (
              <EntityCard
                key={t.key}
                image={t.image}
                title={t.title}
                subtitle={t.artists.map((a) => a.name).join(", ")}
                onOpen={() => player.play(topTrackList, i, "top")}
                onPlay={() => player.play(topTrackList, i, "top")}
                playing={player.current?.key === t.key && !player.paused}
                track={t}
                onOpenAlbum={(id) => navigate({ type: "album", id })}
                onOpenArtist={(id) => navigate({ type: "artist", id })}
              />
            ))}
          </CardGrid>
        </section>
      )}

      {showMusic && artists.length > 0 && (
        <section className="mb-10">
          <SectionHead title="Tus artistas favoritos" />
          <CardGrid>
            {artists.slice(0, 12).map((a) => (
              <EntityCard
                key={a.id}
                image={pickImage(a.images, "md")}
                title={a.name}
                subtitle="Artista"
                round
                onOpen={() => navigate({ type: "artist", id: a.id })}
              />
            ))}
          </CardGrid>
        </section>
      )}

      {showMusic && (localPlaylists.length > 0 || (playlists?.length ?? 0) > 0) && (
        <section className="mb-10">
          <SectionHead title="Tus playlists" />
          <CardGrid>
            {localPlaylists.map((p) => (
              <EntityCard
                key={p.id}
                image={p.image}
                title={p.name}
                subtitle={`Creada por ti · ${p.tracks.length} ${p.tracks.length === 1 ? "canción" : "canciones"}`}
                onOpen={() => navigate({ type: "playlist", id: p.id })}
                onPlay={() => toggleCollection(
                  p.tracks,
                  p.id,
                  () => navigate({ type: "playlist", id: p.id }),
                  { name: p.name, image: p.image },
                )}
                playing={player.contextId === p.id && !player.paused}
              />
            ))}
            {(playlists ?? []).slice(0, 18).map((p) => (
              <EntityCard
                key={p.id}
                image={pickImage(p.images, "md")}
                title={p.name}
                subtitle={`De ${p.owner?.display_name ?? "Spotify"}`}
                onOpen={() => navigate({ type: "playlist", id: p.id })}
                onPlay={() => playSpotifyPlaylist(p.id, p.name, pickImage(p.images, "md"))}
                playing={player.contextId === p.id && !player.paused}
                loading={loadingCardId === `playlist:${p.id}`}
              />
            ))}
          </CardGrid>
        </section>
      )}

      {showMusic && (albums?.length ?? 0) > 0 && (
        <section className="mb-6">
          <SectionHead title="Tus álbumes" />
          <CardGrid>
            {albums!.slice(0, 12).map(({ album }) => (
              <EntityCard
                key={album.id ?? album.name}
                image={pickImage(album.images, "md")}
                title={album.name}
                subtitle={(album.artists ?? []).map((a) => a.name).join(", ")}
                onOpen={() => album.id && navigate({ type: "album", id: album.id })}
                onPlay={album.id ? () => playAlbum(album.id as string) : undefined}
                playing={player.contextId === album.id && !player.paused}
                loading={loadingCardId === `album:${album.id}`}
              />
            ))}
          </CardGrid>
        </section>
      )}

    </div>
  );
}
