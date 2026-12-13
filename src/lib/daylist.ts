"use client";

/**
 * Daylist al estilo Spotify: una playlist que cambia de nombre y contenido según
 * el momento del día, hecha con lo que TÚ sueles escuchar a esa hora (tu
 * historial), más descubrimientos de esos mismos artistas.
 */

import type { ListeningEntry } from "@/lib/listening-history";
import type { Track } from "@/lib/types";

export interface DaySlot {
  id: string;
  weekday: string;
  part: string;
  mood: string;
  /** Horas que cubre [desde, hasta). */
  from: number;
  to: number;
}

const PARTS: { from: number; to: number; part: string; mood: string }[] = [
  { from: 0, to: 5, part: "de madrugada", mood: "insomne" },
  { from: 5, to: 9, part: "temprano", mood: "para despertar" },
  { from: 9, to: 12, part: "por la mañana", mood: "con energía" },
  { from: 12, to: 15, part: "al mediodía", mood: "sin prisa" },
  { from: 15, to: 18, part: "por la tarde", mood: "chill" },
  { from: 18, to: 21, part: "al atardecer", mood: "dorado" },
  { from: 21, to: 24, part: "por la noche", mood: "nocturno" },
];
const WEEKDAYS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

export function daySlot(date: Date): DaySlot {
  const hour = date.getHours();
  const part = PARTS.find((p) => hour >= p.from && hour < p.to) ?? PARTS[0]!;
  const weekday = WEEKDAYS[date.getDay()]!;
  return { id: `${date.getDay()}-${part.from}`, weekday, part: part.part, mood: part.mood, from: part.from, to: part.to };
}

/** Cuándo cambia la daylist (inicio de la siguiente franja). */
export function nextSlotChange(date: Date): Date {
  const slot = daySlot(date);
  const next = new Date(date);
  next.setHours(slot.to % 24, 0, 0, 0);
  if (slot.to >= 24) next.setDate(next.getDate() + 1);
  return next;
}

const WINDOW_DAYS = 60;

/**
 * Lo que escuchas en esta franja: canciones y artistas puntuados por cuántas
 * veces sonaron a esta hora (más si fue el mismo día de la semana).
 */
export function slotFavorites(history: ListeningEntry[], now: Date): { tracks: Track[]; artists: string[] } {
  const slot = daySlot(now);
  const since = now.getTime() - WINDOW_DAYS * 24 * 60 * 60 * 1000;
  const trackScore = new Map<string, { track: Track; score: number }>();
  const artistScore = new Map<string, number>();
  for (const entry of history) {
    if (entry.playedAt < since) continue;
    const at = new Date(entry.playedAt);
    const hour = at.getHours();
    if (hour < slot.from || hour >= slot.to) continue;
    const weight = at.getDay() === now.getDay() ? 1.5 : 1;
    const current = trackScore.get(entry.track.key);
    trackScore.set(entry.track.key, { track: entry.track, score: (current?.score ?? 0) + weight });
    for (const a of entry.track.artists) artistScore.set(a.name, (artistScore.get(a.name) ?? 0) + weight);
  }
  const tracks = [...trackScore.values()].sort((a, b) => b.score - a.score).map((t) => t.track);
  const artists = [...artistScore.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  return { tracks, artists };
}

/** «lunes por la noche · nocturno con Feid». */
export function daylistTitle(slot: DaySlot, topArtist: string | undefined): string {
  return `${slot.weekday} ${slot.part} · ${slot.mood}${topArtist ? ` con ${topArtist}` : ""}`;
}

/**
 * Mezcla final: 2 de tus canciones de esta hora por cada descubrimiento, sin
 * repetidos. Pura: se prueba sin red.
 */
export function interleaveDaylist(favorites: Track[], discoveries: Track[], limit = 40): Track[] {
  const out: Track[] = [];
  const seen = new Set<string>();
  const push = (t: Track | undefined) => {
    if (!t || seen.has(t.key) || out.length >= limit) return;
    seen.add(t.key);
    out.push(t);
  };
  let f = 0, d = 0;
  while (out.length < limit && (f < favorites.length || d < discoveries.length)) {
    push(favorites[f++]);
    push(favorites[f++]);
    push(discoveries[d++] ? { ...discoveries[d - 1]!, isRecommended: true, recommendBadge: "Daylist" } : undefined);
  }
  return out;
}
