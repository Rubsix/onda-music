/**
 * Ajustes de una selección de DJ Livi («más tranquilo», «solo descubrimientos»…)
 * aplicados en el servidor sobre la selección ya generada: la petición original
 * se entiende igual que siempre y solo se cambia el resultado.
 */

import type { Track } from "@/lib/types";

export const DJ_REFINEMENT_IDS = ["calmer", "upbeat", "new", "older", "recent", "artist"] as const;
export type DjRefinement = (typeof DJ_REFINEMENT_IDS)[number];

export function isDjRefinement(value: unknown): value is DjRefinement {
  return typeof value === "string" && (DJ_REFINEMENT_IDS as readonly string[]).includes(value);
}

/** Búsquedas que aportan canciones del estilo pedido, a partir de los artistas de la selección. */
export function refinementQueries(refinement: DjRefinement, artists: readonly string[], focusArtist?: string): string[] {
  const top = artists.slice(0, 3);
  switch (refinement) {
    case "calmer": return top.map((artist) => `${artist} acoustic`).concat(["chill acoustic", "soft pop calm"]);
    case "upbeat": return top.map((artist) => `${artist} remix`).concat(["upbeat dance hits", "party hits"]);
    case "older": return top.map((artist) => `${artist} greatest hits`).concat(["throwback hits 2000s", "90s hits"]);
    case "recent": return top.map((artist) => `${artist} 2025`).concat(["new music friday", "nuevos lanzamientos"]);
    case "artist": return focusArtist ? [focusArtist, `${focusArtist} hits`, `${focusArtist} feat`] : [];
    case "new": return [];
  }
}

export function songSig(track: Track): string {
  return `${track.title.toLowerCase().replace(/\(.*?\)|\[.*?\]/g, "").replace(/\s+-\s+.*$/, "").trim()}|${(track.artists[0]?.name ?? "").toLowerCase().trim()}`;
}

/**
 * Mezcla la selección base con las canciones nuevas del ajuste: las del ajuste
 * van primero (alternadas con la base para no perder la petición), sin repetir
 * y, en «solo descubrimientos», sin nada que ya sea favorito.
 */
export function applyRefinement(
  refinement: DjRefinement,
  base: readonly Track[],
  extra: readonly Track[],
  favorites: readonly Track[],
  size: number,
  focusArtist?: string,
): Track[] {
  const favoriteSigs = new Set(favorites.map(songSig));
  const seen = new Set<string>();
  const accept = (track: Track) => {
    const sig = songSig(track);
    if (seen.has(sig)) return false;
    if (refinement === "new" && favoriteSigs.has(sig)) return false;
    seen.add(sig);
    return true;
  };
  if (refinement === "new") return base.filter(accept).slice(0, size);
  const focus = focusArtist?.toLowerCase().trim();
  const preferred = refinement === "artist" && focus
    ? [...extra, ...base].filter((track) => track.artists.some((artist) => artist.name.toLowerCase().trim() === focus))
    : [...extra];
  const out: Track[] = [];
  const rest = [...base];
  // 2 del ajuste por cada 1 de la base.
  while (out.length < size && (preferred.length > 0 || rest.length > 0)) {
    for (let i = 0; i < 2 && preferred.length > 0 && out.length < size; i++) {
      const track = preferred.shift()!;
      if (accept(track)) out.push(track);
    }
    while (rest.length > 0 && out.length < size) {
      const track = rest.shift()!;
      if (accept(track)) { out.push(track); break; }
    }
  }
  return out;
}

export const REFINEMENT_LABELS: Record<DjRefinement, string> = {
  calmer: "más tranquila",
  upbeat: "más movida",
  new: "solo con descubrimientos",
  older: "con más clásicos",
  recent: "con lo más reciente",
  artist: "con más de tu artista",
};
