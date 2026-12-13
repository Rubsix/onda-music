"use client";

/**
 * Recomendaciones para «Agregar a esta playlist», al estilo de las
 * «Canciones recomendadas» de Spotify:
 *
 * - Se basan en el contenido de ESTA playlist, con más peso para lo agregado
 *   hace poco (Spotify sigue la dirección en la que crece la lista).
 * - Cada «Actualizar» trae una tanda nueva: rota las semillas y no repite lo ya
 *   mostrado ni lo que el usuario descartó.
 * - Puntúa por consenso (varias canciones de la lista llevan a la misma),
 *   afinidad de artista y rango en la radio; limita artistas repetidos para
 *   que la tanda sea variada y descarta otras versiones de lo que ya está.
 */

import { sp } from "@/lib/api";
import { toTrack, type SpTrack, type Track } from "@/lib/types";

export const RECO_BATCH = 10;
const SEEDS_PER_ROUND = 5;
const MAX_PER_ARTIST = 2;

export interface Recommendation {
  track: Track;
  /** Canción de la playlist que más la sugiere («Porque agregaste …»). */
  because: Track;
  score: number;
}

/** Título sin versiones ni adornos: «Song (Live) - Remastered 2011» → «song». */
export function coreTitle(title: string): string {
  return title
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\s*[([].*?[)\]]\s*/g, " ")
    .replace(/\s+-\s+.*$/, "")
    .replace(/\s+(feat|ft|featuring|with|con)\.?\s+.*$/, "")
    .replace(/[^a-z0-9ñ ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const artistKey = (t: Pick<Track, "artists">) => normalizeArtist(t.artists[0]?.name ?? "");

export function normalizeArtist(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+-\s+topic$/, "") // canales «Artista - Topic» de YouTube
    .replace(/[^a-z0-9ñ]+/g, " ")
    .trim();
}

/**
 * Índice de lo que ya tiene la playlist: por id y por canción (título base +
 * CADA artista). Así se reconoce la misma canción publicada como single y en el
 * álbum, con «feat.», con los artistas en otro orden o desde YouTube.
 */
export interface PlaylistIndex { keys: ReadonlySet<string>; songs: ReadonlySet<string> }

export function buildPlaylistIndex(tracks: readonly Pick<Track, "key" | "title" | "artists">[]): PlaylistIndex {
  const keys = new Set<string>();
  const songs = new Set<string>();
  for (const t of tracks) {
    keys.add(t.key);
    const title = coreTitle(t.title);
    if (!title) continue;
    for (const a of t.artists) songs.add(`${title}|${normalizeArtist(a.name)}`);
  }
  return { keys, songs };
}

export function isInPlaylist(track: Pick<Track, "key" | "title" | "artists">, index: PlaylistIndex): boolean {
  if (index.keys.has(track.key)) return true;
  const title = coreTitle(track.title);
  return Boolean(title) && track.artists.some((a) => index.songs.has(`${title}|${normalizeArtist(a.name)}`));
}

const songIdentity = (t: Pick<Track, "title" | "artists">) => `${coreTitle(t.title)}|${artistKey(t)}`;

/**
 * Semillas de una ronda: las 2 agregadas más recientes siempre pesan; el resto
 * rota por la lista con artistas distintos, para que cada «Actualizar» explore
 * otra parte de la playlist.
 */
export function pickSeeds(recentFirst: Track[], round: number, count = SEEDS_PER_ROUND): Track[] {
  const usable = recentFirst.filter((t) => t.spotifyId);
  if (usable.length <= count) return usable;
  const seeds: Track[] = [];
  const artists = new Set<string>();
  const take = (t: Track | undefined) => {
    if (!t || seeds.includes(t) || seeds.length >= count) return;
    const artist = artistKey(t);
    if (artists.has(artist) && usable.length > count * 2) return;
    artists.add(artist);
    seeds.push(t);
  };
  take(usable[0]);
  take(usable[1]);
  const rest = usable.slice(2);
  // Paso coprimo con la longitud: recorre la lista entera sin repetir semillas.
  const stride = Math.max(1, Math.floor(rest.length / (count - 1)));
  const offset = (round * 7) % rest.length;
  for (let i = 0; i < rest.length && seeds.length < count; i++) {
    take(rest[(offset + i * stride) % rest.length]);
  }
  for (const t of rest) take(t); // relleno si los artistas repetidos frenaron la rotación
  return seeds;
}

/** Puntúa las radios de las semillas y arma una tanda variada. Pura: se prueba sin red. */
export function rankRecommendations(
  radios: { seed: Track; tracks: Track[]; weight: number }[],
  playlist: Track[],
  exclude: ReadonlySet<string>,
  limit = RECO_BATCH,
): Recommendation[] {
  const index = buildPlaylistIndex(playlist);
  // Afinidad: cuánto pesa cada artista dentro de la playlist (0..1).
  const artistCount = new Map<string, number>();
  for (const t of playlist) for (const a of t.artists) {
    const k = a.name.toLowerCase();
    artistCount.set(k, (artistCount.get(k) ?? 0) + 1);
  }
  const maxArtist = Math.max(1, ...artistCount.values());

  const candidates = new Map<string, { track: Track; score: number; because: Track; best: number; hits: number }>();
  for (const { seed, tracks, weight } of radios) {
    tracks.forEach((track, rank) => {
      // Ya está en la playlist (o es otra versión de lo mismo): no tiene sentido sugerirla.
      if (exclude.has(track.key) || isInPlaylist(track, index)) return;
      const identity = songIdentity(track);
      const rankScore = 1 / (1 + rank * 0.12);
      const contribution = weight * rankScore;
      const current = candidates.get(identity);
      if (current) {
        current.score += contribution;
        current.hits += 1;
        if (contribution > current.best) { current.best = contribution; current.because = seed; }
      } else {
        candidates.set(identity, { track, score: contribution, because: seed, best: contribution, hits: 1 });
      }
    });
  }
  const scored = [...candidates.values()].map((c) => {
    const affinity = Math.max(0, ...c.track.artists.map((a) => (artistCount.get(a.name.toLowerCase()) ?? 0) / maxArtist));
    // Consenso: que varias canciones de la lista la sugieran es la mejor señal.
    const consensus = c.hits > 1 ? 0.6 * (c.hits - 1) : 0;
    return { ...c, score: c.score + consensus + 0.35 * affinity };
  });
  scored.sort((x, y) => y.score - x.score || x.track.title.localeCompare(y.track.title));

  const out: Recommendation[] = [];
  const perArtist = new Map<string, number>();
  for (const c of scored) {
    const artist = artistKey(c.track);
    const used = perArtist.get(artist) ?? 0;
    if (used >= MAX_PER_ARTIST) continue;
    perArtist.set(artist, used + 1);
    out.push({ track: { ...c.track, isRecommended: true, recommendationReason: `Por «${c.because.title}»` }, because: c.because, score: c.score });
    if (out.length >= limit) break;
  }
  return out;
}

const radioCache = new Map<string, Promise<Track[]>>();
function trackRadio(spotifyId: string): Promise<Track[]> {
  let pending = radioCache.get(spotifyId);
  if (!pending) {
    pending = sp<{ tracks?: SpTrack[] }>(`track-radio/${spotifyId}`)
      .then((r) => (r.tracks ?? []).filter((t) => t?.id).map((t) => toTrack(t)))
      .catch(() => {
        radioCache.delete(spotifyId); // un fallo de red no se queda en caché
        return [] as Track[];
      });
    radioCache.set(spotifyId, pending);
  }
  return pending;
}

/**
 * Una tanda de recomendaciones. `recentFirst` = la playlist ordenada de lo más
 * reciente a lo más antiguo; `exclude` = ya mostradas o descartadas.
 */
export async function fetchPlaylistRecommendations(
  recentFirst: Track[],
  round: number,
  exclude: ReadonlySet<string>,
  limit = RECO_BATCH,
): Promise<Recommendation[]> {
  const seeds = pickSeeds(recentFirst, round);
  if (seeds.length === 0) return [];
  const radios = await Promise.all(
    seeds.map(async (seed, i) => ({
      seed,
      tracks: await trackRadio(seed.spotifyId!),
      // Lo agregado hace poco manda (las dos primeras semillas son las más nuevas).
      weight: i < 2 ? 1.3 : 1,
    })),
  );
  return rankRecommendations(radios, recentFirst, exclude, limit);
}
