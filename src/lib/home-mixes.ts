/**
 * Mixes de Inicio al estilo de Spotify: por género, por década, por momento
 * y de tus artistas. Cada mix se arma al tocarlo (motor de DJ Livi o radio de
 * artistas) y se guarda unas horas para que no cambie a cada rato.
 */

export type HomeMixKind = "genre" | "decade" | "mood" | "artist";

export interface HomeMix {
  id: string;
  kind: HomeMixKind;
  title: string;
  subtitle: string;
  /** Petición para el motor de DJ Livi (géneros, décadas y momentos). */
  prompt?: string;
  /** Mix de artista: semilla para la radio de artistas. */
  artists?: string[];
  /** Colores del degradado de la portada. */
  colors: [string, string];
}

const GENRES: Omit<HomeMix, "kind">[] = [
  { id: "reggaeton", title: "Mix Reguetón", subtitle: "Perreo y clásicos del género", prompt: "reguetón", colors: ["#f59e0b", "#b45309"] },
  { id: "pop", title: "Mix Pop", subtitle: "Éxitos pop para cantar", prompt: "pop", colors: ["#ec4899", "#7c3aed"] },
  { id: "rock", title: "Mix Rock", subtitle: "Guitarras y himnos", prompt: "rock", colors: ["#ef4444", "#1f2937"] },
  { id: "hiphop", title: "Mix Hip Hop", subtitle: "Rap y trap", prompt: "hip hop", colors: ["#a3e635", "#166534"] },
  { id: "electronica", title: "Mix Electrónica", subtitle: "House, EDM y más", prompt: "música electrónica", colors: ["#22d3ee", "#1e3a8a"] },
  { id: "indie", title: "Mix Indie", subtitle: "Indie y alternativo", prompt: "indie", colors: ["#fb7185", "#4c1d95"] },
  { id: "salsa", title: "Mix Tropical", subtitle: "Salsa, bachata y merengue", prompt: "salsa y bachata", colors: ["#f97316", "#be123c"] },
  { id: "rnb", title: "Mix R&B", subtitle: "Soul y R&B", prompt: "r&b", colors: ["#c084fc", "#312e81"] },
];

const DECADES: Omit<HomeMix, "kind">[] = [
  { id: "80s", title: "Mix de los 80", subtitle: "Lo mejor de los 80", prompt: "música de los 80", colors: ["#f472b6", "#1d4ed8"] },
  { id: "90s", title: "Mix de los 90", subtitle: "Clásicos noventeros", prompt: "música de los 90", colors: ["#facc15", "#9333ea"] },
  { id: "2000s", title: "Mix de los 2000", subtitle: "Los 2000 de vuelta", prompt: "música de los 2000", colors: ["#34d399", "#0f766e"] },
  { id: "2010s", title: "Mix de los 2010", subtitle: "Éxitos de la década", prompt: "música de los 2010", colors: ["#60a5fa", "#4338ca"] },
];

const MOODS: Omit<HomeMix, "kind">[] = [
  { id: "chill", title: "Mix Chill", subtitle: "Para bajar las revoluciones", prompt: "música chill relajante", colors: ["#5eead4", "#0e7490"] },
  { id: "fiesta", title: "Mix Fiesta", subtitle: "Para subir el ánimo", prompt: "música de fiesta", colors: ["#fb923c", "#db2777"] },
  { id: "entrenar", title: "Mix Entrenar", subtitle: "Energía para el gym", prompt: "música para entrenar", colors: ["#f87171", "#7f1d1d"] },
  { id: "enfoque", title: "Mix Enfoque", subtitle: "Para concentrarte", prompt: "música para concentrarse y estudiar", colors: ["#a5b4fc", "#1e293b"] },
  { id: "triste", title: "Mix Triste", subtitle: "Para los días grises", prompt: "canciones tristes", colors: ["#93c5fd", "#334155"] },
  { id: "romantico", title: "Mix Romántico", subtitle: "Canciones de amor", prompt: "canciones románticas", colors: ["#fda4af", "#9f1239"] },
];

const ARTIST_COLORS: [string, string][] = [["#10b981", "#064e3b"], ["#8b5cf6", "#2e1065"], ["#f59e0b", "#78350f"], ["#06b6d4", "#164e63"], ["#ec4899", "#831843"]];

/** Rotación diaria estable: cada día cambia el orden, pero no al recargar. */
export function rotate<T>(items: readonly T[], day: number): T[] {
  if (items.length === 0) return [];
  const shift = ((day % items.length) + items.length) % items.length;
  return [...items.slice(shift), ...items.slice(0, shift)];
}

export function dayNumber(now = new Date()): number {
  return Math.floor((now.getTime() - now.getTimezoneOffset() * 60_000) / 86_400_000);
}

export interface HomeMixShelves {
  artists: HomeMix[];
  genres: HomeMix[];
  decades: HomeMix[];
  moods: HomeMix[];
}

export function homeMixShelves(topArtists: readonly string[], now = new Date()): HomeMixShelves {
  const day = dayNumber(now);
  const artists = topArtists
    .filter((name, i, all) => name && all.indexOf(name) === i)
    .slice(0, 5)
    .map((name, i): HomeMix => ({
      id: `artist-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      kind: "artist",
      title: `Mix de ${name}`,
      subtitle: `${name} y artistas parecidos`,
      artists: [name],
      colors: ARTIST_COLORS[i % ARTIST_COLORS.length],
    }));
  return {
    artists,
    genres: rotate(GENRES, day).map((m) => ({ ...m, kind: "genre" })),
    decades: DECADES.map((m) => ({ ...m, kind: "decade" })),
    moods: rotate(MOODS, day).map((m) => ({ ...m, kind: "mood" })),
  };
}

export const MIX_CACHE_MS = 6 * 60 * 60 * 1000;

export function mixContextId(mix: Pick<HomeMix, "id">): string {
  return `mix:${mix.id}`;
}
