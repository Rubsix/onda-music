"use client";

import type { Track } from "@/lib/types";

/**
 * Cápsula del tiempo: una canción y un mensaje para tu yo del futuro. Queda sellada hasta
 * la fecha elegida y se guarda solo en este dispositivo.
 */
export interface TimeCapsule {
  id: string;
  track: Track;
  message: string;
  createdAt: number;
  opensAt: number;
  openedAt?: number;
}

const KEY = "onda.lab.capsules";
const DAY = 86_400_000;
export const CAPSULE_WAITS = [
  { id: 7, label: "1 semana" },
  { id: 30, label: "1 mes" },
  { id: 182, label: "6 meses" },
  { id: 365, label: "1 año" },
] as const;

export function loadCapsules(): TimeCapsule[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "[]") as unknown;
    return Array.isArray(raw) ? raw.filter((item): item is TimeCapsule => Boolean(item && typeof item === "object" && "track" in item && "opensAt" in item)) : [];
  } catch {
    return [];
  }
}

export function saveCapsules(capsules: readonly TimeCapsule[]): void {
  try { localStorage.setItem(KEY, JSON.stringify(capsules.slice(-30))); } catch { /* almacenamiento lleno */ }
}

export function sealCapsule(track: Track, message: string, days: number, now = Date.now()): TimeCapsule {
  // Solo lo necesario de la canción: nada de URLs de audio ni datos de la sesión.
  const { key, spotifyId, uri, title, artists, album, image, durationMs, explicit } = track;
  return {
    id: `${now.toString(36)}${Math.random().toString(36).slice(2, 7)}`,
    track: { key, spotifyId, uri, title, artists, album, image, durationMs, explicit },
    message: message.trim().slice(0, 280),
    createdAt: now,
    opensAt: now + Math.max(1, days) * DAY,
  };
}

/** Cápsulas que ya se pueden abrir y aún no se abrieron. */
export function readyCapsules(capsules: readonly TimeCapsule[], now = Date.now()): TimeCapsule[] {
  return capsules.filter((capsule) => capsule.opensAt <= now && !capsule.openedAt);
}

/** «en 3 días», «en 5 meses»… */
export function opensIn(capsule: TimeCapsule, now = Date.now()): string {
  const days = Math.ceil((capsule.opensAt - now) / DAY);
  if (days <= 0) return "lista para abrir";
  if (days === 1) return "mañana";
  if (days < 45) return `en ${days} días`;
  const months = Math.round(days / 30.4);
  return months < 12 ? `en ${months} meses` : "en 1 año";
}
