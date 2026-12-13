"use client";

import { getListeningHistory, type ListeningEntry } from "@/lib/listening-history";
import { getTasteRecommendationSignals, getTasteSnapshot } from "@/lib/taste-profile";
import { fisherYatesShuffle, randomInt } from "@/lib/random";
import { sp } from "@/lib/api";
import { toTrack, type SearchResults, type ShuffleMode, type SpTrack, type Track } from "@/lib/types";

function normalizeText(value: string): string {
  return value
    .toLocaleLowerCase("es-CO")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Clave normalizada título+artista para evitar duplicados aunque cambie el ID de edición. */
export function normTrackSignature(t: Track): string {
  const title = normalizeText(t.title.replace(/\(.*?\)|\[.*?\]/g, ""));
  const artist = normalizeText(t.artists[0]?.name ?? "");
  return `${title}|${artist}`;
}

/**
 * Siguiente modo del ciclo (botón de la pantalla «Sonando» y atajos). Sin
 * conexión se salta Full Random: necesita consultar Spotify, y si el ciclo
 * pasaba por él el botón fallaba en silencio y el usuario quedaba atrapado
 * en el Modo Temática sin poder llegar a «Orden normal» (típico en Descargas
 * offline). Los demás modos operan solo con la cola local y funcionan sin red.
 */
export const PLAYBACK_MODE_CYCLE: ShuffleMode[] = ["off", "shuffle", "smart", "thematic", "fullrandom"];
export function nextPlaybackMode(mode: ShuffleMode, online: boolean): ShuffleMode {
  const cycle = online ? PLAYBACK_MODE_CYCLE : PLAYBACK_MODE_CYCLE.filter((m) => m !== "fullrandom");
  return cycle[(cycle.indexOf(mode) + 1) % cycle.length];
}

function artistKeys(track: Track): string[] {
  return Array.from(new Set((track.artists ?? []).map((artist) => normalizeText(artist.name)).filter(Boolean)));
}

function albumKey(track: Track): string {
  const name = normalizeText(track.album?.name ?? "");
  if (!name) return "";
  return track.album?.id ? `id:${track.album.id}` : `name:${name}:${artistKeys(track)[0] ?? ""}`;
}

function sharesArtist(left: Track, right: Track): boolean {
  const rightArtists = new Set(artistKeys(right));
  return artistKeys(left).some((artist) => rightArtists.has(artist));
}

function sharesAlbum(left: Track, right: Track): boolean {
  const leftAlbum = albumKey(left);
  return Boolean(leftAlbum && leftAlbum === albumKey(right));
}

/**
 * Afinidad precalculada por pista: el selector perceptual compara artista/álbum
 * cientos de miles de veces en listas grandes; normalizar textos y construir Sets
 * en cada comparación convertía un shuffle en O(n²) con asignaciones masivas —
 * el WebView se congelaba por completo (Smart/plus de 500 pistas). Con esta
 * metadata las comparaciones son búsquedas de Set de O(1) y el proceso es lineal.
 */
interface AffinityMeta { artists: Set<string>; album: string; }
function affinityFor(tracks: Track[]): AffinityMeta[] {
  return tracks.map((track) => ({ artists: new Set(artistKeys(track)), album: albumKey(track) }));
}
function intersects(left: Set<string>, right: Set<string>): boolean {
  const [small, big] = left.size <= right.size ? [left, right] : [right, left];
  for (const key of small) if (big.has(key)) return true;
  return false;
}

function cleanShuffleTracks(tracks: Track[]): Track[] {
  return tracks.map((track) => ({ ...track, themeTag: undefined }));
}

/**
 * Quita TODA marca transitoria de modos (etiqueta temática, brillo de
 * recomendada). La base guardada por el reproductor nunca debe conservarlas:
 * tras restaurar una cola persistida (servicio Android) o una sesión web con
 * el Modo Temática puesto, esas marcas se replicaban como si fueran el orden
 * original y los bloques volvían a aparecer solos.
 */
export function stripTransientTrackFlags(tracks: Track[]): Track[] {
  return tracks.map((track) =>
    track.themeTag || track.isRecommended || track.recommendBadge || track.recommendationReason
      ? { ...track, themeTag: undefined, isRecommended: false, recommendBadge: undefined, recommendationReason: undefined }
      : track,
  );
}

/** Quita las marcas de reproducción (recomendación y bloques temáticos). */
export function stripPlaybackMarkers(tracks: readonly Track[]): Track[] {
  return tracks.map((track) => ({
    ...track,
    isRecommended: false,
    recommendBadge: undefined,
    recommendationReason: undefined,
    themeTag: undefined,
  }));
}

/** ¿La lista trae marcas de un modo (brillo o bloque temático)? */
export function hasPlaybackMarkers(tracks: readonly Track[]): boolean {
  return tracks.some((track) => Boolean(track.isRecommended || track.recommendBadge || track.recommendationReason || track.themeTag));
}

/**
 * Resuelve la base de un modo de reproducción: la lista original sobre la que
 * se vuelve a mezclar cada vez que se cambia de modo o se apaga.
 *
 * Una lista con marcas de reproducción es la cola viva de un modo, no una lista
 * original. Por eso las semillas y bases marcadas se rechazan cuando se puede
 * reconstruir la fuente persistente del contexto.
 */
export function resolveModeBase(
  currentBase: readonly Track[],
  queue: readonly Track[],
  seed?: readonly Track[] | null,
): Track[] {
  // Una semilla limpia es la fuente de verdad más reciente (vista/contexto).
  if (seed && seed.length > 0 && !hasPlaybackMarkers(seed)) {
    return stripPlaybackMarkers(seed);
  }

  // Nunca devolver una base con marcas: versiones anteriores podían guardar
  // `themeTag` / recomendaciones en `baseQueueRef` antes de que existiera el
  // registro de fuentes por contexto.
  if (currentBase.length > 0 && !hasPlaybackMarkers(currentBase)) {
    return stripPlaybackMarkers(currentBase);
  }

  // Último recurso para contextos efímeros sin una fuente consultable. Esto no
  // puede reconstruir el orden previo de una mezcla sin marcas; los contextos
  // persistentes (playlists, álbumes, likes) se resuelven antes por API.
  const originalCandidates = queue.filter((track) => !track.isRecommended);
  return stripPlaybackMarkers(originalCandidates);
}

/**
 * Fisher–Yates auténtico: cada permutación tiene la misma probabilidad.
 * Se conserva aparte de la mezcla perceptual para poder muestrear semillas sin sesgo.
 */
export function trueShuffle(tracks: Track[], keepIndex?: number): Track[] {
  const clean = cleanShuffleTracks(tracks);
  if (clean.length <= 1) return clean;

  let head: Track | null = null;
  let pool = clean;
  if (keepIndex !== undefined && keepIndex >= 0 && keepIndex < clean.length) {
    head = clean[keepIndex];
    pool = clean.filter((_, index) => index !== keepIndex);
  }

  const shuffled = fisherYatesShuffle(pool);
  return head ? [head, ...shuffled] : shuffled;
}

/**
 * Intentos baratos antes de recurrir al barrido exacto. Como el arreglo del
 * pool es una permutación uniforme y se recorre desde un punto aleatorio,
 * «la primera pista apta» equivale a elegir uniformemente entre las aptas.
 */
const SHUFFLE_PROBE_LIMIT = 16;
const SHUFFLE_SCAN_LIMIT = 512;

/**
 * Perceptual shuffle with a bounded search: avoid repeating artists/albums in
 * the recent window when alternatives exist, but keep large libraries responsive.
 */
export function perceivedShuffle(
  tracks: Track[],
  keepIndex?: number,
  previousTrack?: Track,
): Track[] {
  const clean = cleanShuffleTracks(tracks);
  if (clean.length <= 1) return clean;

  let head: Track | null = null;
  let source = clean;
  if (keepIndex !== undefined && keepIndex >= 0 && keepIndex < clean.length) {
    head = clean[keepIndex];
    source = clean.filter((_, index) => index !== keepIndex);
  }
  const pool = fisherYatesShuffle(source);
  const out: Track[] = head ? [head] : [];
  const recent = [...(previousTrack ? [previousTrack] : []), ...(head ? [head] : [])];
  const poolAndRecent = [...pool, ...recent];
  const meta = new Map<Track, AffinityMeta>(
    affinityFor(poolAndRecent).map((item, index) => [poolAndRecent[index], item] as [Track, AffinityMeta]),
  );
  const sharesArtistFast = (left: Track, right: Track) =>
    intersects(meta.get(left)!.artists, meta.get(right)!.artists);
  const sharesAlbumFast = (left: Track, right: Track) => {
    const album = meta.get(left)!.album;
    return Boolean(album && album === meta.get(right)!.album);
  };
  const takeAt = (index: number): Track => {
    const picked = pool[index];
    const last = pool.length - 1;
    if (index !== last) pool[index] = pool[last];
    pool.pop();
    return picked;
  };
  const findIndex = (eligible: (candidate: Track) => boolean, start: number, limit: number): number => {
    const steps = Math.min(pool.length, limit);
    let cursor = start % pool.length;
    for (let step = 0; step < steps; step++) {
      if (eligible(pool[cursor])) return cursor;
      cursor = cursor + 1 >= pool.length ? 0 : cursor + 1;
    }
    return -1;
  };

  while (pool.length > 0) {
    const cooldown = recent.slice(-2);
    const artistFree = (candidate: Track) =>
      cooldown.every((played) => !sharesArtistFast(candidate, played));
    const albumFree = (candidate: Track) =>
      cooldown.every((played) => !sharesAlbumFast(candidate, played));
    const bothFree = (candidate: Track) => artistFree(candidate) && albumFree(candidate);

    let picked = -1;
    const probes = Math.min(SHUFFLE_PROBE_LIMIT, pool.length);
    let cursor = randomInt(pool.length);
    for (let attempt = 0; attempt < probes; attempt++) {
      if (bothFree(pool[cursor])) {
        picked = cursor;
        break;
      }
      cursor = cursor + 1 >= pool.length ? 0 : cursor + 1;
    }
    const scanLimit = Math.min(pool.length, SHUFFLE_SCAN_LIMIT);
    if (picked < 0) picked = findIndex(bothFree, cursor, scanLimit);
    if (picked < 0) picked = findIndex(artistFree, cursor, scanLimit);
    if (picked < 0) picked = findIndex(albumFree, cursor, scanLimit);
    if (picked < 0) picked = randomInt(pool.length);

    const selected = takeAt(picked);
    out.push(selected);
    recent.push(selected);
  }
  return out;
}

export interface SmartRecommendationCandidate {
  track: Track;
  /** Relevance from the source: Spotify Radio ranks above broad artist search. */
  relevance: number;
  /** Human-readable reason grounded in the source used to retrieve this track. */
  reason?: string;
}

export interface SmartRecommendationTasteSignal {
  name: string;
  score: number;
}

function explanationForRecommendation(
  track: Track,
  baseTracks: Track[],
  artistSignals: SmartRecommendationTasteSignal[],
  sourceReason?: string,
): string {
  if (sourceReason?.trim()) return sourceReason.trim();
  const keys = artistKeys(track);
  const affinity = artistSignals.find((signal) => signal.score > 0 && keys.includes(normalizeText(signal.name)));
  if (affinity) return `Por la afinidad que has mostrado con ${affinity.name}.`;
  const related = baseTracks.find((base) => sharesArtist(track, base));
  if (related) return `Porque escuchas a ${related.artists[0]?.name ?? "este artista"}.`;
  return "Una canción nueva elegida a partir de tus artistas y hábitos de escucha.";
}

/** Ranks and selects personalized, fresh recommendations while keeping variety. */
export function rankSmartRecommendationCandidates(
  candidates: SmartRecommendationCandidate[],
  baseTracks: Track[],
  history: ListeningEntry[],
  artistSignals: SmartRecommendationTasteSignal[],
  count = 25,
  now = Date.now(),
): Track[] {
  if (count <= 0) return [];

  const baseKeys = new Set<string>();
  const baseSignatures = new Set<string>();
  const baseArtists = new Set<string>();
  for (const track of baseTracks) {
    baseKeys.add(track.key);
    if (track.spotifyId) baseKeys.add(track.spotifyId);
    baseSignatures.add(normTrackSignature(track));
    for (const key of artistKeys(track)) baseArtists.add(key);
  }

  const lastPlayedByIdentity = new Map<string, number>();
  for (const entry of history) {
    if (!Number.isFinite(entry.playedAt)) continue;
    const track = entry.track;
    for (const identity of [track.key, track.spotifyId, normTrackSignature(track)].filter(Boolean) as string[]) {
      lastPlayedByIdentity.set(identity, Math.max(lastPlayedByIdentity.get(identity) ?? 0, entry.playedAt));
    }
  }

  const tasteByArtist = new Map<string, number>();
  for (const signal of artistSignals) tasteByArtist.set(normalizeText(signal.name), signal.score);

  const uniqueCandidates = new Map<string, SmartRecommendationCandidate>();
  for (const candidate of candidates) {
    const track = candidate.track;
    if (!track?.key || !track.title) continue;
    const signature = normTrackSignature(track);
    if (baseKeys.has(track.key) || (track.spotifyId && baseKeys.has(track.spotifyId)) || baseSignatures.has(signature)) continue;
    const prior = uniqueCandidates.get(signature);
    if (prior) {
      if (candidate.relevance > prior.relevance && candidate.reason) prior.reason = candidate.reason;
      prior.relevance = Math.min(100, Math.max(prior.relevance, candidate.relevance) + 5);
    } else {
      uniqueCandidates.set(signature, { track, relevance: candidate.relevance, reason: candidate.reason });
    }
  }

  const ranked = Array.from(uniqueCandidates.values()).flatMap((candidate) => {
    const track = candidate.track;
    const signature = normTrackSignature(track);
    const lastPlayedAt = Math.max(
      lastPlayedByIdentity.get(track.key) ?? 0,
      track.spotifyId ? lastPlayedByIdentity.get(track.spotifyId) ?? 0 : 0,
      lastPlayedByIdentity.get(signature) ?? 0,
    );
    const ageMs = lastPlayedAt > 0 ? now - lastPlayedAt : Number.POSITIVE_INFINITY;
    // No repetir una escucha de hoy como si fuera un descubrimiento nuevo.
    if (ageMs >= 0 && ageMs < 24 * 60 * 60 * 1000) return [];

    let score = candidate.relevance;
    if (!lastPlayedAt) score += 12;
    else if (ageMs < 7 * 24 * 60 * 60 * 1000) score -= 32;
    else if (ageMs < 30 * 24 * 60 * 60 * 1000) score -= 16;
    else if (ageMs < 90 * 24 * 60 * 60 * 1000) score -= 6;

    const keys = artistKeys(track);
    const knownScores = keys.map((key) => tasteByArtist.get(key)).filter((value): value is number => value !== undefined);
    if (knownScores.length > 0) {
      const affinity = Math.max(...knownScores);
      score += affinity > 0 ? Math.min(20, Math.log2(affinity + 1) * 6) : -12;
    }
    if (keys.some((key) => baseArtists.has(key))) score += 3;
    return [{ track, score, reason: explanationForRecommendation(track, baseTracks, artistSignals, candidate.reason) }];
  });

  const selected: { track: Track; score: number; reason: string }[] = [];
  const remaining = [...ranked];
  const candidateTracks = remaining.map((item) => item.track);
  const candidateMeta = new Map<Track, AffinityMeta>(affinityFor(candidateTracks).map((m, i) => [candidateTracks[i], m] as [Track, AffinityMeta]));
  const coolMeta = (played: Track): AffinityMeta => {
    let entry = candidateMeta.get(played);
    if (!entry) { entry = affinityFor([played])[0]; candidateMeta.set(played, entry); }
    return entry;
  };
  const sharesArtistFast = (left: Track, right: Track) => intersects(coolMeta(left).artists, coolMeta(right).artists);
  const sharesAlbumFast = (left: Track, right: Track) => {
    const album = coolMeta(left).album;
    return Boolean(album && album === coolMeta(right).album);
  };
  while (selected.length < count && remaining.length > 0) {
    const cooldown = selected.slice(-2).map((item) => item.track);
    const artistAndAlbumFree = remaining.filter(({ track }) =>
      cooldown.every((played) => !sharesArtistFast(track, played) && !sharesAlbumFast(track, played)),
    );
    const artistFree = artistAndAlbumFree.length > 0
      ? artistAndAlbumFree
      : remaining.filter(({ track }) => cooldown.every((played) => !sharesArtistFast(track, played)));
    const eligible = artistFree.length > 0
      ? artistFree
      : remaining.filter(({ track }) => cooldown.every((played) => !sharesAlbumFast(track, played)));
    const choices = (eligible.length > 0 ? eligible : remaining)
      .sort((a, b) => b.score - a.score);
    const next = choices[0];
    selected.push(next);
    remaining.splice(remaining.indexOf(next), 1);
  }

  return selected.map(({ track, reason }) => ({
    ...track,
    isRecommended: true,
    recommendBadge: "Smart Shuffle",
    recommendationReason: reason,
  }));
}

/**
 * Obtiene canciones recomendadas de Spotify que no están en la base y prioriza
 * relevancia, afinidad aprendida, novedad y diversidad sobre el orden de respuesta.
 */
export async function fetchSmartRecommendations(
  baseTracks: Track[],
  neededCount = 25,
  accountTasteArtistNames?: string[],
): Promise<Track[]> {
  const taste = getTasteSnapshot();
  const tasteSignals = getTasteRecommendationSignals();
  const tasteArtistNames = accountTasteArtistNames ?? taste.topArtists.slice(0, 6).map((artist) => artist.name);
  const artistSignalMap = new Map(tasteSignals.map((signal) => [normalizeText(signal.name), signal]));
  for (const name of tasteArtistNames) {
    const key = normalizeText(name);
    if (key && !artistSignalMap.has(key)) artistSignalMap.set(key, { name, score: 7 });
  }

  const withId = baseTracks.filter((track) => Boolean(track.spotifyId));
  const baseSeeds = trueShuffle(withId).slice(0, taste.favoriteTracks.some((track) => track.spotifyId) ? 2 : 3);
  const favoriteSeeds = trueShuffle(taste.favoriteTracks.filter((track) =>
    Boolean(track.spotifyId) && !baseTracks.some((base) => base.key === track.key || base.spotifyId === track.spotifyId),
  )).slice(0, 1);
  const shuffledSeeds = trueShuffle([...baseSeeds, ...favoriteSeeds]).slice(0, 3);
  const candidates: SmartRecommendationCandidate[] = [];
  const addCandidate = (track: Track, relevance: number, reason?: string) => {
    if (!track?.title) return;
    candidates.push({ track, relevance, reason });
  };

  if (shuffledSeeds.length > 0) {
    const radioLists = await Promise.all(
      shuffledSeeds.map((seed) =>
        sp<{ tracks?: SpTrack[] }>(`track-radio/${encodeURIComponent(seed.spotifyId!)}`)
          .then((response) => (response.tracks ?? []).map((item) => toTrack(item)))
          .catch(() => [] as Track[]),
      ),
    );
    for (const [seedIndex, list] of radioLists.entries()) {
      const seed = shuffledSeeds[seedIndex];
      const reason = seed ? `Parecida a «${seed.title}»${seed.artists[0]?.name ? ` de ${seed.artists[0].name}` : ""}.` : undefined;
      list.forEach((track, index) => addCandidate(track, Math.max(12, 72 - index * 1.5), reason));
    }
  }

  const history = getListeningHistory();
  const signals = Array.from(artistSignalMap.values());
  const rankCandidates = () => rankSmartRecommendationCandidates(
    candidates,
    baseTracks,
    history,
    signals,
    neededCount,
  );
  let recommendations = rankCandidates();

  if (recommendations.length < neededCount && (baseTracks.length > 0 || tasteArtistNames.length > 0)) {
    const listArtists = trueShuffle(baseTracks)
      .map((track) => track.artists[0]?.name)
      .filter((name): name is string => Boolean(name));
    const sampleArtists = Array.from(new Set([
      ...listArtists.slice(0, 2),
      ...tasteArtistNames.filter((name) => (artistSignalMap.get(normalizeText(name))?.score ?? 1) > 0),
    ])).slice(0, 4);

    const searchLists = await Promise.all(
      sampleArtists.map((artist) =>
        sp<SearchResults>(`search?q=${encodeURIComponent(artist)}&type=track&limit=15`)
          .then((response) => (response.tracks?.items ?? []).map((item) => toTrack(item)))
          .catch(() => [] as Track[]),
      ),
    );
    searchLists.forEach((list, artistIndex) => {
      const artist = sampleArtists[artistIndex];
      const reason = artist ? `Apareció al explorar canciones de ${artist}, un artista afín a lo que escuchas.` : undefined;
      list.forEach((track, index) => addCandidate(track, Math.max(5, 34 - index * 0.8), reason));
    });
    recommendations = rankCandidates();
  }

  return recommendations;
}

/**
 * Construye la cola de Aleatorio Inteligente: dos pistas base y una recomendación,
 * procurando que artista y álbum tampoco se repitan en las posiciones contiguas.
 */
export function buildSmartShuffleQueue(
  baseTracks: Track[],
  recommendations: Track[],
  keepIndex?: number,
): Track[] {
  const cleanBase = baseTracks
    .filter((track) => !track.isRecommended)
    .map((track) => ({ ...track, isRecommended: false, recommendBadge: undefined, themeTag: undefined }));
  const shuffledBase = perceivedShuffle(cleanBase, keepIndex);
  if (recommendations.length === 0) return shuffledBase;

  const baseSignatures = new Set(cleanBase.map(normTrackSignature));
  const seenRecommendations = new Set<string>();
  const recommendationPool = fisherYatesShuffle(recommendations.filter((track) => {
    const signature = normTrackSignature(track);
    if (baseSignatures.has(signature) || seenRecommendations.has(signature)) return false;
    seenRecommendations.add(signature);
    return true;
  }));
  const result: Track[] = [];
  const poolAndBase = [...recommendationPool, ...shuffledBase];
  const meta = new Map<Track, AffinityMeta>(affinityFor(poolAndBase).map((m, i) => [poolAndBase[i], m] as [Track, AffinityMeta]));
  const sharesArtistFast = (left: Track, right: Track) => intersects(meta.get(left)!.artists, meta.get(right)!.artists);
  const sharesAlbumFast = (left: Track, right: Track) => {
    const album = meta.get(left)!.album;
    return Boolean(album && album === meta.get(right)!.album);
  };
  const appendRecommendation = () => {
    if (recommendationPool.length === 0) return;
    const cooldown = result.slice(-2);
    let index = recommendationPool.findIndex((candidate) =>
      cooldown.every((played) => !sharesArtistFast(candidate, played) && !sharesAlbumFast(candidate, played)),
    );
    if (index < 0) {
      index = recommendationPool.findIndex((candidate) => cooldown.every((played) => !sharesArtistFast(candidate, played)));
    }
    if (index < 0) index = 0;
    const [recommendation] = recommendationPool.splice(index, 1);
    const stamped = { ...recommendation, isRecommended: true as const, recommendBadge: "Smart Shuffle" };
    const affinity = meta.get(recommendation);
    if (affinity) meta.set(stamped, affinity);
    result.push(stamped);
  };

  for (let index = 0; index < shuffledBase.length; index++) {
    result.push(shuffledBase[index]);
    if ((index + 1) % 2 === 0) appendRecommendation();
  }
  return result;
}

/** Semillas variadas para el modo Full Random de Spotify. */
const FULL_RANDOM_SEEDS = [
  "rock clásico",
  "synthwave night",
  "cumbia clásica",
  "indie pop",
  "jazz lounge",
  "reggaeton clásico",
  "house groove",
  "hip hop 90s",
  "boleros eternos",
  "r&b soul",
  "funk disco",
  "rock en español",
  "bossa nova",
  "techno melodic",
  "salsa brava",
  "ambient chill",
  "pop hits",
  "alternativo latino",
  "neo soul",
  "post punk",
  "afrobeats",
  "lo-fi beats",
  "blues guitar",
  "flamenco fusión",
  "electro pop",
  "dream pop",
  "trap latino",
  "folk acústico",
  "city pop",
  "garage rock",
];

/**
 * Modo Full Random:
 * Agarra canciones completamente al azar de distintos rincones de Spotify
 * para recomendar y reproducir directamente en la cola sin crear playlists.
 */
export async function fetchFullRandomTracks(
  excludeKeys: Set<string> = new Set(),
  count = 24,
): Promise<Track[]> {
  const picks: string[] = [];
  const pool = [...FULL_RANDOM_SEEDS];
  while (picks.length < 5 && pool.length > 0) {
    const idx = randomInt(pool.length);
    picks.push(pool.splice(idx, 1)[0]);
  }

  const results = await Promise.all(
    picks.map((term) => {
      // Search offsets up to Spotify's catalogue window avoid sampling only the first page.
      const randomOffset = randomInt(989);
      return sp<SearchResults>(
        `search?q=${encodeURIComponent(term)}&type=track&limit=12&offset=${randomOffset}`,
      )
        .then((r) => (r.tracks?.items ?? []).map((st) => toTrack(st)))
        .catch(() => [] as Track[]);
    }),
  );

  const out: Track[] = [];
  const seen = new Set<string>(excludeKeys);

  for (const list of results) {
    for (const t of list) {
      const sig = normTrackSignature(t);
      if (seen.has(t.key) || seen.has(sig)) continue;
      seen.add(t.key);
      seen.add(sig);
      out.push({
        ...t,
        isRecommended: true,
        recommendBadge: "Full Random",
        themeTag: "🎲 Full Random",
      });
    }
  }

  return perceivedShuffle(out).slice(0, count).map((track) => ({
    ...track,
    isRecommended: true,
    recommendBadge: "Full Random",
    themeTag: "🎲 Full Random",
  }));
}

/* -------------------------------------------------------------------------- */
/*  Modo Temática: organiza la playlist en bloques temáticos dentro de la cola */
/* -------------------------------------------------------------------------- */

interface ThemeRule {
  id: string;
  label: string;
  color: string;
  pattern: RegExp;
}

const THEME_RULES: ThemeRule[] = [
  {
    id: "energia",
    label: "⚡ Alta Energía & Ritmo",
    color: "#1db954",
    pattern:
      /\b(dance|party|fiesta|club|remix|bailar|ritmo|fire|fuego|baila|jump|beat|electro|techno|house|reggaeton|perreo|dembow|trap|workout|gym|power|run|up)\b/i,
  },
  {
    id: "nocturno",
    label: "🌙 Nocturno & Lluvia",
    color: "#38bdf8",
    pattern:
      /\b(night|noche|moon|luna|dark|rain|lluvia|sad|triste|tears|llorar|soledad|lonely|shadow|dream|sueño|midnight|blue|after hours|melancol|olvido|extraño)\b/i,
  },
  {
    id: "romance",
    label: "💜 Romance & Sentimiento",
    color: "#c084fc",
    pattern:
      /\b(love|amor|corazón|heart|beso|kiss|tú y yo|contigo|querer|te amo|amarte|passion|pasión|piel|vida|alma|soul|cariño|promesa)\b/i,
  },
  {
    id: "chill",
    label: "🌊 Chill & Acústico",
    color: "#2dd4bf",
    pattern:
      /\b(chill|acoustic|acústico|unplugged|lo-fi|lofi|suave|calm|peace|paz|breeze|mar|sea|sun|sol|sunday|domingo|coffee|café|piano|guitar|jazz|bossa|ambient)\b/i,
  },
  {
    id: "himnos",
    label: "🎸 Himnos & Clásicos",
    color: "#f59e0b",
    pattern:
      /\b(remaster|classic|live|en vivo|anthem|rock|gold|forever|siempre|king|queen|legend|leyenda|historia|world|mundo|hero|star)\b/i,
  },
];

export interface ThematicSectionSummary {
  label: string;
  count: number;
  color: string;
}

/** Chips de temática/género disponibles (mismas reglas del Modo Temática). */
export const THEME_CHIPS: { id: string; label: string; color: string }[] = THEME_RULES.map(
  ({ id, label, color }) => ({ id, label, color }),
);

/**
 * Temática determinista de una canción, con las mismas reglas y respaldo del
 * Modo Temática: primero por palabras clave y, si no coincide, por energía
 * (explícita/corta → energía; larga → nocturno; resto → himnos). Sirve para
 * filtrar listas por género sin tocar la cola.
 */
export function themeIdFor(t: Track): string {
  const hay = `${t.title} ${t.album?.name ?? ""} ${t.artists.map((a) => a.name).join(" ")}`;
  for (const rule of THEME_RULES) {
    if (rule.pattern.test(hay)) return rule.id;
  }
  if (t.explicit || (t.durationMs > 0 && t.durationMs < 195_000)) return "energia";
  if (t.durationMs > 245_000) return "nocturno";
  return "himnos";
}

/**
 * Organiza las canciones de una playlist en temáticas coherentes y las coloca
 * en una sola cola continua de reproducción (sin crear ninguna playlist aparte).
 */
export function organizeByThemes(tracks: Track[]): {
  tracks: Track[];
  sections: ThematicSectionSummary[];
} {
  const base = tracks.filter((t) => !t.isRecommended);
  if (base.length === 0) return { tracks: [], sections: [] };

  const buckets = new Map<string, { label: string; color: string; items: Track[] }>();
  for (const rule of THEME_RULES) {
    buckets.set(rule.id, { label: rule.label, color: rule.color, items: [] });
  }
  const unmatched: Track[] = [];

  for (const t of base) {
    const hay = `${t.title} ${t.album?.name ?? ""} ${t.artists.map((a) => a.name).join(" ")}`;
    let matched = false;
    for (const rule of THEME_RULES) {
      if (rule.pattern.test(hay)) {
        buckets.get(rule.id)!.items.push(t);
        matched = true;
        break;
      }
    }
    if (!matched) unmatched.push(t);
  }

  // Para las pistas que no coincidieron por palabra clave, agruparlas por afinidad
  // de artista principal o por energía según duración para que toda la playlist
  // quede organizada en bloques temáticos con sentido.
  if (unmatched.length > 0) {
    const shuffledRest = trueShuffle(unmatched);
    for (const t of shuffledRest) {
      if (t.explicit || (t.durationMs > 0 && t.durationMs < 195_000)) {
        buckets.get("energia")!.items.push(t);
      } else if (t.durationMs > 245_000) {
        buckets.get("nocturno")!.items.push(t);
      } else {
        buckets.get("himnos")!.items.push(t);
      }
    }
  }

  const orderedTracks: Track[] = [];
  const sections: ThematicSectionSummary[] = [];

  for (const [, bucket] of buckets) {
    if (bucket.items.length === 0) continue;
    const shuffledBucket = trueShuffle(bucket.items).map((t) => ({
      ...t,
      isRecommended: false,
      recommendBadge: undefined,
      themeTag: bucket.label,
    }));
    orderedTracks.push(...shuffledBucket);
    sections.push({
      label: bucket.label,
      count: shuffledBucket.length,
      color: bucket.color,
    });
  }

  return { tracks: orderedTracks, sections };
}
