/**
 * Limpieza y ajuste de las selecciones de DJ Livi: sin YouTube con el modo
 * apagado, sin ocultas/pospuestas/explícitas bloqueadas, sin repetir canciones
 * dentro de la sesión ni respecto a las últimas sesiones.
 */

import { cleanAiTracks } from "@/lib/ai-playlist";
import { isBlocked, type ListeningControls } from "@/lib/listening-controls";
import { songIdentity } from "@/lib/radio-sources";
import type { Track } from "@/lib/types";

export const DJ_CONTEXT = "djlivi:session";
const RECENT_KEY = "onda.dj.recent.v1";
const RECENT_MAX = 200;
/** Si al quitar las repetidas quedan menos, se admiten algunas ya oídas. */
const MIN_FRESH = 12;

export function readRecentDjSongs(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function rememberDjSongs(tracks: readonly Track[]): void {
  const next = [...tracks.map(songIdentity), ...readRecentDjSongs()];
  const unique = Array.from(new Set(next)).slice(0, RECENT_MAX);
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(unique)); } catch { /* sin espacio */ }
}

export function cleanDjTracks(
  tracks: readonly Track[],
  options: { youtubeMode: boolean; controls: ListeningControls; recent: readonly string[]; now?: number },
): Track[] {
  const base = cleanAiTracks(tracks, options.youtubeMode)
    .filter((track) => !isBlocked(options.controls, DJ_CONTEXT, track, options.now));
  const recent = new Set(options.recent);
  const fresh = base.filter((track) => !recent.has(songIdentity(track)));
  if (fresh.length >= MIN_FRESH || fresh.length === base.length) return fresh;
  // Pocas nuevas: completar con las ya oídas, al final.
  return [...fresh, ...base.filter((track) => recent.has(songIdentity(track)))].slice(0, Math.max(MIN_FRESH, fresh.length));
}

export const DJ_REFINEMENTS = [
  { id: "calmer", label: "Más tranquilo", text: "pero más tranquilo y suave" },
  { id: "upbeat", label: "Más movido", text: "pero con más energía y ritmo" },
  { id: "new", label: "Solo descubrimientos", text: "solo canciones que probablemente no conozco, nada de mis favoritas" },
  { id: "older", label: "Más clásicas", text: "con canciones más antiguas, clásicos" },
  { id: "recent", label: "Más recientes", text: "solo lanzamientos recientes" },
] as const;

export type DjRefinementId = (typeof DJ_REFINEMENTS)[number]["id"] | "artist";

/** Rehace la petición original con el ajuste, sin acumular ajustes contradictorios. */
export function refineDjPrompt(basePrompt: string, refinement: DjRefinementId, artist?: string): string {
  const base = basePrompt.replace(/\s*\(ajuste: [^)]*\)\s*$/i, "").trim();
  const text = refinement === "artist"
    ? `con más canciones de ${artist ?? "este artista"} y artistas parecidos`
    : DJ_REFINEMENTS.find((item) => item.id === refinement)?.text ?? "";
  return `${base} (ajuste: ${text})`;
}

/** Artista que más aparece en la selección (para «Más de …»). */
export function dominantArtist(tracks: readonly Track[]): string | null {
  const counts = new Map<string, number>();
  for (const track of tracks) {
    const name = track.artists[0]?.name?.trim();
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestCount = 1;
  for (const [name, count] of counts) if (count > bestCount) { best = name; bestCount = count; }
  return best;
}
