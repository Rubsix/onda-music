import type { Track } from "@/lib/types";

/** Nombre comparable: sin tildes, minúsculas y solo letras/números separados por un espacio. */
export function artistKey(name: string): string {
  return name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}

const words = (name: string) => artistKey(name).split(" ").filter(Boolean);
/** ¿Todas las palabras de `query` están en `name`? */
const containsWords = (name: string, query: string) => {
  const have = words(name);
  const want = words(query);
  return want.length > 0 && have.length > 0 && want.every((word) => have.includes(word));
};

/**
 * Elige, entre los artistas que devolvió la búsqueda, el que corresponde a lo pedido: nombre
 * exacto, luego uno con todas las palabras pedidas (o al revés) y, si ninguno, el primero.
 * El primero que devuelve Spotify no siempre es el pedido.
 */
export function pickArtistMatch<T extends { name?: string }>(items: readonly T[], query: string): T | undefined {
  const wanted = artistKey(query);
  return items.find((item) => artistKey(item.name ?? "") === wanted)
    ?? items.find((item) => containsWords(item.name ?? "", query) || containsWords(query, item.name ?? ""))
    ?? items[0];
}

/**
 * ¿La canción es del artista? Por id cuando se conoce y, si no, por nombre completo. Las
 * colaboraciones cuentan porque el artista figura en los créditos. Antes bastaba con que un
 * nombre contuviera al otro y entraban artistas con nombres parecidos.
 */
export function trackCreditsArtist(track: Pick<Track, "artists">, artistName: string, artistId?: string | null): boolean {
  const wanted = artistKey(artistName);
  return track.artists.some((artist) => {
    if (artistId && artist.id) return artist.id === artistId;
    const credit = artistKey(artist.name);
    if (!credit || !wanted) return false;
    if (credit === wanted) return true;
    // «Bad Bunny» dentro de un crédito conjunto «Bad Bunny & Jhay Cortez», con palabras completas.
    return wanted.length >= 4 && ` ${credit} `.includes(` ${wanted} `);
  });
}

/** Petición del DJ (ya interpretada en el teléfono) que pide solo a unos artistas. */
export interface ArtistOnlyIntent {
  kind: string;
  artists?: string[];
  artist?: string;
  moods?: unknown[];
  genres?: unknown[];
  contexts?: unknown[];
}

/**
 * Artistas a los que se limita una petición: «2 horas de Martin Garrix», «pon a Feid», «lo mejor
 * de Shakira». Vacío cuando la petición admite a otros (mezclas con un ánimo, parecidos…).
 */
export function requestedOnlyArtists(intent: ArtistOnlyIntent): string[] {
  if (intent.kind === "artist_all") return intent.artist ? [intent.artist] : [];
  if (intent.kind === "artist" || intent.kind === "artist_top" || intent.kind === "artists_mix") return intent.artists ?? [];
  if (intent.kind === "hours" && !intent.moods?.length && !intent.genres?.length && !intent.contexts?.length) return intent.artists ?? [];
  return [];
}

/**
 * Deja solo las canciones de los artistas pedidos (o donde colaboran). El teléfono lo aplica a lo
 * que devuelve el servidor, para no depender de que el servidor tenga el filtro al día.
 * `serverNames` son los nombres que resolvió el servidor («martin garix» -> «Martin Garrix»).
 */
export function keepRequestedArtists<T extends Pick<Track, "artists">>(tracks: readonly T[], requested: readonly string[], serverNames: readonly string[] = []): T[] {
  const names = [...new Set([...requested, ...serverNames].map((name) => name.trim()).filter((name) => artistKey(name).length >= 2))];
  if (!names.length) return [...tracks];
  return tracks.filter((track) => names.some((name) => trackCreditsArtist(track, name)));
}
