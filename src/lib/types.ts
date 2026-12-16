/* ------------------------------------------------------------------ */
/*  Tipos de la Web API de Spotify (tolerantes a los cambios de 2026) */
/* ------------------------------------------------------------------ */

export interface SpImage {
  url: string;
  width?: number | null;
  height?: number | null;
}

export interface SpUser {
  id: string;
  display_name: string | null;
  images?: SpImage[];
  product?: string; // eliminado en modo desarrollo desde 2026
}

export interface SpArtistLite {
  id: string | null;
  name: string;
  uri?: string;
}

export interface SpArtist extends SpArtistLite {
  id: string;
  uri: string;
  images?: SpImage[];
  genres?: string[];
  followers?: { href?: string | null; total?: number };
}

export interface SpAlbumLite {
  id: string | null;
  name: string;
  uri?: string;
  images?: SpImage[];
  artists?: SpArtistLite[];
  release_date?: string;
  album_type?: string;
  total_tracks?: number;
}

export interface SpTrack {
  id: string | null;
  name: string;
  uri: string;
  type?: string;
  duration_ms: number;
  explicit?: boolean;
  is_local?: boolean;
  artists: SpArtistLite[];
  album?: SpAlbumLite;
}

export interface SpPlaylist {
  id: string;
  name: string;
  uri: string;
  description?: string | null;
  images?: SpImage[] | null;
  owner?: { id: string; display_name?: string | null };
  collaborative?: boolean;
  // `tracks` fue renombrado a `items` en febrero de 2026
  tracks?: { total: number } | null;
  items?: { total?: number } | null;
}

export interface Paging<T> {
  items: T[];
  total: number;
  limit: number;
  offset?: number;
  next: string | null;
}

export interface SearchResults {
  tracks?: Paging<SpTrack>;
  artists?: Paging<SpArtist>;
  albums?: Paging<SpAlbumLite>;
  playlists?: Paging<SpPlaylist>;
}

/* ------------------------------------------------------------------ */
/*  Pista interna que maneja el reproductor                            */
/* ------------------------------------------------------------------ */

/**
 * Modos de reproducción / ordenamiento de la cola (sin crear playlists aparte):
 * - "off": orden secuencial original
 * - "shuffle": aleatorio perceptual (mezcla nueva, sin repetir pistas y espacia artistas/álbumes)
 * - "smart": aleatorio inteligente (cada 2 canciones de la lista inyecta 1 recomendación con brillo)
 * - "fullrandom": aleatorio total (agarra canciones al azar de todo Spotify continuamente)
 * - "thematic": organiza la lista en bloques temáticos y los reproduce en la cola
 */
export type ShuffleMode = "off" | "shuffle" | "smart" | "fullrandom" | "thematic";

export interface Track {
  /** Clave única: id de Spotify, uri para locales o "yt:<videoId>" */
  key: string;
  spotifyId: string | null;
  uri: string | null;
  title: string;
  artists: { id: string | null; name: string }[];
  album: { id: string | null; name: string } | null;
  image: string | null;
  durationMs: number;
  explicit: boolean;
  /** Si ya conocemos el video de YouTube (p. ej. pistas de radio) */
  videoId?: string;
  /** Fuente de catálogo explícita; las pistas de YouTube no tienen URI de Spotify. */
  source?: "youtube";
  /** Canción recomendada fuera de la playlist original -> activa brillo en el título */
  isRecommended?: boolean;
  /** Etiqueta de origen de la recomendación (p. ej. "Smart Shuffle", "Full Random", "DJ Livi") */
  recommendBadge?: string;
  /** Explicación específica y verificable del motivo de recomendación. */
  recommendationReason?: string;
  /** Bloque temático asignado en Modo Temática o por DJ Livi */
  themeTag?: string;
}

export function normalizeSpotifyImageUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const u = url.trim();
  if (u.startsWith("spotify:mosaic:")) {
    const firstHash = u.slice("spotify:mosaic:".length).split(":")[0];
    return firstHash ? `https://i.scdn.co/image/${firstHash}` : null;
  }
  if (u.startsWith("spotify:image:")) {
    const hash = u.slice("spotify:image:".length).split(":")[0];
    return hash ? `https://i.scdn.co/image/${hash}` : null;
  }
  return u;
}

export function pickImage(
  images: SpImage[] | null | undefined,
  size: "sm" | "md" | "lg" = "md",
): string | null {
  if (!images || images.length === 0) return null;
  const sorted = [...images].sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
  if (size === "sm") return normalizeSpotifyImageUrl(sorted[0].url);
  if (size === "lg") return normalizeSpotifyImageUrl(sorted[sorted.length - 1].url);
  return normalizeSpotifyImageUrl(sorted[Math.min(1, sorted.length - 1)].url);
}

export function toTrack(t: SpTrack, albumFallback?: SpAlbumLite): Track {
  const album = t.album ?? albumFallback;
  return {
    key: t.id ?? t.uri,
    spotifyId: t.id,
    uri: t.uri,
    title: t.name,
    artists: (t.artists ?? []).map((a) => ({ id: a.id ?? null, name: a.name })),
    album: album ? { id: album.id ?? null, name: album.name } : null,
    image: pickImage(album?.images, "md"),
    durationMs: t.duration_ms ?? 0,
    explicit: Boolean(t.explicit),
  };
}

export function artistLine(t: Track): string {
  return t.artists.map((a) => a.name).join(", ");
}

export function playlistCount(p: SpPlaylist): number {
  return p.items?.total ?? p.tracks?.total ?? 0;
}

/* ------------------------------------------------------------------ */
/*  Navegación interna                                                 */
/* ------------------------------------------------------------------ */

export type View =
  | { type: "home" }
  | { type: "search" }
  | { type: "history" }
  | { type: "notifications" }
  | { type: "liked" }
  | { type: "dj" }
  | { type: "queue" }
  | { type: "taste" }
  | { type: "settings" }
  | { type: "playlist"; id: string }
  | { type: "album"; id: string }
  | { type: "artist"; id: string }
  | { type: "mix"; title: string; artists: string[]; image: string | null }
  | { type: "offline" }
  | { type: "djmix" }
  | { type: "explore" }
  | { type: "trash" }
  | { type: "buzon" }
  | { type: "lab" };

export function viewKey(v: View): string {
  switch (v.type) {
    case "playlist":
    case "album":
    case "artist":
      return `${v.type}-${v.id}`;
    case "mix":
      return `mix-${v.title}`;
    default:
      return v.type;
  }
}
