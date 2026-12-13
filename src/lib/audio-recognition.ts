export interface RecognizedSong {
  title: string;
  artist: string;
  album: string | null;
  spotifyTrackId: string | null;
  spotifyUrl: string | null;
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function cleanText(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return cleaned ? cleaned.slice(0, maxLength) : null;
}

/** Reduce AudD's response to the small, safe shape consumed by the UI. */
export function parseAudDResult(payload: unknown): RecognizedSong | null {
  const response = record(payload);
  const result = record(response?.result);
  if (!result) return null;

  const title = cleanText(result.title, 160);
  const artist = cleanText(result.artist, 160);
  if (!title || !artist) return null;

  const album = cleanText(result.album, 160);
  const spotify = record(result.spotify);
  const spotifyIdRaw = cleanText(spotify?.id, 64);
  const spotifyTrackId = spotifyIdRaw && /^[A-Za-z0-9]{22}$/.test(spotifyIdRaw)
    ? spotifyIdRaw
    : null;

  return {
    title,
    artist,
    album,
    spotifyTrackId,
    spotifyUrl: spotifyTrackId ? `https://open.spotify.com/track/${spotifyTrackId}` : null,
  };
}
