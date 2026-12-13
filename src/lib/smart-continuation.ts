import { sp } from "@/lib/api";
import { toTrack, type SearchResults, type Track } from "@/lib/types";

export type RadioTrackFetcher = (seed: Track) => Promise<Track[]>;
export type ArtistTrackFetcher = (artistName: string) => Promise<Track[]>;

async function searchArtistTracks(artistName: string): Promise<Track[]> {
  const response = await sp<SearchResults>(
    `search?q=${encodeURIComponent(`artist:\"${artistName}\"`)}&type=track&limit=20`,
  );
  return (response?.tracks?.items ?? []).map((track) => toTrack(track));
}

function shuffleArray<T>(items: T[]): T[] {
  const shuffled = [...items];
  for (let i = shuffled.length - 1; i > 0; i--) {
    if (typeof window !== "undefined" && window.crypto?.getRandomValues) {
      const random = new Uint32Array(1);
      window.crypto.getRandomValues(random);
      const j = random[0] % (i + 1);
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    } else {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
  }
  return shuffled;
}

/**
 * Builds the search autoplay queue from Spotify/YouTube radio and the selected
 * track's artist catalog. Both the web player and Android use this same logic.
 */
export async function buildSmartContinuation(
  seed: Track,
  fetchRadio: RadioTrackFetcher,
  fetchArtist: ArtistTrackFetcher = searchArtistTracks,
): Promise<Track[]> {
  const recommendations: Track[] = [];
  const seenKeys = new Set<string>([seed.key, ...(seed.spotifyId ? [seed.spotifyId] : [])]);
  const seenTitles = new Set<string>([seed.title.trim().toLowerCase()]);
  const artistName = seed.artists[0]?.name ?? "";

  // Similar songs from the seed's radio, with title-level dedupe to avoid
  // returning another artist's homonymous search result.
  const radio = await fetchRadio(seed).catch(() => [] as Track[]);
  for (const track of radio) {
    const title = track.title.trim().toLowerCase();
    if (!track.key || seenKeys.has(track.key) || (title && seenTitles.has(title))) continue;
    seenKeys.add(track.key);
    if (title) seenTitles.add(title);
    recommendations.push({
      ...track,
      isRecommended: true,
      recommendBadge: "Continuación",
      recommendationReason: `Parecida a «${seed.title}»${artistName ? ` de ${artistName}` : ""}.`,
    });
  }

  // Add more songs by the selected artist, even when the radio API is sparse.
  if (artistName) {
    try {
      const artistTracks = await fetchArtist(artistName);
      for (const track of artistTracks) {
        const title = track.title.trim().toLowerCase();
        if (!track.key || seenKeys.has(track.key) || (title && seenTitles.has(title))) continue;
        seenKeys.add(track.key);
        if (title) seenTitles.add(title);
        recommendations.push({
          ...track,
          isRecommended: true,
          recommendBadge: artistName,
          recommendationReason: `Más canciones de ${artistName}, un artista que elegiste escuchar.`,
        });
      }
    } catch {
      // Keep any radio recommendations already available.
    }
  }

  return shuffleArray(recommendations).slice(0, 24);
}
