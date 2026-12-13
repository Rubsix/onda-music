/**
 * De dónde salen las recomendaciones (radio, autoplay, continuación inteligente):
 * - Modo YouTube apagado: SOLO Spotify. Así todo lo recomendado se puede guardar
 *   en la biblioteca y nunca aparece una canción de YouTube sin haberlo pedido.
 * - Modo YouTube encendido: Spotify y YouTube intercalados (2 de Spotify por cada
 *   1 de YouTube), sin repetir la misma canción publicada en ambos lados.
 */

import { coreTitle, normalizeArtist } from "@/lib/playlist-recommendations";
import type { Track } from "@/lib/types";
import { isYouTubeOnlyTrack } from "@/lib/youtube-search";

/** Identidad de canción independiente de la plataforma: título base + artista principal. */
export function songIdentity(track: Pick<Track, "title" | "artists">): string {
  return `${coreTitle(track.title)}|${normalizeArtist(track.artists[0]?.name ?? "")}`;
}

export function mergeRadioSources(spotify: readonly Track[], youtube: readonly Track[], youtubeMode: boolean): Track[] {
  const spotifyOnly = spotify.filter((track) => !isYouTubeOnlyTrack(track));
  const seenKeys = new Set<string>();
  const seenSongs = new Set<string>();
  const out: Track[] = [];
  const take = (track: Track) => {
    const song = songIdentity(track);
    if (seenKeys.has(track.key) || seenSongs.has(song)) return;
    seenKeys.add(track.key);
    seenSongs.add(song);
    out.push(track);
  };
  if (!youtubeMode) {
    spotifyOnly.forEach(take);
    return out;
  }
  // La versión de Spotify manda: se puede guardar en la biblioteca.
  const spotifySongs = new Set(spotifyOnly.map(songIdentity));
  const youtubeExtra = youtube.filter((track) => !spotifySongs.has(songIdentity(track)));
  let s = 0;
  let y = 0;
  while (s < spotifyOnly.length || y < youtubeExtra.length) {
    for (let i = 0; i < 2 && s < spotifyOnly.length; i++) take(spotifyOnly[s++]);
    if (y < youtubeExtra.length) take(youtubeExtra[y++]);
  }
  return out;
}

/**
 * Semillas de reserva para la radio de Spotify: si la canción actual no tiene
 * radio (o no es de Spotify), se prueba con las anteriores de la cola, de la
 * más reciente a la más antigua, para que el autoplay no se detenga.
 */
export function fallbackSeeds(queue: readonly Track[], seed: Pick<Track, "key">, max = 3): Track[] {
  const at = queue.findIndex((track) => track.key === seed.key);
  const start = at >= 0 ? at - 1 : queue.length - 1;
  const out: Track[] = [];
  const songs = new Set<string>();
  for (let i = start; i >= 0 && out.length < max; i--) {
    const track = queue[i];
    if (!track.spotifyId || isYouTubeOnlyTrack(track) || track.key === seed.key) continue;
    const song = songIdentity(track);
    if (songs.has(song)) continue;
    songs.add(song);
    out.push(track);
  }
  return out;
}
