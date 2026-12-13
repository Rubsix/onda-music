import type { Track } from "@/lib/types";

const nonSongLabels = /\b(?:official|audio|video|music video|lyrics?|lyric video|letra|visualizer|oficial|vídeo|hd|4k|subtitulado)\b/g;

function normalizeSongText(value: string): string {
  return value
    .toLocaleLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(nonSongLabels, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function normalizedArtistName(value: string): string {
  return normalizeSongText(value).replace(/\b(?:vevo|topic|official channel)\b/g, " ").trim();
}

function songTitle(track: Track): string {
  let title = normalizeSongText(track.title);
  for (const artist of track.artists) {
    const name = normalizedArtistName(artist.name);
    if (name && title.startsWith(`${name} `)) {
      title = title.slice(name.length + 1);
      break;
    }
  }
  return title;
}

function sameSong(a: Track, b: Track): boolean {
  const titleA = songTitle(a);
  const titleB = songTitle(b);
  if (!titleA || titleA !== titleB) return false;

  const artistsA = a.artists.map((artist) => normalizedArtistName(artist.name)).filter(Boolean);
  const artistsB = b.artists.map((artist) => normalizedArtistName(artist.name)).filter(Boolean);
  return artistsA.some((left) =>
    artistsB.some((right) => left === right || left.startsWith(right) || right.startsWith(left)),
  );
}

/**
 * Deduplica solo entre resultados de YouTube. No se filtran coincidencias de
 * Spotify: una búsqueda de Spotify puede devolver una canción no disponible
 * en el mercado del usuario, y ocultarla impediría el caso de uso de este modo.
 */
export function dedupeYouTubeTracks(youtubeTracks: Track[]): Track[] {
  const accepted: Track[] = [];
  const seenVideoIds = new Set<string>();

  for (const track of youtubeTracks) {
    const videoId = track.videoId;
    if (!videoId || seenVideoIds.has(videoId)) continue;
    if (accepted.some((previous) => sameSong(previous, track))) continue;
    seenVideoIds.add(videoId);
    accepted.push(track);
  }

  return accepted;
}

/** Las canciones sin URI de Spotify solo se guardan y reproducen desde ONDA. */
export function isYouTubeOnlyTrack(track: Pick<Track, "source" | "uri" | "videoId">): boolean {
  return track.source === "youtube" || (!track.uri && Boolean(track.videoId));
}
