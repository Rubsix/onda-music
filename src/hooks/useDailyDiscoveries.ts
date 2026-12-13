"use client";

import { useEffect, useState } from "react";
import useSWR from "swr";
import { getDailyDiscoveriesPlaylist, saveDailyDiscoveriesPlaylist } from "@/hooks/useLocalPlaylists";
import { filterOutLiked } from "@/hooks/useLikes";
import { sp } from "@/lib/api";
import { fetchSmartRecommendations } from "@/lib/shuffle-modes";
import { toTrack, type SpArtist, type SpTrack, type Track } from "@/lib/types";

export type DailyDiscoveriesStatus = "waiting" | "loading" | "ready" | "stale" | "empty";

interface DailyDiscoveriesState {
  tracks: Track[];
  status: DailyDiscoveriesStatus;
}

/** Fecha del calendario local, para que el cambio diario respete la zona horaria de la persona. */
export function getLocalDayKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function hashKey(value: string): string {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

export const DAILY_DISCOVERIES_SIZE = 25;

async function generateDiscoveries(seedTracks: Track[], topArtists: SpArtist[]): Promise<Track[]> {
  let seeds = seedTracks.filter((track) => Boolean(track.spotifyId));
  const artistNames = Array.from(
    new Set(topArtists.map((artist) => artist.name.trim()).filter(Boolean)),
  );

  // Si solo hay artistas y todavía no hay canciones escuchadas disponibles,
  // usamos canciones conocidas de esos artistas como semillas para sus radios.
  if (seeds.length === 0 && topArtists.length > 0) {
    const topTrackLists = await Promise.all(
      topArtists
        .filter((artist) => artist.id)
        .slice(0, 4)
        .map((artist) =>
          sp<{ tracks?: SpTrack[] }>(`artists/${artist.id}/top-tracks?market=from_token`)
            .then((result) => (result.tracks ?? []).map((track) => toTrack(track)))
            .catch(() => [] as Track[]),
        ),
    );
    seeds = topTrackLists.flat().filter((track) => Boolean(track.spotifyId));
  }
  if (seeds.length === 0 && seedTracks.length > 0) seeds = seedTracks;

  if (seeds.length === 0) return [];
  // Se piden de más: lo que ya está en Tus me gusta no es un descubrimiento.
  const recommendations = await filterOutLiked(await fetchSmartRecommendations(seeds, 60, artistNames));
  return recommendations.slice(0, DAILY_DISCOVERIES_SIZE).map((track) => ({
    ...track,
    isRecommended: true,
    recommendBadge: "Descubrimiento diario",
  }));
}

/**
 * Genera una selección por cuenta y día al entrar a ONDA, la conserva en la
 * playlist local y cambia de fecha al volver a primer plano o cruzar medianoche.
 */
export function useDailyDiscoveries({
  userId,
  seedTracks,
  topArtists,
  ready,
}: {
  userId: string;
  seedTracks: Track[];
  topArtists: SpArtist[];
  ready: boolean;
}) {
  const [dayKey, setDayKey] = useState("");

  useEffect(() => {
    const updateDay = () => {
      const today = getLocalDayKey(new Date());
      setDayKey((current) => (current === today ? current : today));
    };
    updateDay();
    const interval = window.setInterval(updateDay, 60_000);
    window.addEventListener("focus", updateDay);
    document.addEventListener("visibilitychange", updateDay);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", updateDay);
      document.removeEventListener("visibilitychange", updateDay);
    };
  }, []);

  const inputsKey = hashKey(
    `${seedTracks.map((track) => track.spotifyId ?? track.key).join("|")}#${topArtists
      .map((artist) => `${artist.id}:${artist.name}`)
      .join("|")}`,
  );
  const key = ready && userId && dayKey ? `daily-discoveries:${encodeURIComponent(userId)}:${dayKey}:${inputsKey}` : null;
  const { data, isLoading } = useSWR<DailyDiscoveriesState>(
    key,
    async () => {
      const cached = getDailyDiscoveriesPlaylist(userId);
      if (cached?.refreshedOn === dayKey && cached.tracks.length > 0) {
        // La selección de hoy pudo armarse antes de este filtro, o diste ♥ a
        // alguna después: lo que ya te gusta sale de la lista.
        const fresh = await filterOutLiked(cached.tracks).catch(() => cached.tracks);
        if (fresh.length === cached.tracks.length) return { tracks: cached.tracks, status: "ready" };
        if (fresh.length >= 10) {
          const saved = saveDailyDiscoveriesPlaylist(userId, dayKey, fresh);
          return { tracks: saved?.tracks ?? fresh, status: "ready" };
        }
        // Quedaron muy pocas: generar una selección nueva para hoy.
      }
      if (seedTracks.length === 0 && topArtists.length === 0) {
        return { tracks: cached?.tracks ?? [], status: cached ? "stale" : "empty" };
      }

      try {
        const tracks = await generateDiscoveries(seedTracks, topArtists);
        if (tracks.length > 0) {
          const saved = saveDailyDiscoveriesPlaylist(userId, dayKey, tracks);
          return { tracks: saved?.tracks ?? tracks, status: "ready" };
        }
      } catch {
        // Si falla Spotify conservamos la selección anterior, si existe.
      }
      return { tracks: cached?.tracks ?? [], status: cached ? "stale" : "empty" };
    },
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      shouldRetryOnError: false,
      dedupingInterval: 24 * 60 * 60 * 1000,
    },
  );

  const status = data?.status ?? (!ready || !dayKey ? "waiting" : isLoading ? "loading" : "empty");
  return { tracks: data?.tracks ?? [], status, dayKey };
}
