import type { Track } from "@/lib/types";

/** Playback-only labels must not leak into the persistent liked-tracks library. */
export function stripPlaybackTags(track: Track): Track {
  const clean = { ...track };
  delete clean.isRecommended;
  delete clean.recommendBadge;
  delete clean.themeTag;
  return clean;
}

/** Newest Spotify/local like first, with invalid dates safely placed last. */
export function sortLikedEntries<T extends { added_at: string }>(entries: T[]): T[] {
  return [...entries].sort((a, b) => (Date.parse(b.added_at) || 0) - (Date.parse(a.added_at) || 0));
}
