import { NextRequest, NextResponse } from "next/server";
import { applyRefinement, isDjRefinement, REFINEMENT_LABELS, refinementQueries, type DjRefinement } from "@/lib/dj-refine";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";
import {
  resolveSpotuiSession,
  spotuiGetAlbum,
  spotuiGetArtistOverview,
  spotuiGetLikedTracks,
  spotuiGetMostPlayedTracks,
  spotuiGetTopArtists,
  spotuiGetTopTracks,
  spotuiGetTrackRadio,
  spotuiSearch,
} from "@/lib/spotui-engine";
import { toTrack, type SpArtist, type SpTrack, type Track } from "@/lib/types";
import { artistKey, pickArtistMatch, trackCreditsArtist } from "@/lib/dj-artist-match";
import { ARTIST_RELEASE_LOOKBACK_DAYS, getReleaseTimestamp } from "@/lib/artist-notifications";
import { fisherYatesShuffle } from "@/lib/random";
import {
  CONTEXTS,
  DECADES,
  DEFAULT_QUANTITY,
  DEFAULT_TRACK_MS,
  DJ_HELP_REPLY,
  GENRE_MAP,
  LANGUAGES,
  MAX_HOURS,
  MOODS,
  canonicalArtist,
  detectGenres,
  detectMoods,
  extractDurationMinutes,
  estimateTracksForHours,
  parseDjRequest,
  refineWithoutSession,
  resolveDjSongRouteIntent,
  type DjIntent,
} from "@/lib/dj-nlu";

export const dynamic = "force-dynamic";

function normSig(t: Track): string {
  return `${t.title.toLowerCase().replace(/\(.*?\)|\[.*?\]/g, "").trim()}|${(
    t.artists[0]?.name ?? ""
  )
    .toLowerCase()
    .trim()}`;
}

function normalizeArtistName(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
}

/**
 * ¿El nombre de artista cubre la consulta? Contención por palabras:
 * «mago de oz» cubre «mago oz». Sirve para validar top-hits de Spotify.
 */
function artistNameMatchesQuery(name: string, query: string): boolean {
  const nn = normalizeArtistName(name).split(" ").filter(Boolean);
  const nq = normalizeArtistName(query).split(" ").filter(Boolean);
  if (nn.length === 0 || nq.length === 0) return false;
  return nq.every((w) => nn.includes(w));
}

const MAX_TRACKS_HARD_CAP = 200;
/** Tope de una sesión de artistas: suficiente para «pon 8 horas de X» (~160 temas). */
const ARTIST_SESSION_HARD_CAP = 160;
/** Límite de seguridad para no persistir colas gigantes en almacenamiento local. */
const ARTIST_CATALOG_HARD_CAP = 1200;
const SPOTIFY_SEARCH_PAGE_SIZE = 50;
const SPOTIFY_SEARCH_MAX_RESULTS = 1000;

/** Búsqueda escalable: repite consultas con offsets distintos hasta alcanzar `target`. */
async function collectTracks(
  token: string,
  queries: string[],
  target: number,
): Promise<Track[]> {
  const seen = new Set<string>();
  const out: Track[] = [];

  const expanded: { q: string; offset: number }[] = [];
  const rounds = Math.ceil(target / 14) + 1;
  for (const q of queries) {
    for (let r = 0; r < rounds; r++) {
      expanded.push({ q, offset: r * 14 });
    }
  }

  for (let i = 0; i < expanded.length && out.length < target; i += 4) {
    const batch = expanded.slice(i, i + 4);
    const results = await Promise.all(
      batch.map(({ q, offset }) =>
        spotuiSearch(token, q, 14, offset)
          .then((r) => r.tracks.items.map((st) => toTrack(st)))
          .catch(() => [] as Track[]),
      ),
    );
    for (const list of results) {
      for (const t of list) {
        if (out.length >= target) break;
        const sig = normSig(t);
        if (seen.has(sig) || !t.title) continue;
        seen.add(sig);
        out.push(t);
      }
    }
  }

  return out.slice(0, target);
}

function shuffleArray<T>(arr: T[]): T[] {
  return fisherYatesShuffle(arr);
}

async function searchTracks(
  token: string,
  query: string,
  limit = 14,
): Promise<Track[]> {
  try {
    const r = await spotuiSearch(token, query, limit, 0);
    return r.tracks.items.map((st) => toTrack(st));
  } catch {
    return [];
  }
}

/**
 * Obtiene canciones estrictamente de los artistas dados (autor o colaboración oficial).
 * Usa rondas con offset para honrar cantidades grandes («dame 80 de queen»).
 */
async function getStrictArtistTracks(
  token: string,
  artistNames: string[],
  perArtist = 18,
): Promise<Track[]> {
  const out: Track[] = [];
  const seen = new Set<string>();
  // Rondas de offset según lo pedido: más cantidad, más páginas (máx 8 por artista),
  // el doble que el objetivo para compensar duplicados y filtrados estrictos.
  const pageCount = perArtist <= 25 ? 1 : Math.min(8, Math.ceil((perArtist + 10) / 25));
  const offsets = Array.from({ length: pageCount }, (_, i) => i * 25);
  const pageSize = 25;

  for (const name of artistNames) {
    const rounds = await Promise.all(
      offsets.map((offset) =>
        Promise.all([
          spotuiSearch(token, `artist:"${name}"`, pageSize, offset)
            .then((r) => r.tracks.items.map((st) => toTrack(st)))
            .catch(() => [] as Track[]),
          spotuiSearch(token, name, pageSize, offset)
            .then((r) => r.tracks.items.map((st) => toTrack(st)))
            .catch(() => [] as Track[]),
        ]),
      ),
    );
    const [byQuote, byPlain] = [[...rounds.flatMap(([q]) => q)], [...rounds.flatMap(([, p]) => p)]] as const;

    let added = 0;
    for (const t of [...byQuote, ...byPlain]) {
      if (added >= perArtist) break;
      // Nombre completo, no fragmentos: «Bad» ya no pasa por «Bad Bunny» ni al revés.
      const matches = artistNames.some((allowed) => trackCreditsArtist(t, allowed));
      if (!matches) continue;
      const sig = normSig(t);
      if (seen.has(sig)) continue;
      seen.add(sig);
      added += 1;
      out.push({ ...t, isRecommended: false });
    }
  }

  return out;
}

/** Cantidad pedida saneada (1..200). */
function clampTarget(quantity: number): number {
  if (!Number.isFinite(quantity)) return DEFAULT_QUANTITY;
  return Math.max(1, Math.min(MAX_TRACKS_HARD_CAP, Math.floor(quantity)));
}

/** «90» -> «1 hora y media», «120» -> «2 horas», «30» -> «media hora». */
function humanDuration(minutes: number): string {
  const m = Math.max(5, Math.round(minutes / 5) * 5);
  if (m < 60) return m === 30 ? "media hora" : `${m} minutos`;
  const hours = m / 60;
  if (Number.isInteger(hours)) return hours === 1 ? "1 hora" : `${hours} horas`;
  if (Math.abs((hours % 1) - 0.5) < 0.01) return `${Math.floor(hours)} ${Math.floor(hours) === 1 ? "hora" : "horas"} y media`;
  return `${(Math.round(hours * 10) / 10).toLocaleString("es", { minimumFractionDigits: 1 })} horas`;
}

/** Resuelve nombres crudos a artistas canónicos de Spotify (con fallback al alias). */
async function resolveArtistNames(token: string, rawNames: string[]): Promise<string[]> {
  const resolved: string[] = [];
  for (const rawName of rawNames) {
    const search = await spotuiSearch(token, rawName, 5, 0).catch(() => null);
    const items = search?.artists?.items ?? [];
    // El primero que Spotify devuelve no siempre es el pedido: se prefiere el que coincide de nombre.
    const match = pickArtistMatch(items, rawName);
    resolved.push(match?.name ?? canonicalArtist(rawName));
  }
  return resolved;
}

/**
 * Consultas extra desde géneros/moods mencionados junto a década/contexto/idioma
 * («rock de los 80», «cumbia para cocinar») para que nada se pierda.
 */
function blendPromptQueries(prompt: string): string[] {
  const extra: string[] = [];
  for (const g of detectGenres(prompt).slice(0, 2)) {
    extra.push(...(GENRE_MAP[g]?.queries.slice(0, 2) ?? []));
  }
  const moodKey = detectMoods(prompt)[0];
  const moodDef = moodKey ? MOODS.find((m) => m.key === moodKey) : null;
  if (moodDef) extra.push(...moodDef.queries.slice(0, 1));
  return extra;
}

function withTag(list: Track[], themeTag: string, badgeEvery = 0): Track[] {
  return list.map((t, i) => {
    const rec = badgeEvery > 0 && (i + 1) % badgeEvery === 0;
    return {
      ...t,
      isRecommended: rec,
      recommendBadge: rec ? "DJ Livi" : undefined,
      themeTag,
    };
  });
}

function fmtCompact(n: number): string {
  try {
    return new Intl.NumberFormat("es", { notation: "compact" }).format(n);
  } catch {
    return String(n);
  }
}

/**
 * Construye una sesión intercalando artistas: rota entre los artistas pedidos
 * para que ninguno domine la fila.
 */
function roundRobinArtists(artists: string[], tracks: Track[], max = 30): Track[] {
  const byArtist = new Map<string, Track[]>();
  for (const name of artists) {
    const norm = normalizeArtistName(name);
    byArtist.set(
      norm,
      tracks.filter((t) =>
        t.artists.some((a) => {
          const an = normalizeArtistName(a.name);
          return an === norm || an.includes(norm) || norm.includes(an);
        }),
      ),
    );
  }

  const queues = shuffleArray([...byArtist.values()].map((list) => shuffleArray(list)));
  const out: Track[] = [];
  let added = true;
  while (out.length < max && added) {
    added = false;
    for (const q of queues) {
      const next = q.shift();
      if (next) {
        out.push(next);
        added = true;
      }
    }
  }
  return out;
}

/**
 * Sesión de CANCIÓN ESPECÍFICA: la canción pedida de primeras, seguida de
 * canciones del mismo artista y de Spotify Radio. Compartida por la rama
 * `song` y por el rescate de títulos que llegaron como artista («pon creep»).
 */
async function buildSongSession(
  session: { token: string },
  primary: Track,
  firstName: string,
  quantity: number,
): Promise<Record<string, unknown>> {
  const primaryArtist = primary.artists[0]?.name ?? "";

  const queue: Track[] = [
    { ...primary, isRecommended: false, themeTag: `🎵 ${primary.title}` },
  ];

  const [artistTracks, radioTracks] = await Promise.all([
    primaryArtist
      ? searchTracks(session.token, `artist:"${primaryArtist}"`, 20).catch(() => [] as Track[])
      : Promise.resolve([] as Track[]),
    primary.spotifyId
      ? spotuiGetTrackRadio(session.token, primary.spotifyId)
          .catch(() => [] as SpTrack[])
          .then((l) => l.map((st) => toTrack(st)))
      : Promise.resolve([] as Track[]),
  ]);

  const seen = new Set([primary.key, primary.title.toLowerCase()]);
  for (const t of artistTracks) {
    if (queue.length >= quantity) break;
    if (seen.has(t.key) || seen.has(t.title.toLowerCase())) continue;
    seen.add(t.key);
    queue.push({ ...t, isRecommended: false, themeTag: `🎵 ${primary.title}` });
  }
  for (const t of radioTracks) {
    if (queue.length >= quantity) break;
    if (seen.has(t.key) || seen.has(t.title.toLowerCase())) continue;
    seen.add(t.key);
    queue.push({
      ...t,
      isRecommended: true,
      recommendBadge: "Relacionadas",
      themeTag: `🎵 ${primary.title}`,
    });
  }

  return {
    reply: `¡Listo **${firstName}**! Te puse **«${primary.title}» de ${primaryArtist}** de primeras, seguida de canciones de ${primaryArtist} y otras relacionadas que combinan con su vibra.`,
    speech: `¡Sale, ${firstName}! Ahí viene ${primary.title} de ${primaryArtist}.`,
    sessionTitle: `🎵 ${primary.title}`,
    tracks: queue,
    sessionArtists: primaryArtist ? [primaryArtist] : [],
    suggestedPrompts: [
      `🔥 Más de ${primaryArtist}`,
      "🎲 Sorpréndeme",
      "☕ Cámbialo a algo chill",
    ],
  };
}

/* ============================================================================
 * SESIONES POR DURACIÓN («pon 30 horas de bad bunny, feid y karol g»)
 * ========================================================================== */

/** Tope duro de canciones en una sesión larga (≈ 70 h de música real). */
const MAX_HOURS_TRACKS = 1200;

/**
 * Duración asumida al DIMENSIONAR el catálogo a reunir (2:45). Es más corta
 * que la media típica a propósito: si las canciones reales son más breves de
 * lo previsto, la sesión igual cubre las horas pedidas.
 */
const POOL_TRACK_MS = 165_000;

/** Álbumes que se recorren por artista al armar una sesión larga. */
function albumBudgetFor(artistCount: number): number {
  if (artistCount <= 1) return 30;
  if (artistCount === 2) return 22;
  return 14;
}

/** «30 h», «1 h 30 min», «45 min» para los textos de DJ Livi. */
function formatHoursLabel(hours: number): string {
  const totalMinutes = Math.round(hours * 60);
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  if (h <= 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** Año de un álbum («2024-05-01» o «2024») para ordenar la discografía. */
function releaseYear(releaseDate: string | undefined): number {
  const year = Number(String(releaseDate ?? "").slice(0, 4));
  return Number.isFinite(year) ? year : 0;
}

/**
 * Reúne canciones de UN artista hasta `target`: primero búsquedas
 * («artist:"X"» y el nombre a secas con offsets) y después su discografía
 * (álbumes completos), que es lo que permite sesiones de muchas horas.
 */
async function collectArtistLongTracks(
  token: string,
  artistName: string,
  target: number,
  seen: Set<string>,
  albumBudget: number,
): Promise<Track[]> {
  // El id del artista hace exacto el filtro: nada de homónimos ni nombres parecidos.
  const found = await spotuiSearch(token, artistName, 5, 0).catch(() => null);
  const artistId = (pickArtistMatch(found?.artists?.items ?? [], artistName) as { id?: string } | undefined)?.id ?? null;
  const matchesArtist = (t: Track) => trackCreditsArtist(t, artistName, artistId);

  const out: Track[] = [];
  const push = (t: Track) => {
    if (out.length >= target || !t.title) return;
    const sig = normSig(t);
    if (seen.has(sig)) return;
    seen.add(sig);
    out.push(t);
  };

  // 1) Búsquedas paralelas con offsets crecientes.
  const offsets = target > 80 ? [0, 50, 100] : target > 30 ? [0, 50] : [0];
  for (const offset of offsets) {
    if (out.length >= target) break;
    const results = await Promise.all([
      spotuiSearch(token, `artist:"${artistName}"`, 50, offset).catch(() => null),
      spotuiSearch(token, artistName, 50, offset).catch(() => null),
    ]);
    for (const r of results) {
      for (const st of r?.tracks?.items ?? []) {
        const t = toTrack(st);
        if (matchesArtist(t)) push(t);
      }
    }
  }

  // 2) Discografía completa en oleadas de 4 álbumes.
  if (out.length < target && albumBudget > 0) {
    if (artistId) {
      const overview = await spotuiGetArtistOverview(token, artistId).catch(() => null);
      const albums = [...(overview?.albums ?? [])]
        .sort((a, b) => releaseYear(b.release_date) - releaseYear(a.release_date))
        .slice(0, albumBudget);
      for (let i = 0; i < albums.length && out.length < target; i += 4) {
        const wave = albums.slice(i, i + 4);
        const loaded = await Promise.all(
          wave.map((al) =>
            al.id ? spotuiGetAlbum(token, al.id).catch(() => null) : Promise.resolve(null),
          ),
        );
        // Los recopilatorios donde aparece el artista traen canciones de otros: solo entran las suyas
        // (y sus colaboraciones). Este era el origen de «canciones nada que ver» en las sesiones largas.
        for (const album of loaded) {
          for (const st of album?.tracks?.items ?? []) {
            const track = toTrack(st);
            if (!track.artists.length || matchesArtist(track)) push(track);
          }
        }
      }
    }
  }

  return out;
}

function normalizeArtistCredit(name: string): string {
  return normalizeArtistName(name).replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
}

function artistCatalogSignature(track: Track): string {
  const title = normalizeArtistCredit(track.title);
  const artists = track.artists
    .map((artist) => normalizeArtistCredit(artist.name))
    .filter(Boolean)
    .sort()
    .join("|");
  return title && artists ? `${title}|${artists}` : track.key;
}

interface CompleteArtistCatalog {
  artistName: string;
  tracks: Track[];
  incomplete: boolean;
}

/**
 * Reúne todo el catálogo de un artista: pagina búsquedas de canciones y álbumes,
 * incluye la discografía expuesta por Spotify y recorre todas las páginas de cada
 * álbum. Deduplica canciones repetidas entre sencillos, álbumes y reediciones.
 */
async function collectAllArtistCatalog(token: string, requestedName: string): Promise<CompleteArtistCatalog> {
  const queryVariants = [...new Set([`artist:"${requestedName}"`, requestedName])];
  const firstPages = await Promise.all(
    queryVariants.map((query) => spotuiSearch(token, query, SPOTIFY_SEARCH_PAGE_SIZE, 0).catch(() => null)),
  );
  let incomplete = firstPages.some((page) => page === null);
  const artistCandidates = firstPages.flatMap((page) => page?.artists?.items ?? []);
  const exactArtist = artistCandidates.find(
    (artist) => normalizeArtistName(artist.name) === normalizeArtistName(requestedName),
  );
  const similarArtist = artistCandidates.find((artist) => artistNameMatchesQuery(artist.name, requestedName));
  const artist = exactArtist ?? similarArtist;
  const artistName = artist?.name ?? canonicalArtist(requestedName);
  const artistKey = normalizeArtistCredit(artistName);
  const overview = artist?.id
    ? await spotuiGetArtistOverview(token, artist.id).catch(() => {
        incomplete = true;
        return null;
      })
    : null;
  if (!artist?.id) incomplete = true;

  const tracks: Track[] = [];
  const seenTracks = new Set<string>();
  const albumIds = new Set<string>();
  const addTrack = (sourceTrack: SpTrack) => {
    const track = toTrack(sourceTrack);
    if (!track.title || !track.artists.some((credit) => normalizeArtistCredit(credit.name) === artistKey)) return;
    const signature = artistCatalogSignature(track);
    if (seenTracks.has(signature) || seenTracks.has(track.key)) return;
    if (tracks.length >= ARTIST_CATALOG_HARD_CAP) {
      incomplete = true;
      return;
    }
    seenTracks.add(signature);
    seenTracks.add(track.key);
    tracks.push({ ...track, isRecommended: false, themeTag: `🎤 ${artistName}` });
  };
  const addAlbum = (album: { id?: string | null; uri?: string; artists?: { name: string }[] }, fromArtistOverview = false) => {
    const id = album.id ?? album.uri?.split(":").pop();
    if (!id) return;
    const belongsToArtist = album.artists?.some((credit) => normalizeArtistCredit(credit.name) === artistKey) ?? false;
    if (!fromArtistOverview && !belongsToArtist) return;
    albumIds.add(id);
  };
  const processSearchPage = (page: Awaited<ReturnType<typeof spotuiSearch>> | null) => {
    if (!page) return;
    for (const sourceTrack of page.tracks?.items ?? []) addTrack(sourceTrack);
    for (const album of page.albums?.items ?? []) addAlbum(album);
  };
  const resultCount = (page: Awaited<ReturnType<typeof spotuiSearch>> | null, type: "tracks" | "albums") => {
    const section = page?.[type];
    if (!section) return 0;
    return Number.isFinite(section.total) ? section.total : section.items?.length ?? 0;
  };

  for (const sourceTrack of overview?.topTracks ?? []) addTrack(sourceTrack);
  for (const album of overview?.albums ?? []) addAlbum(album, true);
  firstPages.forEach(processSearchPage);

  const searchJobs: { query: string; offset: number }[] = [];
  for (const [index, query] of queryVariants.entries()) {
    const page = firstPages[index];
    const total = Math.max(resultCount(page, "tracks"), resultCount(page, "albums"));
    if (total > SPOTIFY_SEARCH_MAX_RESULTS) incomplete = true;
    for (let offset = SPOTIFY_SEARCH_PAGE_SIZE; offset < Math.min(total, SPOTIFY_SEARCH_MAX_RESULTS); offset += SPOTIFY_SEARCH_PAGE_SIZE) {
      searchJobs.push({ query, offset });
    }
  }
  for (let index = 0; index < searchJobs.length && tracks.length < ARTIST_CATALOG_HARD_CAP; index += 4) {
    const batch = searchJobs.slice(index, index + 4);
    const pages = await Promise.all(
      batch.map(({ query, offset }) => spotuiSearch(token, query, SPOTIFY_SEARCH_PAGE_SIZE, offset).catch(() => null)),
    );
    if (pages.some((page) => page === null)) incomplete = true;
    pages.forEach(processSearchPage);
  }
  if (tracks.length >= ARTIST_CATALOG_HARD_CAP) incomplete = true;

  const albums = [...albumIds].slice(0, 500);
  if (albumIds.size > albums.length) incomplete = true;
  for (let index = 0; index < albums.length && tracks.length < ARTIST_CATALOG_HARD_CAP; index += 4) {
    await Promise.all(albums.slice(index, index + 4).map(async (albumId) => {
      let offset = 0;
      let total = Number.POSITIVE_INFINITY;
      while (offset < total && tracks.length < ARTIST_CATALOG_HARD_CAP) {
        const album = await spotuiGetAlbum(token, albumId, offset, SPOTIFY_SEARCH_PAGE_SIZE).catch(() => null);
        if (!album) {
          incomplete = true;
          break;
        }
        const pageTracks: SpTrack[] = album.tracks?.items ?? [];
        total = Number.isFinite(album.tracks?.total)
          ? album.tracks.total
          : Number.isFinite(album.total_tracks)
            ? album.total_tracks
            : pageTracks.length;
        if (pageTracks.length === 0) {
          if (offset < total) incomplete = true;
          break;
        }
        for (const sourceTrack of pageTracks) {
          if (sourceTrack.artists?.length > 0) addTrack(sourceTrack);
          else addTrack({ ...sourceTrack, artists: [{ id: artist?.id ?? null, name: artistName }] });
        }
        const nextOffset = offset + pageTracks.length;
        const explicitNext = Number(album.tracks?.next);
        if (Number.isFinite(explicitNext) && explicitNext > offset) offset = explicitNext;
        else if (nextOffset < total) offset = nextOffset;
        else break;
      }
    }));
  }
  if (tracks.length >= ARTIST_CATALOG_HARD_CAP) incomplete = true;

  return { artistName, tracks, incomplete };
}

/**
 * Reúne pistas de varias consultas temáticas (género, mood, contexto) con
 * offsets hasta acercarse a `target`. Corta cuando las consultas se agotan.
 */
async function collectThemedLongTracks(
  token: string,
  queries: string[],
  target: number,
): Promise<Track[]> {
  const unique = Array.from(new Set(queries.map((q) => q.trim()).filter((q) => q.length >= 2))).slice(0, 8);
  if (unique.length === 0 || target <= 0) return [];

  const seen = new Set<string>();
  const out: Track[] = [];
  const rounds = Math.min(9, Math.ceil(target / (unique.length * 20)) + 1);

  for (let round = 0; round < rounds && out.length < target; round++) {
    const offset = round * 20;
    const batches = await Promise.all(
      unique.map((q) => spotuiSearch(token, q, 20, offset).catch(() => null)),
    );
    let added = 0;
    for (const r of batches) {
      for (const st of r?.tracks?.items ?? []) {
        if (out.length >= target) break;
        const t = toTrack(st);
        if (!t.title) continue;
        const sig = normSig(t);
        if (seen.has(sig)) continue;
        seen.add(sig);
        out.push(t);
        added += 1;
      }
      if (out.length >= target) break;
    }
    if (added === 0) break;
  }

  return out;
}

/**
 * Reparte en turnos listas YA reunidas por artista (sin volver a filtrar por
 * nombre: así las colaboraciones de la discografía no se pierden).
 */
function interleavePools(pools: Track[][], cap: number): Track[] {
  const queues = shuffleArray(pools.filter((list) => list.length > 0).map((list) => shuffleArray(list)));
  const out: Track[] = [];
  let added = true;
  while (out.length < cap && added) {
    added = false;
    for (const q of queues) {
      const next = q.shift();
      if (!next) continue;
      out.push(next);
      added = true;
      if (out.length >= cap) break;
    }
  }
  return out;
}

/**
 * Arma la cola que cubre la duración pedida tomando canciones en orden hasta
 * llegar a las horas (usa la duración real y estima las pistas sin dato).
 */
function takeTracksForDuration(pool: Track[], targetMs: number, cap: number): { queue: Track[]; coveredMs: number } {
  const queue: Track[] = [];
  let coveredMs = 0;
  for (const t of pool) {
    if (queue.length >= cap) break;
    queue.push(t);
    coveredMs += t.durationMs > 0 ? t.durationMs : DEFAULT_TRACK_MS;
    if (coveredMs >= targetMs) break;
  }
  return { queue, coveredMs };
}

/**
 * Sesión larga por DURACIÓN: «pon 30 horas de i, k, l artistas».
 * Funciona de uno a cinco artistas (round-robin equilibrado) y también con
 * géneros, moods o contextos («30 horas de rock», «8 horas para dormir»).
 * Devuelve el payload; el POST lo envuelve en NextResponse.
 */
async function handleHoursRequest(
  session: { token: string },
  intent: Extract<DjIntent, { kind: "hours" }>,
  firstName: string,
): Promise<Record<string, unknown>> {
  const hoursLabel = formatHoursLabel(intent.hours);
  const targetMs = Math.round(intent.hours * 3_600_000);
  const poolCap = Math.min(
    MAX_HOURS_TRACKS,
    Math.max(1, estimateTracksForHours(intent.hours, POOL_TRACK_MS)),
  );
  const resolvedArtists =
    intent.artists.length > 0 ? await resolveArtistNames(session.token, intent.artists) : [];

  let pool: Track[] = [];

  if (resolvedArtists.length > 0) {
    // Uno o varios artistas: catálogo de cada uno y reparto round-robin.
    const seen = new Set<string>();
    const perArtist = Math.ceil(poolCap / resolvedArtists.length) + 3;
    const albumBudget = albumBudgetFor(resolvedArtists.length);
    const pools: Track[][] = [];
    for (let i = 0; i < resolvedArtists.length; i += 3) {
      const wave = resolvedArtists.slice(i, i + 3);
      const gathered = await Promise.all(
        wave.map((name) =>
          collectArtistLongTracks(session.token, name, perArtist, seen, albumBudget).catch(
            () => [] as Track[],
          ),
        ),
      );
      pools.push(...gathered);
    }
    // Colaboraciones compartidas por dos artistas se cuentan una sola vez.
    const seenOut = new Set<string>();
    pool = interleavePools(pools, poolCap).filter((t) => {
      const sig = normSig(t);
      if (seenOut.has(sig)) return false;
      seenOut.add(sig);
      return true;
    });
  } else {
    // Sin artistas: colecciones por género, sentimiento o momento del día.
    const queries: string[] = [];
    for (const ctx of intent.contexts) {
      const def = CONTEXTS.find((c) => c.key === ctx);
      if (def) queries.push(...def.queries.slice(0, 3));
    }
    for (const mood of intent.moods) {
      const def = MOODS.find((m) => m.key === mood);
      if (def) queries.push(...def.queries.slice(0, 2));
    }
    for (const genre of intent.genres) {
      queries.push(...(GENRE_MAP[genre]?.queries.slice(0, 3) ?? []));
    }
    if (intent.subject) queries.push(intent.subject);
    if (queries.length === 0) queries.push("éxitos del momento", "greatest hits", "top hits");
    pool = await collectThemedLongTracks(session.token, queries, poolCap);
  }

  const themeLabel = resolvedArtists.length > 0 ? resolvedArtists.join(" + ") : intent.subject;
  const themeTag = `⏱️ ${hoursLabel}${themeLabel ? ` · ${themeLabel}` : ""}`.slice(0, 70);
  const { queue, coveredMs } = takeTracksForDuration(pool, targetMs, MAX_HOURS_TRACKS);
  const finalQueue: Track[] = queue.map((t) => ({ ...t, isRecommended: false, themeTag }));

  if (finalQueue.length === 0) {
    return ({
      reply: `No encontré canciones suficientes para una sesión de **${hoursLabel}**${
        resolvedArtists.length > 0 ? ` de **${resolvedArtists.join(", ")}**` : ""
      }. Probemos con otro artista, género o un rango menor y lo intento otra vez.`,
      speech: `No pude reunir canciones para armar esa sesión de ${hoursLabel}.`,
      sessionTitle: `⏱️ ${hoursLabel}`,
      tracks: [],
      sessionArtists: resolvedArtists,
      noTracksOk: true,
    });
  }

  const coveredLabel = humanDuration(coveredMs / 60_000);
  const reachedTarget = coveredMs >= targetMs;
  const playlistName = `${hoursLabel}${themeLabel ? ` · ${themeLabel}` : ""}`.slice(0, 80);
  const whoText =
    resolvedArtists.length > 0
      ? `de **${resolvedArtists.join(", ")}**`
      : intent.subject
        ? `de **${intent.subject}**`
        : "de **lo más sonado del momento**";
  const speechWho = resolvedArtists.length > 0 ? ` de ${resolvedArtists.join(" y ")}` : "";
  const saveHint = `Si quieres conservarla, dime «guarda esta sesión como ${hoursLabel} de música».`;
  // Decir qué se entendió: solo canciones del artista (y sus colaboraciones) y, si el nombre
  // pedido no coincidía con ningún artista, cuál se usó, para que el usuario pueda corregirlo.
  const guessed = intent.artists
    .map((raw, index) => ({ raw, used: resolvedArtists[index] }))
    .filter(({ raw, used }) => used && !artistNameMatchesQuery(used, raw) && !artistNameMatchesQuery(raw, used) && !artistNameMatchesQuery(used, canonicalArtist(raw)));
  const understood = [
    resolvedArtists.length > 0
      ? `Solo entran canciones ${resolvedArtists.length === 1 ? `de **${resolvedArtists[0]}**` : "de esos artistas"} y colaboraciones donde ${resolvedArtists.length === 1 ? "aparece" : "aparecen"}.`
      : "",
    ...guessed.map(({ raw, used }) => `No encontré a «${raw}» tal cual; usé a **${used}**. Si no era, dime el nombre exacto.`),
  ].filter(Boolean).join(" ");

  // «crea una lista de 30 horas de X»: la lista se guarda en la biblioteca de ONDA.
  if (intent.playlist) {
    return ({
      action: "create_playlist",
      playlistName,
      reply: `¡De una **${firstName}**! Preparé **${finalQueue.length} canciones** ${whoText} para tu **lista de ${hoursLabel}** (aprox. ${coveredLabel} reales de música).`,
      speech: `Preparé tu lista de ${hoursLabel} con ${finalQueue.length} canciones${speechWho}. Ya quedó guardada en tu biblioteca.`,
      sessionTitle: `📀 ${playlistName}`,
      tracks: finalQueue,
      sessionArtists: resolvedArtists,
      suggestedPrompts: [
        `▶️ Ponme la lista de ${hoursLabel}`,
        resolvedArtists[0] ? `🔥 Lo mejor de ${resolvedArtists[0]}` : "📈 Los éxitos del momento",
        "🎲 Sorpréndeme",
      ],
    });
  }

  const reply = reachedTarget
    ? `¡Listo **${firstName}**! Armé una **sesión de ${hoursLabel}** con **${finalQueue.length} canciones** ${whoText} (aprox. ${coveredLabel} reales). Ya está en tu cola. ${understood ? `${understood} ` : ""}${saveHint}`
    : `¡Listo **${firstName}**! Reuní **${finalQueue.length} canciones** ${whoText}: dan aprox. **${coveredLabel}** (pediste ${hoursLabel}). Es todo lo que puedo juntar del catálogo disponible, así que la sesión quedó lo más larga posible en tu cola.${understood ? ` ${understood}` : ""}`;

  const speech = reachedTarget
    ? `¡Listo ${firstName}! Armé una sesión de ${hoursLabel} con ${finalQueue.length} canciones${speechWho}. Ya está sonando en tu cola.`
    : `Armé ${finalQueue.length} canciones, cerca de ${coveredLabel} de música. Es lo más largo que pude armar con ese catálogo.`;

  return ({
    reply,
    speech,
    sessionTitle: `⏱️ ${hoursLabel}${themeLabel ? ` · ${themeLabel}` : ""}`.slice(0, 80),
    tracks: finalQueue,
    sessionArtists: resolvedArtists,
    suggestedPrompts: [
      resolvedArtists[0] ? `🔥 Lo mejor de ${resolvedArtists[0]}` : "📈 Los éxitos del momento",
      `💾 Guarda esta sesión como ${hoursLabel} de música`,
      resolvedArtists[0]
        ? `⏱️ ${formatHoursLabel(Math.min(MAX_HOURS, intent.hours * 2))} de ${resolvedArtists[0]}`
        : "🎲 Sorpréndeme",
    ],
  });
}

/**
 * Maneja una petición de artista(s): resuelve el nombre canónico, obtiene
 * canciones estrictas y construye la respuesta completa del DJ.
 */
async function handleArtistRequest(
  session: { token: string },
  artistNames: string[],
  firstName: string,
  quantity: number,
): Promise<Record<string, unknown>> {
  const resolvedArtists: string[] = [];
  for (const rawName of artistNames) {
    const search = await spotuiSearch(session.token, rawName, 5, 0).catch(() => null);
    const match = pickArtistMatch(search?.artists?.items ?? [], rawName);
    resolvedArtists.push(match?.name ?? canonicalArtist(rawName));
  }

  const perArtist = Math.max(20, Math.min(ARTIST_SESSION_HARD_CAP, quantity));
  const strict = await getStrictArtistTracks(session.token, resolvedArtists, perArtist);
  const isMulti = resolvedArtists.length > 1;
  const capped = Math.min(quantity, ARTIST_SESSION_HARD_CAP);
  const base = isMulti
    ? roundRobinArtists(resolvedArtists, strict, capped)
    : shuffleArray(strict.slice(0, capped));
  const finalQueue: Track[] = base.map((t) => ({
    ...t,
    isRecommended: false,
    themeTag: `🎤 ${isMulti ? resolvedArtists.join(" + ") : resolvedArtists[0]}`,
  }));

  return {
    reply: `¡Listo **${firstName}**! ${
      isMulti
        ? `Mezcla equilibrada de **${resolvedArtists.join(" y ")}**, alternando canciones de cada uno.`
        : `Sesión **exclusiva de ${resolvedArtists[0]}**: pura música suya, sin interrupciones.`
    }`,
    speech: isMulti
      ? `¡Qué combinación, ${firstName}! Mezcla de ${resolvedArtists.join(" y ")}, alternando canciones de cada uno.`
      : `¡Sale y vale, ${firstName}! Sesión exclusiva de ${resolvedArtists[0]}, pura música suya en tu cola.`,
    sessionTitle: isMulti ? `🎤 Mix: ${resolvedArtists.join(" + ")}` : `🎤 Solo ${resolvedArtists[0]}`,
    tracks: finalQueue,
    sessionArtists: resolvedArtists,
    suggestedPrompts: [`🔥 Lo mejor de ${resolvedArtists[0]}`, "⚡ Energía al máximo", "☕ Cámbialo a algo chill"],
  };
}

export async function POST(req: NextRequest) {
  const decision = await checkRateLimit(req, { name: "dj-generation", limit: 30, windowSeconds: 60 });
  if (!decision.allowed) return rateLimitResponse(decision);
  const rawBody = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  if (isDjRefinement(rawBody.refinement)) return refineDjResponse(req, rawBody, rawBody.refinement);
  return generateDjResponse(req, rawBody);
}

/** Ajuste de una selección: genera la petición original y la adapta. */
async function refineDjResponse(req: NextRequest, rawBody: Record<string, unknown>, refinement: DjRefinement): Promise<NextResponse> {
  const focusArtist = typeof rawBody.refinementArtist === "string" ? rawBody.refinementArtist.slice(0, 120) : undefined;
  const { refinement: _drop, refinementArtist: _dropArtist, ...baseBody } = rawBody;
  void _drop; void _dropArtist;
  const baseResponse = await generateDjResponse(req, baseBody);
  if (!baseResponse.ok) return baseResponse;
  const data = (await baseResponse.json()) as Record<string, unknown> & { tracks?: Track[]; sessionArtists?: string[]; sessionTitle?: string };
  const base = Array.isArray(data.tracks) ? data.tracks : [];
  if (base.length === 0) return NextResponse.json(data);
  try {
    const session = await resolveSpotuiSession(req.headers);
    const artists = (data.sessionArtists?.length ? data.sessionArtists : Array.from(new Set(base.map((track) => track.artists[0]?.name).filter((name): name is string => Boolean(name)))));
    const queries = refinementQueries(refinement, artists, focusArtist);
    const extra = (await Promise.all(queries.map((query) => searchTracks(session.token, query, 12)))).flat();
    const favorites = Array.isArray(rawBody.favoriteTracks) ? (rawBody.favoriteTracks as Track[]).slice(0, 200) : [];
    const tracks = applyRefinement(refinement, base, extra, favorites, base.length, focusArtist);
    const label = REFINEMENT_LABELS[refinement];
    return NextResponse.json({
      ...data,
      tracks: tracks.length >= Math.min(8, base.length) ? tracks : base,
      reply: `Listo, la misma selección pero ${label}.`,
      speech: `Ajusté la selección: ${label}.`,
    });
  } catch {
    return NextResponse.json(data);
  }
}

async function generateDjResponse(req: NextRequest, rawBody: Record<string, unknown>): Promise<NextResponse> {
  try {
    const body = rawBody as {
      prompt?: string;
      userName?: string;
      favoriteArtists?: string[];
      favoriteTracks?: Track[];
      mode?: "greeting" | "query";
      discoveryMode?: "unexpected" | "influence";
      /** Petición previa, para entender "ahora de X" como reemplazo */
      previousPrompt?: string;
      /** Artistas activos en la sesión anterior, para saber si se reemplaza o se agrega */
      previousArtists?: string[];
      /** Vocabulario aprendido: expresiones que el usuario ya usó y su intención */
      learnedTerms?: string[];
      /** Alias personales: "ponte los morat" -> "morat" */
      learnedAliases?: Record<string, string>;
      /** Canción sonando ahora (para "parecidas a esta" y contexto) */
      currentTrack?: { spotifyId?: string; title?: string; artist?: string };
    };

    const rawPrompt = (body.prompt ?? "").trim();
    const session = await resolveSpotuiSession(req.headers);

    // Vocabulario aprendido del usuario (expresiones y alias personales)
    const learned = Array.isArray(body.learnedTerms) ? body.learnedTerms.slice(0, 100) : [];
    const aliases = body.learnedAliases && typeof body.learnedAliases === "object" ? body.learnedAliases : {};
    const userDialect = { learnedTerms: learned, learnedAliases: aliases };

    // Gustos del usuario
    let userArtists = (body.favoriteArtists ?? []).filter(Boolean).slice(0, 6);
    let userTracks: Track[] = Array.isArray(body.favoriteTracks) ? body.favoriteTracks.slice(0, 20) : [];

    if (userArtists.length === 0 || userTracks.length === 0) {
      const [topA, topT, likedT] = await Promise.all([
        userArtists.length === 0 ? spotuiGetTopArtists(session).catch(() => ({ items: [] })) : Promise.resolve({ items: [] }),
        userTracks.length === 0 ? spotuiGetTopTracks(session).catch(() => ({ items: [] })) : Promise.resolve({ items: [] }),
        userTracks.length === 0 ? spotuiGetLikedTracks(session, 25, 0).catch(() => ({ items: [] })) : Promise.resolve({ items: [] }),
      ]);
      if (userArtists.length === 0) userArtists = topA.items.map((a) => a.name).filter(Boolean).slice(0, 6);
      if (userTracks.length === 0) {
        const combined: SpTrack[] = [...topT.items, ...likedT.items.map((i) => i.track)];
        userTracks = combined.map((t) => toTrack(t)).slice(0, 25);
      }
    }

    const firstName =
      body.userName && body.userName !== "Invitado" && body.userName !== "Spotify"
        ? body.userName.split(" ")[0]
        : "amigo";


    // Expande alias personales antes de parsear ("ponte los morat" -> "morat")
    let promptToParse = rawPrompt;
    if (Object.keys(aliases).length > 0) {
      for (const [alias, target] of Object.entries(aliases)) {
        if (alias.length >= 3 && promptToParse.toLowerCase().includes(alias)) {
          promptToParse = promptToParse.toLowerCase().replace(alias, target);
        }
      }
    }

    const parsedIntent: DjIntent =
      resolveDjSongRouteIntent(body.discoveryMode) ??
      (body.mode === "greeting"
        ? { kind: "greeting", quantity: DEFAULT_QUANTITY }
        : parseDjRequest(promptToParse));
    // «algo más movido» sin una sesión que ajustar: el ánimo equivalente.
    const intent: DjIntent = parsedIntent.kind === "refine" ? refineWithoutSession(parsedIntent) : parsedIntent;

    // «pon X horas de canciones de…»: la cantidad ya llega convertida a temas;
    // esto solo conserva la duración pedida para el rotulado de la respuesta.
    const requestedDurationMinutes = extractDurationMinutes(promptToParse);

    if (intent.kind === "playlist_create" && intent.source === "top_tracks") {
      const result = await spotuiGetMostPlayedTracks(session, intent.quantity);
      const tracks = result.items.map((track) => toTrack(track)).slice(0, intent.quantity);
      const playlistName = intent.name ?? (tracks.length >= intent.quantity ? `Mis ${tracks.length} más escuchadas` : "Mis canciones más escuchadas");
      if (tracks.length === 0) {
        return NextResponse.json({
          action: "create_playlist",
          playlistName,
          tracks: [],
          refreshDays: intent.refreshDays,
          noTracksOk: true,
          reply:
            result.source === "unavailable"
              ? "Para armar tu top personal necesito que conectes una cuenta de Spotify con historial de escucha."
              : "No pude leer canciones de tu historial o biblioteca de Spotify. Conecta de nuevo la cuenta y lo intento otra vez.",
          speech: "No pude acceder a tu top personal de Spotify todavía.",
        });
      }

      const sourceNote =
        result.source === "spotify-top"
          ? "ordenadas por tu ranking personal de Spotify"
          : result.source === "spotify-top+library"
            ? "empezando por tu ranking de Spotify y completadas con tu biblioteca personal"
            : "seleccionadas de tus canciones guardadas y playlists personales porque Spotify no entregó el ranking de escuchas";
      const reply = `Preparé **${tracks.length} canciones** ${sourceNote}.`;
      return NextResponse.json({
        action: "create_playlist",
        playlistName,
        playlistSource: "top_tracks",
        refreshDays: intent.refreshDays,
        tracks,
        sessionTitle: "🎧 Tus más escuchadas",
        reply,
        speech: `Preparé ${tracks.length} canciones de tu top personal de Spotify.`,
        suggestedPrompts: [
          "Créame una playlist con mis 100 canciones más escuchadas",
          "Actualiza esta playlist cada 10 días",
          "Guarda esta sesión como Favoritas",
        ],
      });
    }

    // CANCIÓN ESPECÍFICA: "ponme save your tears" -> esa canción de primeras
    // y luego canciones relacionadas del mismo artista o de Spotify Radio.
    if (intent.kind === "song") {
      // «colócame "faltas tú" de morat»: el artista desambigua la búsqueda.
      const songSearchQuery = intent.songArtist
        ? `${intent.songQuery} ${intent.songArtist}`
        : intent.songQuery;
      // «pon martin garrix»: si lo pedido es exactamente el nombre de un artista, es ese artista
      // (antes se armaba una radio alrededor de la primera canción que contenía el nombre).
      if (!intent.songArtist) {
        const asArtist = await spotuiSearch(session.token, intent.songQuery, 5, 0).catch(() => null);
        const exact = (asArtist?.artists?.items ?? []).find((artist) => artistKey(artist.name ?? "") === artistKey(intent.songQuery));
        if (exact?.name) {
          return NextResponse.json(await handleArtistRequest(session, [exact.name], firstName, intent.quantity));
        }
      }
      const results = await searchTracks(session.token, songSearchQuery, 10);
      // Calidad de coincidencia: el top-hit no siempre es la canción pedida.
      // Se exige título coincidente (+ artista cuando se pidió «X de Y»).
      const qn = normalizeArtistName(intent.songQuery);
      const an = intent.songArtist ? normalizeArtistName(intent.songArtist) : null;
      const titleHit = (title: string) => {
        const tn = normalizeArtistName(title);
        return tn === qn || tn.includes(qn) || qn.includes(tn);
      };
      const artistHit = (t: Track) =>
        !an ||
        t.artists.some((a) => {
          const name = normalizeArtistName(a.name);
          return name.includes(an) || an.includes(name);
        });
      let primary: Track | null =
        results.find((t) => titleHit(t.title) && artistHit(t)) ??
        (an ? results.find((t) => titleHit(t.title)) ?? null : null);
      if (!primary) {
        // ¿Banda con «de» o artista fuera del diccionario? («mago de oz»)
        const bandSearch = await spotuiSearch(session.token, songSearchQuery, 3, 0).catch(() => null);
        const bandName = bandSearch?.artists?.items?.[0]?.name;
        if (bandName && artistNameMatchesQuery(bandName, songSearchQuery)) {
          return NextResponse.json(await handleArtistRequest(session, [bandName], firstName, intent.quantity));
        }
        primary = results[0] ?? null;
      }
      if (primary) {
        return NextResponse.json(await buildSongSession(session, primary, firstName, intent.quantity));
      }
    }




    // =========================================================================
    // SESIÓN POR DURACIÓN («pon 30 horas de bad bunny, feid y karol g»)
    // =========================================================================
    if (intent.kind === "hours") {
      return NextResponse.json(await handleHoursRequest(session, intent, firstName));
    }

    // Si el parser no encontró nada, prueba inferir del vocabulario aprendido
    if (intent.kind === "unknown" && learned.length > 0) {
      const lowerPrompt = promptToParse.toLowerCase();
      for (const term of learned) {
        if (lowerPrompt.includes(term.toLowerCase())) {
          if (term === "play" || term === "strict") {
            const subject = promptToParse
              .replace(/^(ponme|pon|dame|quiero|toca|busca|echa)\s+/i, "")
              .replace(/^(m[uú]sica|canciones|temas|pistas)\s+(de|del)\s+/i, "")
              .trim();
            if (subject) {
              const single = [canonicalArtist(subject)];
              const result = await handleArtistRequest(
                session,
                single,
                firstName,
                DEFAULT_QUANTITY,
              );
              return NextResponse.json(result);
            }
          }
          break;
        }
      }
    }

    // =========================================================================
    // SALUDO / RECOMENDACIÓN DEL DÍA
    // =========================================================================
    if (intent.kind === "greeting") {
      const hour = new Date().getHours();
      const suggested =
        hour >= 20 || hour < 5
          ? MOODS.find((m) => m.key === "night")!
          : hour < 12
            ? MOODS.find((m) => m.key === "sad")!
            : MOODS.find((m) => m.key === "sunset")!;

      const queries = suggested.queries.slice(0, 2);
      if (userArtists.length > 0) queries.push(`${userArtists[0]} acoustic`);

      const batches = await Promise.all(queries.map((q) => searchTracks(session.token, q, 12)));
      const sessionLabel = `${suggested.emoji} ${suggested.label}`;

      const seen = new Set<string>();
      const finalQueue: Track[] = [];
      for (const ut of shuffleArray(userTracks).slice(0, 4)) {
        const sig = normSig(ut);
        if (!seen.has(sig)) {
          seen.add(sig);
          finalQueue.push({ ...ut, isRecommended: false, themeTag: sessionLabel });
        }
      }
      for (const list of batches) {
        for (const tr of list) {
          const sig = normSig(tr);
          if (seen.has(sig) || finalQueue.length >= 20) continue;
          seen.add(sig);
          finalQueue.push({
            ...tr,
            isRecommended: true,
            recommendBadge: "DJ Livi",
            themeTag: sessionLabel,
          });
        }
      }

      const speech = `Hola ${firstName}, qué bueno tenerte por aquí. Para hoy quiero que escuches un grupo de temas para un ${suggested.label.toLowerCase()}. La música ya está en tu cola.`;
      const reply = `¡Hola **${firstName}**, qué bueno tenerte por aquí! Para hoy quiero que escuches un grupo de temas para un **${suggested.label.toLowerCase()}** (${suggested.description}). Sesión en vivo directo en tu cola sin crear playlists aparte.`;

      return NextResponse.json({
        reply,
        speech,
        sessionTitle: sessionLabel,
        tracks: finalQueue,
        sessionArtists: [],
        suggestedPrompts: [
          "🌧️ Canciones para un día triste",
          "🎤 Dame música de the weekend",
          "🎤 Ahora de rihanna",
          "🔀 Mezcla the weeknd con rihanna",
          "🎸 Dame música de rock",
        ],
      });
    }

    // Un "hybrid" sin artistas pero con géneros es realmente una petición de género + mood
    if (intent.kind === "hybrid" && intent.artists.length === 0 && intent.genres.length > 0) {
      const genreQueries = intent.genres.flatMap((g) => GENRE_MAP[g]?.queries ?? []);
      const moodDef = intent.moods.length > 0 ? MOODS.find((m) => m.key === intent.moods[0]) : null;
      const queries = [...genreQueries.slice(0, 2), ...(moodDef?.queries.slice(0, 1) ?? [])];
      const batches = await Promise.all(queries.map((q) => searchTracks(session.token, q, 14)));
      const genreLabel = intent.genres.map((g) => GENRE_MAP[g]?.label ?? g).join(" + ");
      const sessionLabel = `🎸 ${genreLabel}`;

      const seen = new Set<string>();
      const finalQueue: Track[] = [];
      for (const list of batches) {
        for (const t of shuffleArray(list)) {
          const sig = normSig(t);
          if (seen.has(sig) || finalQueue.length >= 24) continue;
          seen.add(sig);
          finalQueue.push({ ...t, isRecommended: false, themeTag: sessionLabel });
        }
      }
      const finalTracks = finalQueue.map((t, i) =>
        (i + 1) % 3 === 0
          ? { ...t, isRecommended: true, recommendBadge: "DJ Livi" }
          : t,
      );
      const speech = `Listo ${firstName}, aquí tienes lo mejor del ${genreLabel}. Que lo disfrutes.`;
      const reply = `¡Dale **${firstName}**! Selección de **${genreLabel}**, directa en tu cola.`;
      return NextResponse.json({
        reply,
        speech,
        sessionTitle: sessionLabel,
        tracks: finalTracks,
        sessionArtists: [],
        suggestedPrompts: ["🎤 Dame música de the weekend", "🌧️ Música para un día triste", "⚡ Energía al máximo"],
      });
    }

    // =========================================================================
    // CATÁLOGO COMPLETO DE UN ARTISTA («all for morat»)
    // =========================================================================
    if (intent.kind === "artist_all") {
      const catalog = await collectAllArtistCatalog(session.token, intent.artist);
      if (catalog.tracks.length === 0) {
        return NextResponse.json({
          reply: `No pude encontrar canciones de **${catalog.artistName}** en el catálogo disponible. Prueba con el nombre oficial del artista.`,
          speech: `No encontré canciones de ${catalog.artistName}.`,
          sessionTitle: `🎤 Todo de ${catalog.artistName}`,
          tracks: [],
          sessionArtists: [catalog.artistName],
          noTracksOk: true,
        });
      }
      const completeness = catalog.incomplete
        ? " Spotify limitó algunas páginas del catálogo, así que la cola puede no incluir absolutamente todas las canciones."
        : "";
      return NextResponse.json({
        action: "enqueue",
        reply: `¡Listo **${firstName}**! Encontré **${catalog.tracks.length} canciones** de **${catalog.artistName}** y las puse a continuación en tu cola.${completeness}`,
        speech: `Agregué ${catalog.tracks.length} canciones de ${catalog.artistName} a tu cola.${catalog.incomplete ? " Puede que falten algunas por los límites del catálogo." : ""}`,
        sessionTitle: `🎤 Catálogo completo · ${catalog.artistName}`,
        tracks: catalog.tracks,
        sessionArtists: [catalog.artistName],
        suggestedPrompts: [
          `🔥 Lo mejor de ${catalog.artistName}`,
          `🆕 Lo nuevo de ${catalog.artistName}`,
          "🎲 Sorpréndeme",
        ],
      });
    }

    // =========================================================================
    // ARTISTAS EXCLUSIVOS (uno o varios, con o sin reemplazo "ahora de X")
    // =========================================================================
    if (intent.kind === "artist" || intent.kind === "artists_mix" || intent.kind === "hybrid") {
      // Si el usuario dijo "agrégale rihanna" o "súmale bad bunny", unimos con los artistas previos.
      // Si dijo "ahora de rihanna" (replace) o es una petición nueva, usamos únicamente los nuevos.
      const prevArtists = Array.isArray(body.previousArtists) ? body.previousArtists : [];
      const combinedArtists =
        intent.operators.append && prevArtists.length > 0
          ? Array.from(new Set([...prevArtists, ...intent.artists])).slice(0, 5)
          : intent.artists;

      const moods = intent.kind === "hybrid" ? intent.moods : [];
      const genres = intent.kind === "hybrid" ? intent.genres : [];

      // Filtrar por artistas canónicos en Spotify
      const resolvedArtists = await resolveArtistNames(session.token, combinedArtists);

      // «pon creep», «toca despacito»: un solo nombre que NO es artista en
      // Spotify pero SÍ título exacto de canción → suena la canción.
      // (Los alias como «ferxxo» se validan por su canónico y no entran aquí.)
      if (intent.kind === "artist" && combinedArtists.length === 1 && !intent.operators.append) {
        const rawQ = combinedArtists[0];
        const top = resolvedArtists[0] ?? "";
        if (
          !artistNameMatchesQuery(top, rawQ) &&
          !artistNameMatchesQuery(top, canonicalArtist(rawQ)) &&
          !artistNameMatchesQuery(rawQ, top)
        ) {
          const candidates = await searchTracks(session.token, rawQ, 5);
          const exactQn = normalizeArtistName(rawQ);
          const exact = candidates.find((t) => normalizeArtistName(t.title) === exactQn);
          if (exact) {
            return NextResponse.json(await buildSongSession(session, exact, firstName, intent.quantity));
          }
        }
      }
      const artistTarget = Math.min(ARTIST_SESSION_HARD_CAP, clampTarget(intent.quantity));
      const perArtist = Math.max(
        20,
        Math.min(ARTIST_SESSION_HARD_CAP, Math.ceil(artistTarget / Math.max(1, resolvedArtists.length)) + 10),
      );
      const strict = await getStrictArtistTracks(session.token, resolvedArtists, perArtist);

      let finalQueue: Track[] = [];

      if (intent.kind === "hybrid" && (moods.length > 0 || genres.length > 0)) {
        // Híbrido: artistas + mood/género, mezclados
        const moodDef = moods.length > 0 ? MOODS.find((m) => m.key === moods[0]) : null;
        const genreQueries = genres.flatMap((g) => GENRE_MAP[g]?.queries ?? []);
        const contextualQueries = [
          ...(moodDef?.queries.slice(0, 1) ?? []),
          ...genreQueries.slice(0, 1),
        ];

        const contextual = (
          await Promise.all(contextualQueries.map((q) => searchTracks(session.token, q, 10)))
        ).flat();

        const seen = new Set<string>();
        for (const t of strict.slice(0, Math.max(4, Math.ceil(artistTarget * 0.6)))) {
          seen.add(normSig(t));
          finalQueue.push({
            ...t,
            isRecommended: false,
            themeTag: `🎤 ${resolvedArtists.join(" + ")}`,
          });
        }
        for (const t of contextual) {
          if (finalQueue.length >= artistTarget) break;
          const sig = normSig(t);
          if (seen.has(sig)) continue;
          seen.add(sig);
          finalQueue.push({
            ...t,
            isRecommended: true,
            recommendBadge: "DJ Livi",
            themeTag: `🎤 ${resolvedArtists.join(" + ")}`,
          });
        }
        finalQueue = shuffleArray(finalQueue);
      } else if (resolvedArtists.length > 1) {
        // Mezcla de varios artistas en round-robin (ninguno domina)
        finalQueue = roundRobinArtists(resolvedArtists, strict, artistTarget).map((t) => ({
          ...t,
          isRecommended: false,
          themeTag: `🎤 ${resolvedArtists.join(" + ")}`,
        }));
      } else {
        // Un solo artista: exclusivo
        finalQueue = shuffleArray(strict.slice(0, artistTarget)).map((t) => ({
          ...t,
          isRecommended: false,
          themeTag: `🎤 ${resolvedArtists[0]}`,
        }));
      }

      if (finalQueue.length >= 1) {
        const isReplace = intent.operators.replace;
        const isHybrid = intent.kind === "hybrid" && (moods.length > 0 || genres.length > 0);
        const isMulti = resolvedArtists.length > 1;
        const artistListText = resolvedArtists.join(" y ");
        const hybridMoodLabel =
          moods.length > 0 ? MOODS.find((m) => m.key === moods[0])?.label : null;
        const hybridGenreLabel =
          genres.length > 0 ? GENRE_MAP[genres[0]]?.label ?? genres[0] : null;
        const hybridContext = hybridMoodLabel || hybridGenreLabel;

        const speech = isHybrid
          ? `Qué buena combinación, ${firstName}. Mezclé a ${artistListText} con un ambiente de ${hybridContext?.toLowerCase()}. Ya está sonando en tu cola.`
          : isMulti
            ? `¡Qué combinación, ${firstName}! Aquí tienes una mezcla equilibrada de ${artistListText}, alternando canciones de cada uno.`
            : isReplace
              ? `¡Cambio hecho, ${firstName}! Dejamos lo anterior y pasamos exclusivamente a ${resolvedArtists[0]}. Pura música suya en tu cola.`
              : `¡Sale y vale, ${firstName}! Sesión exclusiva de ${resolvedArtists[0]}, pura música suya en tu cola sin interrupciones.`;

        const reply = isHybrid
          ? `¡Qué combinación, **${firstName}**! Armé una sesión mezclando a **${artistListText}** con la vibra de **${hybridContext}** y descubrimientos con brillo.`
          : isMulti
            ? `¡Perfecto **${firstName}**! Armé una **mezcla equilibrada de ${resolvedArtists.join(
                " y ",
              )}**: alterno canciones de cada uno para que ninguno domine la fila. Sonando en tu cola.`
            : isReplace
              ? `¡Claro **${firstName}**! **Cambio hecho**: dejamos lo anterior y ahora suena exclusivamente **${resolvedArtists[0]}**, pura música suya en tu cola.`
              : `¡Listo **${firstName}**! Sesión **exclusiva de ${resolvedArtists[0]}**: solo canciones suyas y colaboraciones oficiales, sin mezclar otros artistas.`;

        // «pon X horas de…»: rotula cuánta música quedó realmente en la cola.
        const durationSuffix = requestedDurationMinutes != null
          ? {
              speech: ` para unas ${humanDuration(finalQueue.length * 4)}`,
              reply: ` Eso son **aprox. ${humanDuration(finalQueue.length * 4)}** de música${
                finalQueue.length * 4 + 30 < requestedDurationMinutes
                  ? ` (es todo lo que puedo juntar de una vez${isMulti ? " de estos artistas" : ""}; pídeme «otra hora de lo mismo» y le sumo)`
                  : ""
              }.`,
            }
          : null;

        const computedTitle = isHybrid
          ? `🎤 ${resolvedArtists.join(" + ")} · ${hybridContext}`
          : isMulti
            ? `🎤 Mix: ${resolvedArtists.join(" + ")}`
            : `🎤 Solo ${resolvedArtists[0]}`;

        return NextResponse.json({
          reply: reply + (durationSuffix?.reply ?? ""),
          speech: speech + (durationSuffix?.speech ?? ""),
          sessionTitle: computedTitle,
          tracks: finalQueue,
          sessionArtists: resolvedArtists,
          suggestedPrompts: [
            `🔥 Lo mejor de ${resolvedArtists[0]}`,
            isMulti ? "🌧️ Cámbialo a un día triste" : `🔀 Mezcla ${resolvedArtists[0]} con rihanna`,
            ...(requestedDurationMinutes != null ? [`⏱️ Otra hora de ${resolvedArtists[0]}`] : ["⚡ Pon energía al máximo"]),
            "☕ Cámbialo a algo chill",
          ],
        });
      }
    }

    // =========================================================================
    // SENTIMIENTOS / AMBIENTES (uno o varios)
    // =========================================================================
    if (intent.kind === "mood" || intent.kind === "moods_mix") {
      const moodKeys = intent.kind === "mood" ? [intent.mood] : intent.moods;
      const moodDefs = moodKeys
        .map((k) => MOODS.find((m) => m.key === k))
        .filter((m): m is NonNullable<typeof m> => Boolean(m));

      if (moodDefs.length > 0) {
        // Si son varios, mezclar sus vibes; si es uno, sesiones puras de ese mood
        const queries = moodDefs.flatMap((m) => shuffleArray(m.queries).slice(0, moodDefs.length === 1 ? 2 : 1));
        if (userArtists.length > 0 && moodDefs.length === 1) {
          queries.push(`${userArtists[0]}`);
        }

        const batches = await Promise.all(queries.map((q) => searchTracks(session.token, q, 14)));
        let sessionLabel =
          moodDefs.length > 1
            ? `${moodDefs.map((m) => `${m.emoji} ${m.label}`).join(" + ")}`
            : `${moodDefs[0].emoji} ${moodDefs[0].label}`;

        const familiarPool: Track[] = [];
        const discoveryPool: Track[] = [];
        const seen = new Set<string>();
        const knownSigs = new Set(userTracks.map(normSig));

        for (const ut of shuffleArray(userTracks).slice(0, 6)) {
          const sig = normSig(ut);
          if (!seen.has(sig)) {
            seen.add(sig);
            familiarPool.push({ ...ut, isRecommended: false, themeTag: sessionLabel });
          }
        }

        for (const list of batches) {
          for (const t of list) {
            const sig = normSig(t);
            if (seen.has(sig)) continue;
            seen.add(sig);
            const isKnown = knownSigs.has(sig);
            const tagged = { ...t, themeTag: sessionLabel };
            if (isKnown) familiarPool.push({ ...tagged, isRecommended: false });
            else discoveryPool.push({ ...tagged, isRecommended: true, recommendBadge: "DJ Livi" });
          }
        }

        // Intercalar 2 familiares + 1 descubrimiento brillante hasta la cantidad pedida
        const target = clampTarget(intent.quantity);
        const f = shuffleArray(familiarPool);
        const d = shuffleArray(discoveryPool);
        const finalQueue: Track[] = [];
        let fi = 0;
        let di = 0;
        while (finalQueue.length < target && (fi < f.length || di < d.length)) {
          if (fi < f.length) finalQueue.push(f[fi++]);
          if (fi < f.length) finalQueue.push(f[fi++]);
          if (di < d.length) {
            finalQueue.push({
              ...d[di++],
              isRecommended: true,
              recommendBadge: "DJ Livi",
            });
          } else if (fi < f.length) {
            finalQueue.push({
              ...f[fi++],
              isRecommended: true,
              recommendBadge: "DJ Livi",
            });
          }
        }

        const moodText = moodDefs.map((m) => m.label.toLowerCase()).join(" mezclado con ");
        const finalLabel = `${sessionLabel} · ${finalQueue.length} canciones`;
        const speech = `Listo ${firstName}, te preparé ${finalQueue.length} canciones para ${moodText}, ya está sonando en tu cola.`;
        const reply = `¡Listo **${firstName}**! Te puse **${finalQueue.length} canciones para ${moodText}** (${moodDefs
          .map((m) => m.description)
          .join("; ")}). Razoné la selección cruzando esa vibra con los artistas de mayor afinidad en tu historial de Spotify, y las recomendaciones con brillo son descubrimientos que elegí especialmente para ti.`;

        return NextResponse.json({
          reply,
          speech,
          sessionTitle: finalLabel,
          tracks: finalQueue,
          sessionArtists: [],
          suggestedPrompts: [
            "🎤 Dame música de the weekend",
            "🔀 Mezcla the weeknd con rihanna",
            "🎸 Dame música de rock",
            "⚡ Energía al máximo",
          ],
        });
      }
    }

    // =========================================================================
    // GÉNEROS MUSICALES
    // =========================================================================
    // =========================================================================
    // BANDA SONORA («música de la película Encanto», «soundtrack de Interstellar»)
    // =========================================================================
    if (intent.kind === "soundtrack") {
      const target = Math.min(40, clampTarget(intent.quantity));
      const pool = await collectTracks(session.token, [`${intent.title} soundtrack`, `${intent.title} banda sonora`, `${intent.title} original motion picture soundtrack`], target + 6);
      const label = `🎬 ${intent.title.replace(/^./, (c) => c.toUpperCase())}`;
      if (pool.length > 0) {
        return NextResponse.json({
          reply: `¡Luces, cámara y música, **${firstName}**! Te puse **${Math.min(target, pool.length)} canciones** de la banda sonora de **${intent.title}**.`,
          speech: `Te puse la banda sonora de ${intent.title}.`,
          sessionTitle: label,
          tracks: withTag(pool.slice(0, target), label),
          sessionArtists: [],
          suggestedPrompts: ["📻 Pon algo parecido a esta", "🎲 Sorpréndeme", "✨ Descúbreme algo nuevo"],
        });
      }
      return NextResponse.json({
        reply: `No encontré la banda sonora de **${intent.title}**. Prueba con el título en inglés o con el nombre de una canción.`,
        speech: "No encontré esa banda sonora.",
        sessionTitle: label,
        tracks: [],
        sessionArtists: [],
        noTracksOk: true,
      });
    }

    if (intent.kind === "genre") {
      // «rock en español», «rap en inglés»: el género buscado en ese idioma.
      const langLabel = intent.lang ? LANGUAGES[intent.lang]?.label : null;
      const genreQueries = langLabel
        ? intent.genres.flatMap((g) => {
            const label = GENRE_MAP[g]?.label ?? g;
            return [`${label} ${langLabel}`, `${label} ${langLabel.replace(/^en\s+/, "")}`];
          })
        : intent.genres.flatMap((g) => GENRE_MAP[g]?.queries ?? []);
      if (genreQueries.length > 0) {
        // Cantidad pedida por el usuario (ej: "dame 100 canciones de rock")
        const target = clampTarget(intent.quantity);
        const pool = await collectTracks(session.token, genreQueries, target + 10);

        const genreLabel = intent.genres.map((g) => GENRE_MAP[g]?.label ?? g).join(" + ") + (langLabel ? ` ${langLabel}` : "");
        const sessionLabel = `🎸 ${genreLabel} · ${Math.min(target, pool.length)} canciones`;

        const finalQueue = shuffleArray(pool)
          .slice(0, target)
          .map((t, i) => {
            const rec = (i + 1) % 3 === 0;
            return {
              key: t.key,
              spotifyId: t.spotifyId,
              uri: t.uri,
              title: t.title,
              artists: t.artists,
              album: t.album,
              image: t.image,
              durationMs: t.durationMs,
              explicit: t.explicit,
              videoId: t.videoId,
              isRecommended: rec,
              recommendBadge: rec ? "DJ Livi" : undefined,
              themeTag: sessionLabel,
            };
          });

        const speech = `Listo ${firstName}, aquí tienes ${finalQueue.length} canciones de ${genreLabel}. Que lo disfrutes.`;
        const reply = `¡Dale **${firstName}**! Te puse **${finalQueue.length} canciones de ${genreLabel}** directa en tu cola, sin crear playlists aparte.`;

        return NextResponse.json({
          reply,
          speech,
          sessionTitle: sessionLabel,
          tracks: finalQueue,
          sessionArtists: [],
          suggestedPrompts: [
            `🎤 Dame música de the weekend`,
            `🎸 Dame 50 canciones de ${intent.genres[0]}`,
            "🌧️ Música para un día triste",
            "⚡ Energía al máximo",
          ],
        });
      }
    }

    // =========================================================================
    // ACCIONES LOCALES: el cliente las ejecuta al instante (eco de confirmación)
    // =========================================================================
    if (
      intent.kind === "control" ||
      intent.kind === "like_current" ||
      intent.kind === "info" ||
      intent.kind === "exclude" ||
      intent.kind === "history" ||
      intent.kind === "playlist_save" ||
      intent.kind === "playlist_schedule" ||
      intent.kind === "help"
    ) {
      return NextResponse.json({
        reply: intent.kind === "help" ? DJ_HELP_REPLY : "Hecho.",
        speech: intent.kind === "help" ? "Te mostré todo lo que sé hacer." : "Hecho.",
        sessionTitle: "🎧 DJ Livi",
        tracks: [],
        sessionArtists: [],
        noTracksOk: true,
        localIntent: intent,
        suggestedPrompts: [
          "🎤 Dame música de the weekend",
          "🌧️ Música para un día triste",
          "🎸 Dame música de rock",
        ],
      });
    }

    // =========================================================================
    // LO MEJOR / TOP DE ARTISTAS («top 5 de queen», «los éxitos de shakira»)
    // =========================================================================
    if (intent.kind === "artist_top") {
      const resolved = await resolveArtistNames(session.token, intent.artists);
      const target = Math.min(50, clampTarget(intent.quantity));
      const topsPerArtist: Track[][] = [];
      for (const name of resolved) {
        const search = await spotuiSearch(session.token, name, 5, 0).catch(() => null);
        const artistId = pickArtistMatch(search?.artists?.items ?? [], name)?.id;
        if (!artistId) continue;
        const ov = await spotuiGetArtistOverview(session.token, artistId).catch(() => null);
        if (ov?.topTracks?.length) topsPerArtist.push(ov.topTracks.map((st) => toTrack(st)));
      }
      const queue: Track[] = [];
      const seen = new Set<string>();
      const push = (t: Track) => {
        if (queue.length >= target) return;
        const sig = normSig(t);
        if (seen.has(sig)) return;
        seen.add(sig);
        queue.push(t);
      };
      // Intercalar los tops (ordenados por popularidad) de cada artista
      for (let i = 0; queue.length < target; i++) {
        let added = false;
        for (const tops of topsPerArtist) {
          if (tops[i]) {
            const before = queue.length;
            push(tops[i]);
            if (queue.length > before) added = true;
          }
        }
        if (!added) break;
      }
      // Rellenar con más canciones estrictas si pidieron más que el top disponible
      if (queue.length < target && resolved.length > 0) {
        const strict = await getStrictArtistTracks(session.token, resolved, target);
        for (const t of strict) push(t);
      }
      if (queue.length > 0) {
        const label = `🔥 Lo mejor de ${resolved.join(" + ")}`;
        const speech = `Listo ${firstName}, aquí va lo más pegado de ${resolved.join(" y ")}.`;
        const reply = `¡De una **${firstName}**! Te puse **lo más pegado de ${resolved.join(" y ")}** (${queue.length} canciones), ordenado de lo más sonado hacia abajo, directo en tu cola.`;
        return NextResponse.json({
          reply,
          speech,
          sessionTitle: `${label} · ${queue.length}`,
          tracks: withTag(queue, label),
          sessionArtists: resolved,
          suggestedPrompts: [
            `🆕 Lo nuevo de ${resolved[0]}`,
            `🎤 Más de ${resolved[0]}`,
            "📈 Los éxitos del momento",
          ],
        });
      }
    }

    // =========================================================================
    // ESTRENOS («lo nuevo de feid», «estrenos de esta semana»)
    // =========================================================================
    if (intent.kind === "new_releases") {
      const target = Math.min(60, clampTarget(intent.quantity));
      const queue: Track[] = [];
      const seen = new Set<string>();
      const push = (t: Track) => {
        if (queue.length >= target) return;
        const sig = normSig(t);
        if (seen.has(sig)) return;
        seen.add(sig);
        queue.push(t);
      };
      let label = "🆕 Estrenos";
      let reply = "";
      let speech = "";
      if (intent.artists.length > 0) {
        const resolved = await resolveArtistNames(session.token, intent.artists);
        const now = Date.now();
        const recentCutoff = now - ARTIST_RELEASE_LOOKBACK_DAYS * 24 * 60 * 60 * 1_000;
        let freshFound = false;
        for (const name of resolved) {
          const search = await spotuiSearch(session.token, name, 5, 0).catch(() => null);
          const artistId = pickArtistMatch(search?.artists?.items ?? [], name)?.id;
          if (!artistId) continue;
          const ov = await spotuiGetArtistOverview(session.token, artistId).catch(() => null);
          if (!ov) continue;
          // Spotify/Spotui puede entregar "2026", "2026-10" o una fecha ISO
          // completa. Convertir con Number() descartaba las fechas ISO y hacía
          // que las playlists de «lo nuevo» ignoraran lanzamientos recientes.
          const sorted = [...(ov.albums ?? [])]
            .filter((album) => {
              const releaseTimestamp = getReleaseTimestamp(album.release_date);
              const albumType = album.album_type?.toLowerCase();
              return (
                releaseTimestamp !== null &&
                releaseTimestamp <= now &&
                (!albumType || ["album", "single", "ep"].includes(albumType))
              );
            })
            .sort(
              (a, b) =>
                (getReleaseTimestamp(b.release_date) ?? 0) -
                (getReleaseTimestamp(a.release_date) ?? 0),
            );
          const fresh = sorted.filter((album) => {
            const releaseTimestamp = getReleaseTimestamp(album.release_date);
            return releaseTimestamp !== null && releaseTimestamp >= recentCutoff;
          });
          if (fresh.length > 0) freshFound = true;
          const picks = (fresh.length > 0 ? fresh : sorted).slice(0, 3);
          for (const album of picks) {
            if (queue.length >= target) break;
            if (!album.id) continue;
            const full = await spotuiGetAlbum(session.token, album.id).catch(() => null);
            for (const st of full?.tracks?.items ?? []) {
              if (queue.length >= target) break;
              push(toTrack(st));
            }
          }
        }
        label = `🆕 Lo nuevo de ${resolved.join(" + ")}`;
        speech = freshFound
          ? `Listo ${firstName}, esto es lo más nuevo de ${resolved.join(" y ")}.`
          : `Esto es lo más reciente que encontré de ${resolved.join(" y ")}.`;
        reply = freshFound
          ? `¡De una **${firstName}**! Te puse **lo más nuevo de ${resolved.join(" y ")}** (${queue.length} canciones), directo en tu cola.`
          : `**${firstName}**, no vi lanzamientos de los últimos ${ARTIST_RELEASE_LOOKBACK_DAYS} días de **${resolved.join(" y ")}**, así que te puse **lo más reciente que encontré** (${queue.length} canciones).`;
        if (queue.length > 0) {
          return NextResponse.json({
            reply,
            speech,
            sessionTitle: `${label} · ${queue.length}`,
            tracks: withTag(queue, label),
            sessionArtists: resolved,
            suggestedPrompts: [
              `🔥 Lo mejor de ${resolved[0]}`,
              `🎤 Más de ${resolved[0]}`,
              "🆕 Estrenos de esta semana",
            ],
          });
        }
      } else {
        const pool = await collectTracks(
          session.token,
          ["new music friday", "nuevos estrenos", "latest releases", "fresh finds", "novedades"],
          target + 6,
        );
        for (const t of pool) push(t);
        if (queue.length > 0) {
          speech = `Listo ${firstName}, aquí van los estrenos de la semana.`;
          reply = `¡De una **${firstName}**! Te puse **los estrenos de la semana** (${queue.length} canciones), directo en tu cola.`;
          return NextResponse.json({
            reply,
            speech,
            sessionTitle: `${label} · ${queue.length}`,
            tracks: withTag(queue, label, 3),
            sessionArtists: [],
            suggestedPrompts: [
              "📈 Los éxitos del momento",
              "✨ Descúbreme algo nuevo",
              "🎤 Dame música de the weekend",
            ],
          });
        }
      }
    }

    // =========================================================================
    // TOP PERSONAL («dame mi top 10», «mi top 5 artistas»)
    // =========================================================================
    if (intent.kind === "top") {
      if (intent.scope === "artists") {
        const tops = await spotuiGetTopArtists(session).catch(() => ({ items: [] as SpArtist[] }));
        const names = tops.items
          .map((a) => a.name)
          .filter(Boolean)
          .slice(0, Math.max(1, Math.min(10, intent.quantity)));
        if (names.length > 0) {
          const strict = await getStrictArtistTracks(session.token, names, 10);
          const queue = roundRobinArtists(names, strict, names.length * 8);
          if (queue.length > 0) {
            const label = `🏆 Tu top ${names.length} artistas`;
            const speech = `Listo ${firstName}, sesión con tus ${names.length} artistas más escuchados.`;
            const reply = `¡De una **${firstName}**! Sesión con **tus ${names.length} artistas más escuchados** (${names.join(", ")}), alternados en tu cola.`;
            return NextResponse.json({
              reply,
              speech,
              sessionTitle: label,
              tracks: withTag(queue, label),
              sessionArtists: names,
              suggestedPrompts: [
                "❤️ Ponme mis me gusta",
                "✨ Descúbreme algo nuevo",
                `🔥 Lo mejor de ${names[0]}`,
              ],
            });
          }
        }
      } else {
        const tops = await spotuiGetTopTracks(session).catch(() => ({ items: [] as SpTrack[] }));
        const queue = tops.items
          .map((st) => toTrack(st))
          .slice(0, clampTarget(intent.quantity));
        if (queue.length > 0) {
          const label = `🏆 Tu top ${queue.length}`;
          const speech = `Listo ${firstName}, aquí va tu top personal.`;
          const reply = `¡De una **${firstName}**! Te puse **tu top ${queue.length} personal** (lo que más escuchas), directo en tu cola.`;
          return NextResponse.json({
            reply,
            speech,
            sessionTitle: label,
            tracks: withTag(queue, label),
            sessionArtists: [],
            suggestedPrompts: [
              "❤️ Ponme mis me gusta",
              "📻 Pon algo parecido a esta",
              "✨ Descúbreme algo nuevo",
            ],
          });
        }
      }
      // Sin historial (invitado): ofrecer lo más sonado como punto de partida.
      const pool = await collectTracks(
        session.token,
        ["top global", "viral hits", "éxitos del momento"],
        24,
      );
      if (pool.length > 0) {
        return NextResponse.json({
          reply: `Aún no conozco tus gustos, **${firstName}**, así que te puse **lo más sonado del momento** mientras tanto. Conecta tu Spotify y escucha un rato para armarte tu top personal.`,
          speech: `Aún no conozco tus gustos, así que te puse lo más sonado del momento.`,
          sessionTitle: "📈 Éxitos del momento",
          tracks: withTag(pool, "📈 Éxitos del momento", 4),
          sessionArtists: [],
          suggestedPrompts: [
            "🎤 Dame música de the weekend",
            "🎸 Dame música de rock",
            "✨ Descúbreme algo nuevo",
          ],
        });
      }
    }

    // =========================================================================
    // ME GUSTA («ponme mis me gusta», «mis favoritas»)
    // =========================================================================
    if (intent.kind === "liked") {
      const target = Math.min(150, clampTarget(intent.quantity));
      const queue: Track[] = [];
      let offset = 0;
      for (let page = 0; page < 4 && queue.length < target; page++) {
        const res = await spotuiGetLikedTracks(
          session,
          Math.min(50, target - queue.length),
          offset,
        ).catch(() => null);
        if (!res || res.items.length === 0) break;
        for (const it of res.items) queue.push(toTrack(it.track));
        offset += res.items.length;
        if (offset >= res.total) break;
      }
      if (queue.length > 0) {
        const label = "❤️ Tus me gusta";
        const speech = `Listo ${firstName}, aquí van tus me gusta, revueltos para que no te aburras.`;
        const reply = `¡De una **${firstName}**! Te puse **${queue.length} de tus me gusta** (revueltos para que no te aburras), directo en tu cola.`;
        return NextResponse.json({
          reply,
          speech,
          sessionTitle: `${label} · ${queue.length}`,
          tracks: withTag(shuffleArray(queue).slice(0, target), label),
          sessionArtists: [],
          suggestedPrompts: [
            "🏆 Dame mi top 10",
            "📻 Pon algo parecido a esta",
            "➕ Guarda esta sesión como Favoritas",
          ],
        });
      }
      return NextResponse.json({
        reply: `**${firstName}**, no encontré canciones en tus me gusta (o estás como invitado). Dale like a lo que te guste con «dale like» y luego pídeme tus favoritas.`,
        speech: "No encontré canciones en tus me gusta. Dale like a lo que te guste primero.",
        sessionTitle: "❤️ Tus me gusta",
        tracks: [],
        sessionArtists: [],
        noTracksOk: true,
        suggestedPrompts: [
          "📈 Los éxitos del momento",
          "✨ Descúbreme algo nuevo",
          "🎤 Dame música de the weekend",
        ],
      });
    }

    // =========================================================================
    // PARECIDAS / RADIO («parecidas a esta», «canciones como creep»)
    // =========================================================================
    if (intent.kind === "similar") {
      const target = Math.min(60, clampTarget(intent.quantity));
      const queue: Track[] = [];
      const seen = new Set<string>();
      let seedId: string | null = null;
      let seedLabel = "";
      if (intent.songQuery) {
        const found = await searchTracks(session.token, intent.songQuery, 6);
        const primary = found[0];
        if (primary?.spotifyId) {
          seedId = primary.spotifyId;
          seedLabel = `«${primary.title}» de ${primary.artists[0]?.name ?? "?"}`;
          queue.push(primary);
          seen.add(normSig(primary));
        }
      } else {
        const cur = body.currentTrack;
        if (cur?.spotifyId) {
          seedId = cur.spotifyId;
          seedLabel = cur.title ? `«${cur.title}»` : "esta canción";
        } else if (cur?.title) {
          const found = await searchTracks(session.token, `${cur.title} ${cur.artist ?? ""}`, 4);
          if (found[0]?.spotifyId) {
            seedId = found[0].spotifyId;
            seedLabel = `«${found[0].title}»`;
          }
        } else if (userTracks[0]?.spotifyId) {
          seedId = userTracks[0].spotifyId;
          seedLabel = "tus gustos";
        }
      }
      if (seedId) {
        const radio = await spotuiGetTrackRadio(session.token, seedId).catch(() => [] as SpTrack[]);
        for (const st of shuffleArray(radio)) {
          if (queue.length >= target) break;
          const t = toTrack(st);
          const sig = normSig(t);
          if (seen.has(sig)) continue;
          seen.add(sig);
          queue.push(t);
        }
      }
      if (queue.length > 0) {
        const label = `📻 Parecidas a ${seedLabel || "tu música"}`;
        const speech = `Listo ${firstName}, radio parecida a ${seedLabel || "tu música"}.`;
        const reply = `¡De una **${firstName}**! Te armé una **radio parecida a ${seedLabel || "tu música"}** (${queue.length} canciones), directo en tu cola.`;
        return NextResponse.json({
          reply,
          speech,
          sessionTitle: label,
          tracks: withTag(queue, label, 2),
          sessionArtists: [],
          suggestedPrompts: [
            "📻 Más así",
            "✨ Descúbreme algo nuevo",
            "❤️ Dale like",
          ],
        });
      }
    }

    // =========================================================================
    // DESCUBRIR («descúbreme algo nuevo», «ponme algo», «sorpréndeme diferente»)
    // =========================================================================
    if (intent.kind === "discover") {
      const target = Math.min(60, clampTarget(intent.quantity));
      const queue: Track[] = [];
      const seen = new Set<string>(userTracks.map(normSig));
      const seeds = userArtists.slice(0, 3);
      const relatedNames: string[] = [];
      for (const seed of seeds) {
        const search = await spotuiSearch(session.token, seed, 5, 0).catch(() => null);
        const artistId = pickArtistMatch(search?.artists?.items ?? [], seed)?.id;
        if (!artistId) continue;
        const ov = await spotuiGetArtistOverview(session.token, artistId).catch(() => null);
        for (const rel of ov?.relatedArtists ?? []) {
          if (relatedNames.length >= 8) break;
          if (rel.name && !relatedNames.includes(rel.name)) relatedNames.push(rel.name);
        }
      }
      if (relatedNames.length > 0) {
        // Varía las artistas exploradas y las primeras pistas para que dos
        // peticiones de descubrimiento no empiecen siempre con la misma lista.
        const strict = await getStrictArtistTracks(session.token, shuffleArray(relatedNames), 5);
        for (const t of shuffleArray(strict)) {
          if (queue.length >= target) break;
          const sig = normSig(t);
          if (seen.has(sig)) continue;
          seen.add(sig);
          queue.push(t);
        }
      }
      if (queue.length === 0) {
        // Sin historial: descubrir por novedad, radar indie y energía.
        const pool = await collectTracks(
          session.token,
          ["fresh finds", "nuevos estrenos", "viral hits", "indie radar"],
          target + 6,
        );
        for (const t of shuffleArray(pool)) {
          if (queue.length >= target) break;
          const sig = normSig(t);
          if (seen.has(sig)) continue;
          seen.add(sig);
          queue.push(t);
        }
      }
      if (queue.length > 0) {
        const label = "✨ Descubre";
        const seedText = seeds.length > 0 ? ` ( pillé artistas afines a ${seeds.join(", ")})` : "";
        const speech = `Listo ${firstName}, hora de descubrir música nueva.`;
        const reply = `¡Vamos a explorar, **${firstName}**! Te puse **${queue.length} descubrimientos**${seedText}, directo en tu cola. Si algo te encanta, dime «dale like».`;
        return NextResponse.json({
          reply,
          speech,
          sessionTitle: `${label} · ${queue.length}`,
          tracks: withTag(queue, label, 1),
          sessionArtists: relatedNames.slice(0, 5),
          suggestedPrompts: [
            "📻 Pon algo parecido a esta",
            "❤️ Dale like",
            "📈 Los éxitos del momento",
          ],
        });
      }
    }

    // =========================================================================
    // ÉXITOS / TENDENCIAS («los éxitos del momento», «top 40»)
    // =========================================================================
    if (intent.kind === "charts") {
      const target = Math.min(100, clampTarget(intent.quantity));
      const pool = await collectTracks(
        session.token,
        ["top 50 global", "éxitos del momento", "viral hits", "top global", "lo más escuchado"],
        target + 8,
      );
      if (pool.length > 0) {
        const label = "📈 Éxitos del momento";
        const speech = `Listo ${firstName}, esto es lo más sonado del momento.`;
        const reply = `¡De una **${firstName}**! Te puse **lo más sonado del momento** (${Math.min(target, pool.length)} canciones), directo en tu cola.`;
        return NextResponse.json({
          reply,
          speech,
          sessionTitle: `${label} · ${Math.min(target, pool.length)}`,
          tracks: withTag(pool.slice(0, target), label, 4),
          sessionArtists: [],
          suggestedPrompts: [
            "✨ Descúbreme algo nuevo",
            "🆕 Estrenos de esta semana",
            "🎤 Dame música de the weekend",
          ],
        });
      }
    }

    // =========================================================================
    // DÉCADAS («rock de los 80», «música de 1994», «viejitas»)
    // =========================================================================
    if (intent.kind === "decade") {
      const defs = intent.decades
        .map((d) => DECADES[d])
        .filter((d): d is NonNullable<typeof d> => Boolean(d));
      const queries = [...defs.flatMap((d) => d.queries), ...blendPromptQueries(promptToParse)];
      const target = Math.min(100, clampTarget(intent.quantity));
      const pool = await collectTracks(session.token, queries, target + 8);
      if (pool.length > 0) {
        const decadeText = intent.decades.map((d) => `los ${DECADES[d]?.label ?? d}`).join(" y ");
        const emoji = defs[0]?.emoji ?? "🕰️";
        const label = `${emoji} De ${decadeText}`;
        const speech = `Listo ${firstName}, viaje directo a ${decadeText}.`;
        const reply = `¡De una **${firstName}**! Te puse **${Math.min(target, pool.length)} canciones de ${decadeText}**, directo en tu cola. ¡A desempolvar los prohibidos!`;
        return NextResponse.json({
          reply,
          speech,
          sessionTitle: `${label} · ${Math.min(target, pool.length)}`,
          tracks: withTag(pool.slice(0, target), label, 3),
          sessionArtists: [],
          suggestedPrompts: [
            "🕰️ Viejitas",
            "📻 Pon algo parecido a esta",
            "🎸 Dame música de rock",
          ],
        });
      }
    }

    // =========================================================================
    // MOMENTOS («para esta tarde», «para entrenar», «para manejar de noche»…)
    // =========================================================================
    if (intent.kind === "context") {
      const def = CONTEXTS.find((c) => c.key === intent.context);
      const queries = [...(def?.queries ?? []), ...blendPromptQueries(promptToParse)];
      const target = Math.min(100, clampTarget(intent.quantity));
      const pool = await collectTracks(session.token, queries, target + 8);
      if (pool.length > 0) {
        const label = `${def?.emoji ?? "🎧"} ${def?.label ?? "Tu momento"}`;
        const speech = `Listo ${firstName}, música perfecta para ${def?.label.toLowerCase() ?? "este momento"}.`;
        const reply = `¡De una **${firstName}**! Te puse **${Math.min(target, pool.length)} canciones para ${def?.label.toLowerCase() ?? "este momento"}** (${def?.description ?? "la ocasión"}), directo en tu cola.`;
        return NextResponse.json({
          reply,
          speech,
          sessionTitle: `${label} · ${Math.min(target, pool.length)}`,
          tracks: withTag(pool.slice(0, target), label, 3),
          sessionArtists: [],
          suggestedPrompts: [
            "📻 Pon algo parecido a esta",
            "🌙 Para esta noche",
            "⚡ Para entrenar",
          ],
        });
      }
    }

    // =========================================================================
    // IDIOMAS («música en inglés», «algo en francés»)
    // =========================================================================
    if (intent.kind === "language") {
      const def = LANGUAGES[intent.lang];
      const queries = [...(def?.queries ?? []), ...blendPromptQueries(promptToParse)];
      const target = Math.min(100, clampTarget(intent.quantity));
      const pool = await collectTracks(session.token, queries, target + 8);
      if (pool.length > 0) {
        const label = `${def?.emoji ?? "🌍"} Música ${def?.label ?? ""}`;
        const speech = `Listo ${firstName}, música ${def?.label ?? ""}.`;
        const reply = `¡De una **${firstName}**! Te puse **${Math.min(target, pool.length)} canciones ${def?.label ?? ""}**, directo en tu cola.`;
        return NextResponse.json({
          reply,
          speech,
          sessionTitle: `${label} · ${Math.min(target, pool.length)}`,
          tracks: withTag(pool.slice(0, target), label, 3),
          sessionArtists: [],
          suggestedPrompts: [
            "🌎 Música en español",
            "📻 Pon algo parecido a esta",
            "✨ Descúbreme algo nuevo",
          ],
        });
      }
    }

    // =========================================================================
    // INFO DE ARTISTA («quién es bizarrap», «háblame de rosalía»)
    // =========================================================================
    if (intent.kind === "artist_info") {
      const name = intent.artists[0] ?? "";
      const search = await spotuiSearch(session.token, name, 5, 0).catch(() => null);
      const found = pickArtistMatch(search?.artists?.items ?? [], name);
      if (found) {
        const ov = await spotuiGetArtistOverview(session.token, found.id).catch(() => null);
        const displayName = ov?.name ?? found.name;
        const listeners = ov?.monthlyListeners
          ? `**${fmtCompact(ov.monthlyListeners)}** oyentes mensuales`
          : null;
        const bio = (ov?.biography ?? "").slice(0, 420);
        const tops = (ov?.topTracks ?? [])
          .slice(0, 3)
          .map((st) => toTrack(st).title)
          .filter(Boolean);
        const related = (ov?.relatedArtists ?? [])
          .slice(0, 3)
          .map((a) => a.name)
          .filter(Boolean);
        const lines = [`**${displayName}**${listeners ? ` · ${listeners}` : ""}`];
        if (bio) lines.push(bio.length >= 420 ? `${bio}…` : bio);
        if (tops.length > 0) lines.push(`🔥 Lo más sonado: ${tops.join(" · ")}`);
        if (related.length > 0) lines.push(`🎧 Similares: ${related.join(" · ")}`);
        lines.push(`Dime «ponme ${displayName}» y te armo la sesión.`);
        return NextResponse.json({
          reply: lines.join("\n\n"),
          speech: `${displayName}. ${ov?.monthlyListeners ? `Tiene ${fmtCompact(ov.monthlyListeners)} oyentes mensuales.` : ""} Te abrí su perfil.`,
          sessionTitle: `🎤 ${displayName}`,
          tracks: [],
          sessionArtists: [displayName],
          noTracksOk: true,
          action: "open_artist",
          artist: {
            id: found.id,
            name: displayName,
            uri: found.uri,
            image: ov?.images?.[0]?.url ?? found.images?.[0]?.url ?? null,
          },
          suggestedPrompts: [
            `🎤 Ponme ${displayName}`,
            `🔥 Lo mejor de ${displayName}`,
            `🆕 Lo nuevo de ${displayName}`,
          ],
        });
      }
    }

    // =========================================================================
    // AGREGAR A LA COLA («pon blinding lights después», «agrega X a la cola»)
    // =========================================================================
    if (intent.kind === "queue_add") {
      const found = await searchTracks(session.token, intent.songQuery, Math.max(4, intent.quantity));
      const picks = found.slice(0, Math.max(1, Math.min(3, intent.quantity)));
      if (picks.length > 0) {
        const label = picks.map((t) => `«${t.title}» de ${t.artists[0]?.name ?? "?"}`).join(", ");
        return NextResponse.json({
          reply: `¡De una **${firstName}**! Agregué ${label} a tu cola, suena a continuación.`,
          speech: `Listo, agregué ${picks[0].title} a la cola.`,
          sessionTitle: "➕ A la cola",
          tracks: picks,
          sessionArtists: [],
          action: "enqueue",
          suggestedPrompts: [
            "⏭️ Siguiente",
            "📻 Pon algo parecido a esta",
            "❓ Qué sigue",
          ],
        });
      }
      return NextResponse.json({
        reply: `No encontré **«${intent.songQuery}»** en Spotify, **${firstName}**. Prueba con el título y el artista («pon blinding lights de the weeknd después»).`,
        speech: `No encontré esa canción. Prueba con el título y el artista.`,
        sessionTitle: "➕ A la cola",
        tracks: [],
        sessionArtists: [],
        noTracksOk: true,
        suggestedPrompts: [
          "🎤 Dame música de the weekend",
          "🔍 Busca blinding lights",
          "📈 Los éxitos del momento",
        ],
      });
    }

    // =========================================================================
    // FALLBACK: búsqueda directa del texto del usuario
    // =========================================================================
    const fallback = await searchTracks(session.token, rawPrompt, 20);
    if (fallback.length > 0) {
      const sessionLabel = `🎧 ${rawPrompt.slice(0, 32)}`;
      const finalTracks = shuffleArray(fallback.slice(0, 22)).map((t, i) => ({
        ...t,
        isRecommended: i % 3 === 2,
        recommendBadge: i % 3 === 2 ? "DJ Livi" : undefined,
        themeTag: sessionLabel,
      }));
      const speech = `Listo ${firstName}, encontre canciones relacionadas con tu busqueda. Ya estan en tu cola.`;
      const reply = `Encontré canciones relacionadas con **«${rawPrompt}»** y las puse directo en tu cola. Si querías un artista o género específico, dime su nombre.`;
      return NextResponse.json({
        reply,
        speech,
        sessionTitle: sessionLabel,
        tracks: finalTracks,
        sessionArtists: [],
        suggestedPrompts: [
          "🎤 Dame música de the weekend",
          "🔀 Mezcla the weeknd con rihanna",
          "🎸 Dame música de rock",
        ],
      });
    }

    return NextResponse.json({
      reply: `No encontré resultados para **«${rawPrompt}»** en Spotify. Prueba con un artista («dame 10 de coldplay»), un género («salsa choke»), tu top («dame mi top 10»), tus me gusta o «descúbreme algo nuevo». Si quieres, pregúntame «qué puedes hacer».`,
      speech: `No encontre resultados para eso. Prueba con un artista, un genero o tu top personal.`,
      sessionTitle: "🎧 DJ Livi",
      tracks: [],
      sessionArtists: [],
      suggestedPrompts: [
        "🏆 Dame mi top 10",
        "❤️ Ponme mis me gusta",
        "✨ Descúbreme algo nuevo",
      ],
    });
  } catch (e) {
    return NextResponse.json(
      { error: (e as Error).message || "No pudimos conectar con DJ Livi" },
      { status: 500 },
    );
  }
}
