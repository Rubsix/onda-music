"use client";

import useSWR from "swr";
import { filterOutLiked } from "@/hooks/useLikes";
import { getManagedPlaylist, saveManagedPlaylist } from "@/hooks/useLocalPlaylists";
import { sp } from "@/lib/api";
import { fetchSmartRecommendations } from "@/lib/shuffle-modes";
import type { SpArtist, Track } from "@/lib/types";
import { getYouTubeMode } from "@/lib/youtube-mode";
import { cleanAiTracks } from "@/lib/ai-playlist";
import { radarTracks, recentReleases, weekKey, weeklyDiscoveryTracks, type RadarAlbum } from "@/lib/weekly-playlists";

const OPTIONS = { revalidateOnFocus: false, revalidateOnReconnect: false, shouldRetryOnError: false, dedupingInterval: 6 * 60 * 60 * 1000 };

async function followedArtistIds(): Promise<string[]> {
  try {
    const data = await sp<{ artists?: { items?: SpArtist[] } }>("me/following?type=artist&limit=50");
    return (data.artists?.items ?? []).map((artist) => artist.id).filter(Boolean);
  } catch {
    return [];
  }
}

async function buildRadar(topArtists: SpArtist[]): Promise<Track[]> {
  const ids = Array.from(new Set([...(await followedArtistIds()), ...topArtists.map((artist) => artist.id).filter(Boolean)])).slice(0, 40);
  const latest: RadarAlbum[] = [];
  for (let i = 0; i < ids.length; i += 6) {
    const chunk = await Promise.all(ids.slice(i, i + 6).map((id) =>
      sp<{ items?: RadarAlbum[] }>(`artists/${id}/albums?include_groups=album,single&limit=4&market=from_token`)
        .then((page) => page.items ?? [])
        .catch(() => [] as RadarAlbum[]),
    ));
    latest.push(...chunk.flat());
  }
  const releases = recentReleases(latest, Date.now()).slice(0, 20);
  const full = await Promise.all(releases.map((album) =>
    sp<RadarAlbum>(`albums/${album.id}?market=from_token`).catch(() => null),
  ));
  return radarTracks(full.filter((album): album is RadarAlbum => Boolean(album)));
}

/**
 * Radar de novedades y Descubrimiento semanal: se generan una vez por semana
 * (el lunes, al abrir ONDA) y se guardan como playlists de ONDA.
 */
export function useWeeklyPlaylists({
  userId, seedTracks, topArtists, dailyTracks, ready,
}: { userId: string; seedTracks: Track[]; topArtists: SpArtist[]; dailyTracks: Track[]; ready: boolean }) {
  const week = weekKey(new Date());
  const radar = useSWR(ready && userId ? `release-radar:${userId}:${week}` : null, async () => {
    const cached = getManagedPlaylist("release-radar", userId);
    if (cached?.refreshedOn === week && cached.tracks.length > 0) return cached.tracks;
    const tracks = await buildRadar(topArtists).catch(() => [] as Track[]);
    return (saveManagedPlaylist("release-radar", userId, week, tracks) ?? cached)?.tracks ?? [];
  }, OPTIONS);

  const weekly = useSWR(ready && userId && (seedTracks.length > 0 || topArtists.length > 0) ? `weekly-discovery:${userId}:${week}` : null, async () => {
    const cached = getManagedPlaylist("weekly-discovery", userId);
    if (cached?.refreshedOn === week && cached.tracks.length > 0) return cached.tracks;
    try {
      const seeds = seedTracks.filter((track) => track.spotifyId).slice(0, 40);
      const candidates = await fetchSmartRecommendations(seeds, 90, topArtists.map((artist) => artist.name));
      const fresh = await filterOutLiked(cleanAiTracks(candidates, getYouTubeMode()));
      const tracks = weeklyDiscoveryTracks(fresh, dailyTracks);
      return (saveManagedPlaylist("weekly-discovery", userId, week, tracks) ?? cached)?.tracks ?? [];
    } catch {
      return cached?.tracks ?? [];
    }
  }, OPTIONS);

  return { radar: radar.data ?? [], weekly: weekly.data ?? [], week };
}
