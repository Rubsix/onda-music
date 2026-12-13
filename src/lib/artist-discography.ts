import { sp, spAllFast } from "@/lib/api";
import type { SearchResults, SpAlbumLite } from "@/lib/types";

const SEARCH_PAGE_SIZE = 50;
const MAX_SEARCH_ALBUMS = 1_000;
const ALBUM_GROUPS = new Set(["album", "single", "compilation", "ep"]);

export type ArtistDiscographyFilter = "all" | "album" | "single" | "compilation";
export type ArtistDiscographyOrder = "newest" | "oldest";

function normalize(value: string): string {
  return value.trim().toLocaleLowerCase("es-CO").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

export function albumEditionGroupKey(name: string): string {
  const normalized = normalize(name);
  const base = normalized
    .replace(/taylor['’]?s version/g, " ")
    .replace(/\b(?:super deluxe|deluxe|expanded|anniversary|special|standard|edition|remastered|remaster|bonus tracks|karaoke)\b/g, " ")
    .replace(/\b(?:version|reissue)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
  return base || normalized;
}

export function countAlbumEditions(albums: SpAlbumLite[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const album of uniqueAlbums(albums)) {
    const key = albumEditionGroupKey(album.name);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

function albumMatchesArtist(album: SpAlbumLite, artistId: string, artistName: string): boolean {
  const normalizedName = normalize(artistName);
  return (album.artists ?? []).some((artist) =>
    artist.id === artistId || Boolean(artist.name && normalizedName && normalize(artist.name) === normalizedName),
  );
}

function uniqueAlbums(albums: SpAlbumLite[]): SpAlbumLite[] {
  const unique = new Map<string, SpAlbumLite>();
  for (const album of albums) {
    const key = album.id ?? album.uri ?? `${album.name}|${album.release_date ?? ""}`;
    if (!key || unique.has(key)) continue;
    unique.set(key, album);
  }
  return [...unique.values()].sort((a, b) => {
    const dateA = Date.parse(a.release_date ?? "");
    const dateB = Date.parse(b.release_date ?? "");
    return (Number.isFinite(dateB) ? dateB : 0) - (Number.isFinite(dateA) ? dateA : 0) ||
      a.name.localeCompare(b.name, "es-CO");
  });
}

export function filterAndSortArtistDiscography(
  albums: SpAlbumLite[],
  filter: ArtistDiscographyFilter = "all",
  order: ArtistDiscographyOrder = "newest",
): SpAlbumLite[] {
  const unique = uniqueAlbums(albums);
  const filtered = filter === "all"
    ? unique
    : unique.filter((album) => {
        const type = (album.album_type ?? "album").toLowerCase();
        return filter === "compilation" ? type === "compilation" || type === "ep" : type === filter;
      });
  return filtered.sort((a, b) => {
    const dateA = Date.parse(a.release_date ?? "");
    const dateB = Date.parse(b.release_date ?? "");
    const timestampA = Number.isFinite(dateA) ? dateA : 0;
    const timestampB = Number.isFinite(dateB) ? dateB : 0;
    return (order === "oldest" ? timestampA - timestampB : timestampB - timestampA) ||
      a.name.localeCompare(b.name, "es-CO");
  });
}

function searchPath(query: string, offset: number): string {
  const params = new URLSearchParams({
    q: query,
    limit: String(SEARCH_PAGE_SIZE),
    offset: String(offset),
  });
  return `search?${params.toString()}`;
}

async function searchAlbumPages(query: string): Promise<SpAlbumLite[]> {
  const first = await sp<SearchResults>(searchPath(query, 0));
  const firstPage = first.albums;
  if (!firstPage) return [];

  const albums = [...(firstPage.items ?? [])];
  const total = Math.min(
    MAX_SEARCH_ALBUMS,
    Math.max(firstPage.total ?? 0, albums.length),
  );
  const offsets = Array.from(
    { length: Math.ceil(total / SEARCH_PAGE_SIZE) - 1 },
    (_, index) => (index + 1) * SEARCH_PAGE_SIZE,
  );

  for (let index = 0; index < offsets.length; index += 4) {
    const pages = await Promise.all(offsets.slice(index, index + 4).map((offset) =>
      sp<SearchResults>(searchPath(query, offset)),
    ));
    for (const page of pages) albums.push(...(page.albums?.items ?? []));
  }
  return albums;
}

async function searchArtistAlbums(artistId: string, artistName: string): Promise<SpAlbumLite[]> {
  if (!artistName.trim()) return [];
  const queries = [`artist:${artistName}`, artistName];
  const results = await Promise.allSettled(queries.map(searchAlbumPages));
  const albums = results.flatMap((result) => result.status === "fulfilled" ? result.value : []);
  if (albums.length === 0) {
    const firstFailure = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
    if (firstFailure) throw firstFailure.reason;
  }
  return uniqueAlbums(albums.filter((album) => {
    const type = (album.album_type ?? "").toLowerCase();
    return (!type || ALBUM_GROUPS.has(type)) && albumMatchesArtist(album, artistId, artistName);
  }));
}

/**
 * Loads an artist's paginated REST catalog and supplements it with Spotify's
 * GQL album search. The search matters when the Web API endpoint silently
 * returns only the newest releases (or is unavailable for the current session).
 */
export async function loadArtistDiscography(artistId: string, artistName: string): Promise<SpAlbumLite[]> {
  const [restResult, searchResult] = await Promise.allSettled([
    spAllFast<SpAlbumLite>(
      `artists/${encodeURIComponent(artistId)}/albums?include_groups=album,single,compilation&limit=50&market=from_token`,
      5_000,
      { pageLimit: 50, concurrency: 4 },
    ),
    searchArtistAlbums(artistId, artistName),
  ]);

  if (restResult.status === "rejected" && searchResult.status === "rejected") {
    throw restResult.reason;
  }

  const restAlbums = restResult.status === "fulfilled" ? restResult.value : [];
  const searchAlbums = searchResult.status === "fulfilled" ? searchResult.value : [];
  return uniqueAlbums([...restAlbums, ...searchAlbums]);
}
