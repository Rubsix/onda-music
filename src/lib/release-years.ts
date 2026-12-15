"use client";

import { useEffect, useMemo, useState } from "react";
import { sp } from "@/lib/api";
import type { SpTrack, Track } from "@/lib/types";

/** Año de lanzamiento por ID de Spotify, cacheado en el equipo (no cambia nunca). */
const CACHE_KEY = "onda.release_years.v1";
const MAX_LOOKUPS = 24;

function readCache(): Record<string, number> {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    const parsed = raw ? JSON.parse(raw) as unknown : null;
    return parsed && typeof parsed === "object" ? parsed as Record<string, number> : {};
  } catch {
    return {};
  }
}

function writeCache(cache: Record<string, number>) {
  try {
    const entries = Object.entries(cache).slice(-1500);
    localStorage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch { /* sin almacenamiento: se vuelve a consultar la próxima vez */ }
}

export function releaseYearFromDate(date: string | undefined | null): number | null {
  const year = Number(String(date ?? "").slice(0, 4));
  return Number.isInteger(year) && year >= 1900 ? year : null;
}

/** Años de lanzamiento de las canciones (por `track.key`); se completa en segundo plano. */
export function useReleaseYears(tracks: readonly Track[]): Map<string, number> {
  const ids = useMemo(
    () => Array.from(new Set(tracks.flatMap((track) => track.spotifyId ? [track.spotifyId] : []))).slice(0, MAX_LOOKUPS),
    [tracks],
  );
  const idKey = ids.join(",");
  const [years, setYears] = useState<Record<string, number>>({});

  useEffect(() => {
    if (!idKey) return;
    let active = true;
    const cache = readCache();
    const known = Object.fromEntries(idKey.split(",").flatMap((id) => cache[id] ? [[id, cache[id]]] : []));
    queueMicrotask(() => { if (active) setYears(known); });
    const missing = idKey.split(",").filter((id) => !cache[id]);
    if (missing.length === 0) return () => { active = false; };
    void (async () => {
      const found: Record<string, number> = {};
      for (let index = 0; index < missing.length && active; index += 6) {
        const batch = missing.slice(index, index + 6);
        const results = await Promise.all(batch.map((id) => sp<SpTrack>(`tracks/${id}`).catch(() => null)));
        results.forEach((track, at) => {
          const year = releaseYearFromDate(track?.album?.release_date);
          if (year) found[batch[at]] = year;
        });
      }
      if (!active || Object.keys(found).length === 0) return;
      writeCache({ ...readCache(), ...found });
      setYears((current) => ({ ...current, ...found }));
    })();
    return () => { active = false; };
  }, [idKey]);

  return useMemo(() => {
    const map = new Map<string, number>();
    for (const track of tracks) {
      const year = track.spotifyId ? years[track.spotifyId] : undefined;
      if (year) map.set(track.key, year);
    }
    return map;
  }, [tracks, years]);
}
