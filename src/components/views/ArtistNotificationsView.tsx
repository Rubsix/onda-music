"use client";

import { countdownLabel, isPresaved, togglePresave, upcomingReleases, usePresavesVersion, type UpcomingRelease } from "@/lib/release-countdown";
import { Bell, CalendarDays, Check, Disc3, Eye, EyeOff, Filter, Loader2, RefreshCw, Search, Sparkles } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { Cover } from "@/components/ui";
import { sp } from "@/lib/api";
import {
  ARTIST_RELEASE_LOOKBACK_DAYS,
  filterRecentArtistUpdates,
  getArtistReleaseType,
  type ArtistReleaseCandidate,
  type ArtistReleaseUpdate,
} from "@/lib/artist-notifications";
import { useClientSession } from "@/lib/session-client";
import {
  artistReleaseNotificationId,
  isArtistReleaseUnread,
  markAllArtistNotificationsRead,
  markArtistNotificationRead,
  registerNewArtistReleases,
  useUnreadArtistNotificationCount,
} from "@/lib/artist-notification-state";
import {
  NOTIFICATION_LOOKBACK_OPTIONS,
  setArtistNotificationPreferences,
  useArtistNotificationPreferences,
} from "@/lib/artist-notification-preferences";
import { pickImage, type Paging, type SpAlbumLite, type SpArtist, type View } from "@/lib/types";
import { toast } from "@/lib/toast";

const ARTISTS_PER_BATCH = 12;
const RELEASE_FETCH_CONCURRENCY = 4;
const FOLLOWED_ARTISTS_CACHE_MS = 6 * 60 * 60 * 1000;
const LAST_WEEK_MS = 7 * 24 * 60 * 60 * 1000;
type ReleaseTypeFilter = "all" | "album" | "ep" | "single";

interface ArtistBatchData {
  updates: ArtistReleaseUpdate[];
  /** Lanzamientos anunciados con fecha futura (cuenta regresiva). */
  upcoming?: UpcomingRelease[];
  failedArtistCount: number;
  fetchedAt: number;
}

function artistBatchKey(accountScope: string, artists: SpArtist[]): string {
  return `artist-updates:${accountScope}:${artists.map((artist) => artist.id).join(",")}`;
}

async function fetchFollowedArtists(): Promise<SpArtist[]> {
  const artists: SpArtist[] = [];
  let next: string | null = "me/following?type=artist&limit=100";
  let pageCount = 0;

  while (next && pageCount < 100 && artists.length < 10_000) {
    const response: { artists?: Paging<SpArtist> } = await sp<{ artists?: Paging<SpArtist> }>(next);
    const page: Paging<SpArtist> | undefined = response.artists;
    if (!page) break;
    artists.push(...(page.items ?? []));
    next = page.next;
    pageCount += 1;
  }

  return Array.from(new Map(artists.filter((artist) => artist.id).map((artist) => [artist.id, artist])).values());
}

async function fetchArtistUpdates(artists: SpArtist[]): Promise<ArtistBatchData> {
  const candidates: ArtistReleaseCandidate[] = [];
  let failedArtistCount = 0;

  for (let start = 0; start < artists.length; start += RELEASE_FETCH_CONCURRENCY) {
    const batch = artists.slice(start, start + RELEASE_FETCH_CONCURRENCY);
    const results = await Promise.all(
      batch.map(async (artist) => {
        try {
          const response = await sp<{ items?: SpAlbumLite[] }>(
            `artists/${encodeURIComponent(artist.id)}/albums?include_groups=album,single&limit=50`,
          );
          return { artist, albums: response.items ?? [], failed: false };
        } catch {
          return { artist, albums: [] as SpAlbumLite[], failed: true };
        }
      }),
    );

    for (const result of results) {
      if (result.failed) failedArtistCount += 1;
      candidates.push(...result.albums.map((album) => ({ artist: result.artist, album })));
    }
  }

  return {
    updates: filterRecentArtistUpdates(candidates),
    upcoming: upcomingReleases(candidates, Date.now()),
    failedArtistCount,
    fetchedAt: Date.now(),
  };
}

function chunkArtists(artists: SpArtist[]): SpArtist[][] {
  const chunks: SpArtist[][] = [];
  for (let index = 0; index < artists.length; index += ARTISTS_PER_BATCH) {
    chunks.push(artists.slice(index, index + ARTISTS_PER_BATCH));
  }
  return chunks;
}

function releaseTypeLabel(releaseType?: string): string {
  switch (releaseType?.toLowerCase()) {
    case "single":
      return "Sencillo";
    case "ep":
      return "EP";
    default:
      return "Álbum";
  }
}

function updateMatchesType(update: ArtistReleaseUpdate, filter: ReleaseTypeFilter): boolean {
  if (filter === "all") return true;
  return getArtistReleaseType(update.album) === filter;
}

function formatReleaseDate(releaseDate: string | undefined, timestamp: number): string {
  if (releaseDate && /^\d{4}$/.test(releaseDate)) return releaseDate;
  if (releaseDate && /^\d{4}-\d{2}$/.test(releaseDate)) {
    return new Intl.DateTimeFormat("es-CO", { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(timestamp));
  }
  return new Intl.DateTimeFormat("es-CO", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(timestamp));
}

function UpcomingReleasesCard({ releases, navigate }: { releases: UpcomingRelease[]; navigate: (view: View) => void }) {
  usePresavesVersion();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  if (releases.length === 0) return null;
  return (
    <section className="mb-6 rounded-2xl border border-violet-300/25 bg-gradient-to-br from-violet-500/15 to-transparent p-4 sm:p-5" aria-labelledby="upcoming-heading">
      <h2 id="upcoming-heading" className="text-lg font-extrabold">Próximos lanzamientos</h2>
      <p className="mt-1 text-xs text-sub">Marca «Guardar al salir» y ONDA lo guarda en tu biblioteca el día del estreno.</p>
      <ul className="mt-3 space-y-2">
        {releases.slice(0, 12).map(({ artist, album, releaseAt }) => {
          const saved = isPresaved(album.id!);
          return (
            <li key={album.id} className="flex items-center gap-3 rounded-xl bg-black/20 p-2.5">
              <button type="button" onClick={() => album.id && navigate({ type: "album", id: album.id })} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                <Cover src={pickImage(album.images, "sm")} alt="" className="h-12 w-12 shrink-0" rounded="rounded-md" />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-bold">{album.name}</span>
                  <span className="block truncate text-xs text-sub">{artist.name} · sale en <b className="text-violet-200">{countdownLabel(releaseAt, now)}</b></span>
                </span>
              </button>
              <button
                type="button"
                aria-pressed={saved}
                onClick={() => {
                  const on = togglePresave({ albumId: album.id!, uri: album.uri ?? `spotify:album:${album.id}`, name: album.name, artist: artist.name, image: pickImage(album.images, "md"), releaseDate: album.release_date! });
                  toast(on ? `Guardaremos «${album.name}» cuando salga` : "Ya no se guardará al salir");
                }}
                className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-bold ${saved ? "bg-violet-300 text-black" : "border border-white/20 hover:border-white/40"}`}
              >
                {saved ? "✓ Se guardará" : "Guardar al salir"}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function WeeklySummaryCard({
  updates,
  reviewedArtistCount,
  totalArtistCount,
  isChecking,
  releaseTypeFilter,
  navigate,
}: {
  updates: ArtistReleaseUpdate[];
  reviewedArtistCount: number;
  totalArtistCount: number;
  isChecking: boolean;
  releaseTypeFilter: ReleaseTypeFilter;
  navigate: (view: View) => void;
}) {
  const artistCount = new Set(updates.map(({ artist }) => artist.id)).size;
  const emptyMessage = isChecking
    ? "Estamos revisando los lanzamientos de este grupo…"
    : `Sin lanzamientos en los últimos 7 días entre los ${reviewedArtistCount} artistas revisados.`;

  return (
    <section className="mb-7 rounded-3xl border border-green/20 bg-gradient-to-br from-green/[0.10] via-white/[0.035] to-transparent p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-[0.17em] text-green-hi">
            <CalendarDays className="h-4 w-4" /> Resumen de los últimos 7 días
          </p>
          <h2 className="mt-2 text-xl font-black sm:text-2xl">
            {isChecking ? "Buscando novedades…" : `${updates.length} ${updates.length === 1 ? "lanzamiento nuevo" : "lanzamientos nuevos"}`}
          </h2>
          <p className="mt-1 text-xs text-sub">
            {isChecking
              ? "El resumen se actualiza mientras se consultan tus artistas."
              : `${artistCount} ${artistCount === 1 ? "artista" : "artistas"} con lanzamientos · ${reviewedArtistCount} de ${totalArtistCount} artistas revisados${releaseTypeFilter === "all" ? "" : ` · ${releaseTypeLabel(releaseTypeFilter)}`}`}
          </p>
        </div>
        {updates.length > 0 && <span className="rounded-full border border-green/25 bg-green/10 px-3 py-1 text-xs font-bold text-green-hi">Esta semana</span>}
      </div>
      {updates.length > 0 ? (
        <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {updates.slice(0, 3).map(({ artist, album, releaseTimestamp }) => (
            <button
              key={`${artist.id}:${album.id}`}
              type="button"
              onClick={() => album.id && navigate({ type: "album", id: album.id })}
              className="flex min-w-0 items-center gap-3 rounded-2xl border border-white/[0.07] bg-black/20 p-2.5 text-left transition-colors hover:bg-white/[0.07]"
            >
              <Cover src={album.images?.[0]?.url} alt="" className="h-11 w-11 shrink-0 rounded-lg" />
              <span className="min-w-0">
                <span className="block truncate text-[11px] font-semibold text-green-hi">{artist.name}</span>
                <span className="mt-0.5 block truncate text-xs font-bold">{album.name}</span>
                <span className="mt-0.5 block text-[11px] text-sub">{formatReleaseDate(album.release_date, releaseTimestamp)}</span>
              </span>
            </button>
          ))}
        </div>
      ) : !isChecking ? (
        <p className="mt-4 rounded-2xl border border-white/[0.07] bg-black/15 px-4 py-3 text-xs text-sub">{emptyMessage}</p>
      ) : null}
    </section>
  );
}

function ArtistUpdatesBatch({
  artists,
  startIndex,
  accountScope,
  releaseTypeFilter,
  lookbackDays,
  unreadOnly,
  onData,
  navigate,
}: {
  artists: SpArtist[];
  startIndex: number;
  accountScope: string;
  releaseTypeFilter: ReleaseTypeFilter;
  lookbackDays: number;
  unreadOnly: boolean;
  onData: (key: string, data: ArtistBatchData) => void;
  navigate: (view: View) => void;
}) {
  const cacheKey = artistBatchKey(accountScope, artists);
  const { data, error, isLoading } = useSWR<ArtistBatchData>(
    cacheKey,
    () => fetchArtistUpdates(artists),
    {
      revalidateOnFocus: false,
      shouldRetryOnError: false,
      dedupingInterval: FOLLOWED_ARTISTS_CACHE_MS,
      onSuccess: (batchData) => {
        onData(cacheKey, batchData);
        registerNewArtistReleases(batchData.updates);
      },
    },
  );
  const fetchedAt = data?.fetchedAt ?? 0;
  const cutoff = fetchedAt - lookbackDays * 24 * 60 * 60 * 1000;
  const visibleUpdates = (data?.updates ?? []).filter((update) =>
    updateMatchesType(update, releaseTypeFilter) &&
    update.releaseTimestamp >= cutoff &&
    update.releaseTimestamp <= fetchedAt &&
    Boolean(update.artist.id && update.album.id) &&
    (!unreadOnly || (update.artist.id && update.album.id ? isArtistReleaseUnread(update.artist.id, update.album.id) : false)),
  );

  return (
    <section className="mb-9">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-extrabold text-white/85">
          Artistas {startIndex + 1}–{startIndex + artists.length}
        </h2>
        <span className="text-xs text-sub">{artists.length} seguidos</span>
      </div>

      {isLoading ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {artists.slice(0, 6).map((artist) => (
            <div key={artist.id} className="flex animate-pulse items-center gap-3 rounded-xl border border-white/[0.07] bg-card/60 p-3">
              <div className="h-16 w-16 shrink-0 rounded-lg bg-white/10" />
              <div className="min-w-0 flex-1 space-y-2">
                <div className="h-3 w-2/3 rounded bg-white/10" />
                <div className="h-4 w-4/5 rounded bg-white/10" />
                <div className="h-3 w-1/2 rounded bg-white/10" />
              </div>
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="rounded-xl border border-red-300/15 bg-red-300/[0.04] px-4 py-5 text-sm text-red-100/80">
          No pudimos consultar los lanzamientos de este grupo. Puedes volver a intentarlo con «Actualizar».
        </div>
      ) : (
        <>
          {data?.failedArtistCount ? (
            <p className="mb-3 text-xs text-sub">
              No se pudieron consultar {data.failedArtistCount} de estos artistas. El resto de las novedades sí está disponible.
            </p>
          ) : null}
          {visibleUpdates.length ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {visibleUpdates.map(({ artist, album, releaseTimestamp }) => {
                if (!artist.id || !album.id) return null;
                const unread = isArtistReleaseUnread(artist.id, album.id);
                const releaseId = artistReleaseNotificationId(artist.id, album.id);
                return (
                  <article key={releaseId} className={`group flex min-w-0 items-center gap-3 rounded-xl border p-3 transition-colors ${unread ? "border-green/25 bg-green/[0.055]" : "border-white/[0.08] bg-card/65"}`}>
                    <button
                      type="button"
                      onClick={() => album.id && navigate({ type: "album", id: album.id })}
                      aria-label={`Abrir ${album.name} de ${artist.name}`}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      <Cover
                        src={album.images?.[0]?.url}
                        alt={`${album.name} de ${artist.name}`}
                        className="h-16 w-16 shrink-0 rounded-lg"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-semibold text-green-hi">{artist.name}</span>
                        <span className="mt-1 block truncate text-sm font-extrabold text-white group-hover:text-green-hi">{album.name}</span>
                        <span className="mt-1.5 block truncate text-[11px] text-sub">
                          {releaseTypeLabel(getArtistReleaseType(album))} <span aria-hidden="true">·</span> {formatReleaseDate(album.release_date, releaseTimestamp)}
                        </span>
                      </span>
                      {unread && <span className="rounded-full bg-green/15 px-2 py-1 text-[11px] font-extrabold uppercase tracking-wide text-green-hi">Nueva</span>}
                    </button>
                    {unread && (
                      <button
                        type="button"
                        onClick={() => markArtistNotificationRead(releaseId)}
                        aria-label={`Marcar ${album.name} de ${artist.name} como vista`}
                        title="Marcar como vista"
                        className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-green-hi transition-colors hover:bg-green/15"
                      >
                        <Check className="h-4 w-4" />
                      </button>
                    )}
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-white/10 bg-white/[0.02] px-4 py-6 text-center text-sm text-sub">
              {unreadOnly
                ? "No hay novedades sin leer para estos artistas con los filtros actuales."
                : data?.updates.length && releaseTypeFilter !== "all"
                  ? "No hay lanzamientos de este tipo en este grupo."
                  : `No encontramos lanzamientos en los últimos ${lookbackDays} días en este grupo.`}
            </div>
          )}
        </>
      )}
    </section>
  );
}

export default function ArtistNotificationsView({
  navigate,
}: {
  navigate: (view: View) => void;
}) {
  const session = useClientSession();
  const unreadCount = useUnreadArtistNotificationCount();
  const preferences = useArtistNotificationPreferences();
  const releaseTypeFilter = preferences.releaseType;
  const lookbackDays = preferences.lookbackDays;
  const unreadOnly = preferences.unreadOnly;
  const accountScope = session?.userId ?? session?.userName ?? session?.mode ?? "account";
  const canReadFollowedArtists = session?.mode === "sp_dc" || session?.mode === "oauth";
  const {
    data: followedArtists,
    error: followedArtistsError,
    isLoading: isLoadingArtists,
    isValidating: isValidatingArtists,
    mutate: refreshFollowedArtists,
  } = useSWR<SpArtist[]>(
    canReadFollowedArtists ? `followed-artists:${accountScope}` : null,
    fetchFollowedArtists,
    {
      revalidateOnFocus: false,
      shouldRetryOnError: false,
      dedupingInterval: FOLLOWED_ARTISTS_CACHE_MS,
    },
  );
  const { mutate: mutateCache } = useSWRConfig();
  const [visibleCountByAccount, setVisibleCountByAccount] = useState<Record<string, number>>({});
  const [artistQuery, setArtistQuery] = useState("");
  const [batchDataByKey, setBatchDataByKey] = useState<Record<string, ArtistBatchData>>({});
  const [refreshing, setRefreshing] = useState(false);
  const reportBatchData = useCallback((key: string, data: ArtistBatchData) => {
    setBatchDataByKey((current) => current[key] === data ? current : { ...current, [key]: data });
  }, []);
  const normalizedArtistQuery = artistQuery.trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("es-CO");
  const filteredArtists = useMemo(() => {
    const artists = followedArtists ?? [];
    if (!normalizedArtistQuery) return artists;
    return artists.filter((artist) => artist.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("es-CO").includes(normalizedArtistQuery));
  }, [followedArtists, normalizedArtistQuery]);
  const visibleCount = visibleCountByAccount[accountScope] ?? ARTISTS_PER_BATCH;
  const visibleArtists = filteredArtists.slice(0, visibleCount);
  const artistBatches = chunkArtists(visibleArtists);
  const hasMoreArtists = visibleCount < filteredArtists.length;
  const weeklyUpdates = useMemo(() => {
    const updates: ArtistReleaseUpdate[] = [];
    for (const artists of artistBatches) {
      const data = batchDataByKey[artistBatchKey(accountScope, artists)];
      if (!data) continue;
      updates.push(...data.updates.filter((update) =>
        updateMatchesType(update, releaseTypeFilter) &&
        update.releaseTimestamp >= data.fetchedAt - LAST_WEEK_MS &&
        update.releaseTimestamp <= data.fetchedAt,
      ));
    }
    const unique = new Map(updates.map((update) => [`${update.artist.id}:${update.album.id}`, update]));
    return Array.from(unique.values()).sort((a, b) => b.releaseTimestamp - a.releaseTimestamp);
  }, [accountScope, artistBatches, batchDataByKey, releaseTypeFilter]);
  const upcoming = useMemo(() => {
    const all: UpcomingRelease[] = [];
    for (const artists of artistBatches) all.push(...(batchDataByKey[artistBatchKey(accountScope, artists)]?.upcoming ?? []));
    const unique = new Map(all.map((item) => [item.album.id, item]));
    return Array.from(unique.values()).sort((a, b) => a.releaseAt - b.releaseAt);
  }, [accountScope, artistBatches, batchDataByKey]);
  const reviewedArtistCount = artistBatches.reduce((total, artists) =>
    total + (batchDataByKey[artistBatchKey(accountScope, artists)] ? artists.length : 0), 0);
  const isCheckingWeeklySummary = artistBatches.length > 0 && reviewedArtistCount === 0;

  const refresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        refreshFollowedArtists(),
        mutateCache(
          (key) => typeof key === "string" && key.startsWith(`artist-updates:${accountScope}:`),
          undefined,
          { revalidate: true },
        ),
      ]);
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="px-4 pb-12 pt-8 md:px-6">
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="mb-2 flex items-center gap-2 text-xs font-extrabold uppercase tracking-[0.2em] text-green-hi">
            <Bell className="h-4 w-4" /> Tu centro de novedades
          </p>
          <h1 className="text-3xl font-black tracking-tight sm:text-5xl">Notificaciones</h1>
          <p className="mt-2 max-w-2xl text-sm text-sub">
            Lanzamientos de los artistas que sigues, con filtros de tipo, antigüedad y novedades sin leer.
          </p>
        </div>
        {canReadFollowedArtists && (
          <div className="flex flex-wrap items-center gap-2">
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={markAllArtistNotificationsRead}
                className="inline-flex items-center gap-2 rounded-full border border-green/25 bg-green/10 px-4 py-2 text-xs font-bold text-green-hi transition-colors hover:bg-green/20"
              >
                <Check className="h-4 w-4" /> Marcar {unreadCount > 1 ? `${unreadCount} como vistas` : "como vista"}
              </button>
            )}
            <button
              type="button"
              onClick={() => void refresh()}
              disabled={refreshing || isValidatingArtists}
              className="inline-flex items-center gap-2 rounded-full border border-white/15 px-4 py-2 text-xs font-bold text-white/80 transition-colors hover:border-green/50 hover:text-white disabled:cursor-wait disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${refreshing || isValidatingArtists ? "animate-spin" : ""}`} />
              Actualizar
            </button>
          </div>
        )}
      </div>

      {!session ? (
        <div className="rounded-3xl border border-white/10 bg-white/[0.025] px-6 py-14 text-center">
          <Loader2 className="mx-auto mb-4 h-7 w-7 animate-spin text-green-hi" />
          <p className="text-sm text-sub">Cargando tu cuenta de Spotify…</p>
        </div>
      ) : !canReadFollowedArtists ? (
        <div className="rounded-3xl border border-dashed border-white/15 bg-white/[0.025] px-6 py-14 text-center">
          <span className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-full bg-white/5 text-green-hi"><Bell className="h-6 w-6" /></span>
          <h2 className="text-lg font-bold">Conecta tu cuenta de Spotify</h2>
          <p className="mx-auto mt-2 max-w-lg text-sm leading-relaxed text-sub">
            Para mostrar novedades de los artistas que sigues necesitamos acceso a tu biblioteca de Spotify. La sesión actual no permite consultar esa lista.
          </p>
        </div>
      ) : isLoadingArtists ? (
        <div className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.025] px-5 py-8 text-sm text-sub">
          <Loader2 className="h-5 w-5 animate-spin text-green-hi" /> Buscando los artistas que sigues…
        </div>
      ) : followedArtistsError ? (
        <div className="rounded-2xl border border-red-300/15 bg-red-300/[0.04] px-5 py-7 text-sm text-red-100/80">
          No pudimos leer los artistas que sigues. Revisa tu conexión con Spotify e inténtalo de nuevo.
        </div>
      ) : followedArtists?.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-white/15 bg-white/[0.025] px-6 py-14 text-center">
          <span className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-full bg-white/5 text-green-hi"><Disc3 className="h-6 w-6" /></span>
          <h2 className="text-lg font-bold">Aún no sigues a ningún artista</h2>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-sub">
            Cuando sigas artistas en Spotify, sus nuevos lanzamientos aparecerán aquí.
          </p>
          <button
            type="button"
            onClick={() => navigate({ type: "search" })}
            className="mt-5 inline-flex items-center gap-2 rounded-full bg-green px-4 py-2 text-xs font-extrabold text-black transition-colors hover:bg-green-hi"
          >
            <Sparkles className="h-4 w-4" /> Descubrir música
          </button>
        </div>
      ) : (
        <>
          <div className="mb-5 grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_190px_150px_auto]">
            <label className="flex min-w-0 items-center gap-2 rounded-xl border border-white/10 bg-black/20 px-3 focus-within:border-green/50">
              <Search className="h-4 w-4 shrink-0 text-sub" />
              <input
                type="search"
                value={artistQuery}
                onChange={(event) => setArtistQuery(event.target.value)}
                placeholder="Buscar entre los artistas que sigues"
                aria-label="Buscar artista seguido"
                className="h-11 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-sub/70"
              />
            </label>
            <label className="flex min-w-0 items-center gap-2 rounded-xl border border-white/10 bg-black/20 px-3 focus-within:border-green/50">
              <Filter className="h-4 w-4 shrink-0 text-sub" />
              <select
                value={releaseTypeFilter}
                onChange={(event) => setArtistNotificationPreferences({ releaseType: event.target.value as ReleaseTypeFilter })}
                aria-label="Filtrar por tipo de lanzamiento"
                className="h-11 min-w-0 flex-1 bg-transparent text-sm text-white outline-none"
              >
                <option value="all" className="bg-panel">Todos los tipos</option>
                <option value="album" className="bg-panel">Álbumes</option>
                <option value="ep" className="bg-panel">EP</option>
                <option value="single" className="bg-panel">Sencillos</option>
              </select>
            </label>
            <label className="flex items-center gap-2 rounded-xl border border-white/10 bg-black/20 px-3 focus-within:border-green/50">
              <CalendarDays className="h-4 w-4 shrink-0 text-sub" />
              <select
                value={lookbackDays}
                onChange={(event) => setArtistNotificationPreferences({ lookbackDays: Number(event.target.value) as (typeof NOTIFICATION_LOOKBACK_OPTIONS)[number] })}
                aria-label="Antigüedad máxima de lanzamientos"
                className="h-11 min-w-0 flex-1 bg-transparent text-sm text-white outline-none"
              >
                <option value={7} className="bg-panel">7 días</option>
                <option value={30} className="bg-panel">30 días</option>
                <option value={90} className="bg-panel">90 días</option>
                <option value={365} className="bg-panel">12 meses</option>
              </select>
            </label>
            <button
              type="button"
              aria-pressed={unreadOnly}
              onClick={() => setArtistNotificationPreferences({ unreadOnly: !unreadOnly })}
              className={`inline-flex h-11 items-center justify-center gap-2 rounded-xl border px-3 text-xs font-bold transition-colors ${unreadOnly ? "border-green/35 bg-green/10 text-green-hi" : "border-white/10 bg-black/20 text-white/75 hover:border-green/40 hover:text-white"}`}
            >
              {unreadOnly ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
              {unreadOnly ? "Solo sin leer" : "Filtrar no leídas"} {unreadCount > 0 && <span className="rounded-full bg-green px-1.5 py-0.5 text-[11px] font-extrabold text-black">{unreadCount > 99 ? "99+" : unreadCount}</span>}
            </button>
          </div>
          {normalizedArtistQuery && filteredArtists.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/15 bg-white/[0.025] px-5 py-9 text-center text-sm text-sub">
              No encontramos artistas seguidos que coincidan con «{artistQuery.trim()}».
            </div>
          ) : (
            <>
              <p className="mb-4 text-xs text-sub">
                Mostrando {visibleArtists.length} de {filteredArtists.length} artistas{normalizedArtistQuery ? " encontrados" : " seguidos"}. Los lanzamientos se consultan progresivamente.
              </p>
              <UpcomingReleasesCard releases={upcoming} navigate={navigate} />
              <WeeklySummaryCard
                updates={weeklyUpdates}
                reviewedArtistCount={reviewedArtistCount}
                totalArtistCount={filteredArtists.length}
                isChecking={isCheckingWeeklySummary}
                releaseTypeFilter={releaseTypeFilter}
                navigate={navigate}
              />
              {artistBatches.map((artists, index) => (
                <ArtistUpdatesBatch
                  key={artistBatchKey(accountScope, artists)}
                  artists={artists}
                  startIndex={index * ARTISTS_PER_BATCH}
                  accountScope={accountScope}
                  releaseTypeFilter={releaseTypeFilter}
                  lookbackDays={lookbackDays}
                  unreadOnly={unreadOnly}
                  onData={reportBatchData}
                  navigate={navigate}
                />
              ))}
            </>
          )}
          {hasMoreArtists && (
            <div className="flex justify-center border-t border-white/[0.07] pt-6">
              <button
                type="button"
                onClick={() => setVisibleCountByAccount((current) => ({
                  ...current,
                  [accountScope]: Math.min(visibleCount + ARTISTS_PER_BATCH, filteredArtists.length),
                }))}
                className="rounded-full border border-white/15 px-5 py-2.5 text-sm font-bold text-white/80 transition-colors hover:border-green/50 hover:text-white"
              >
                Cargar novedades de los siguientes artistas
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
