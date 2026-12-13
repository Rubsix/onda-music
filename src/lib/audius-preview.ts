const AUDIUS_API_BASE = "https://api.audius.co/v1";
const SEARCH_TIMEOUT_MS = 4_000;
const STREAM_TIMEOUT_MS = 4_000;
const TRACK_CACHE_TTL_MS = 12 * 60 * 60 * 1_000;
const MISS_CACHE_TTL_MS = 5 * 60 * 1_000;
const STREAM_CACHE_TTL_MS = 3 * 60 * 1_000;
const MAX_CACHE_SIZE = 500;
const SEARCH_LIMIT = 15;

const AUDIO_HOST_SUFFIXES = [
  "audius.co",
  "figment.io",
  "staked.cloud",
  "theblueprint.xyz",
  "cultur3stake.com",
  "monophonic.digital",
];

interface AudiusArtist {
  name?: unknown;
  artist_name?: unknown;
}

interface AudiusTrack {
  id?: unknown;
  title?: unknown;
  duration?: unknown;
  is_streamable?: unknown;
  is_available?: unknown;
  is_deleted?: unknown;
  is_delete?: unknown;
  is_stream_gated?: unknown;
  access?: { stream?: unknown } | null;
  user?: { name?: unknown } | null;
  artists?: AudiusArtist[] | null;
}

interface TrackCacheEntry {
  id: string | null;
  at: number;
}

interface StreamCacheEntry {
  url: string;
  at: number;
}

const trackCache = new Map<string, TrackCacheEntry>();
const streamCache = new Map<string, StreamCacheEntry>();

function normalizeName(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function normalizeTitle(value: string): string {
  return normalizeName(value)
    .replace(/\b(?:19|20)\d{2}\s+remaster(?:ed)?\b/g, " ")
    .replace(/\bremaster(?:ed)?\b/g, " ")
    .replace(/\b(?:official audio|official lyrics?|lyrics video|lyric video)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function cacheKey(title: string, artist: string, durationMs?: number | null): string {
  const roundedDuration = Number(durationMs) > 0 ? Math.round(Number(durationMs) / 5_000) : 0;
  return `${normalizeName(artist)}|${normalizeTitle(title)}|${roundedDuration}`;
}

function remember<K, V>(cache: Map<K, V>, key: K, value: V): void {
  if (cache.size >= MAX_CACHE_SIZE) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  cache.set(key, value);
}

function isSafeAudiusStreamUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || (url.port && url.port !== "443") || url.username || url.password) return false;
    const host = url.hostname.toLowerCase();
    return AUDIO_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
  } catch {
    return false;
  }
}

function trackArtists(track: AudiusTrack): string[] {
  const names: string[] = [];
  if (typeof track.user?.name === "string") names.push(track.user.name);
  if (Array.isArray(track.artists)) {
    for (const artist of track.artists) {
      if (typeof artist?.name === "string") names.push(artist.name);
      if (typeof artist?.artist_name === "string") names.push(artist.artist_name);
    }
  }
  return names;
}

function trackMatches(
  track: AudiusTrack,
  title: string,
  artist: string,
  durationMs?: number | null,
): boolean {
  if (
    typeof track.id !== "string" ||
    !/^[A-Za-z0-9_-]{1,64}$/.test(track.id) ||
    typeof track.title !== "string" ||
    track.is_streamable !== true ||
    track.is_available === false ||
    track.is_deleted === true ||
    track.is_delete === true ||
    track.is_stream_gated === true ||
    track.access?.stream === false
  ) {
    return false;
  }

  const wantedTitle = normalizeTitle(title);
  const foundTitle = normalizeTitle(track.title);
  const wantedArtist = normalizeName(artist);
  if (!wantedTitle || !foundTitle || !wantedArtist) return false;
  if (wantedTitle !== foundTitle) return false;
  if (!trackArtists(track).some((name) => normalizeName(name) === wantedArtist)) return false;

  const targetDuration = Number(durationMs);
  const trackDurationMs = Number(track.duration) * 1_000;
  if (targetDuration > 0 && Number.isFinite(trackDurationMs) && trackDurationMs > 0) {
    // Avoid substituting covers, live recordings, or extended edits that share
    // a title and artist but are materially different recordings.
    const tolerance = Math.max(12_000, Math.min(30_000, targetDuration * 0.1));
    if (Math.abs(trackDurationMs - targetDuration) > tolerance) return false;
  }

  return true;
}

async function searchTrackId(
  title: string,
  artist: string,
  durationMs?: number | null,
): Promise<string | null> {
  const key = cacheKey(title, artist, durationMs);
  const cached = trackCache.get(key);
  if (cached) {
    const ttl = cached.id ? TRACK_CACHE_TTL_MS : MISS_CACHE_TTL_MS;
    if (Date.now() - cached.at < ttl) return cached.id;
    trackCache.delete(key);
  }

  const query = new URLSearchParams({
    query: `${artist} ${title}`.slice(0, 240),
    limit: String(SEARCH_LIMIT),
  });

  try {
    const response = await fetch(`${AUDIUS_API_BASE}/tracks/search?${query.toString()}`, {
      headers: { Accept: "application/json", "User-Agent": "ONDA/1.0 (audio preview)" },
      cache: "no-store",
      signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
    });
    if (!response.ok) {
      remember(trackCache, key, { id: null, at: Date.now() });
      return null;
    }

    const payload = (await response.json()) as { data?: unknown };
    if (!Array.isArray(payload?.data)) {
      remember(trackCache, key, { id: null, at: Date.now() });
      return null;
    }

    const matches = (payload.data as AudiusTrack[])
      .filter((track) => track && typeof track === "object")
      .filter((track) => trackMatches(track, title, artist, durationMs))
      .sort((a, b) => {
        const target = Number(durationMs);
        const durationA = Number(a.duration) * 1_000;
        const durationB = Number(b.duration) * 1_000;
        if (target > 0 && Number.isFinite(durationA) && Number.isFinite(durationB)) {
          return Math.abs(durationA - target) - Math.abs(durationB - target);
        }
        return 0;
      });
    const id = typeof matches[0]?.id === "string" ? matches[0].id : null;
    remember(trackCache, key, { id, at: Date.now() });
    return id;
  } catch {
    remember(trackCache, key, { id: null, at: Date.now() });
    return null;
  }
}

/**
 * Return an Audius-signed stream URL only for an exact title/credited-artist
 * match. The API request explicitly asks Audius for its preview stream; callers
 * should keep the URL server-side and proxy it rather than expose metadata.
 */
export async function resolveAudiusPreviewUrl(
  title: string,
  artist: string,
  durationMs?: number | null,
): Promise<string | null> {
  if (!title.trim() || !artist.trim()) return null;

  const trackId = await searchTrackId(title, artist, durationMs);
  if (!trackId) return null;

  const cached = streamCache.get(trackId);
  if (cached && Date.now() - cached.at < STREAM_CACHE_TTL_MS) return cached.url;
  if (cached) streamCache.delete(trackId);

  const query = new URLSearchParams({
    preview: "true",
    no_redirect: "true",
    skip_play_count: "true",
  });
  try {
    const response = await fetch(
      `${AUDIUS_API_BASE}/tracks/${encodeURIComponent(trackId)}/stream?${query.toString()}`,
      {
        headers: { Accept: "application/json", "User-Agent": "ONDA/1.0 (audio preview)" },
        cache: "no-store",
        signal: AbortSignal.timeout(STREAM_TIMEOUT_MS),
      },
    );
    if (!response.ok) return null;
    const payload = (await response.json()) as { data?: unknown };
    if (!isSafeAudiusStreamUrl(payload?.data)) return null;
    remember(streamCache, trackId, { url: payload.data, at: Date.now() });
    return payload.data;
  } catch {
    return null;
  }
}

/** Exported for the media proxy to validate the provider's signed URL/redirects. */
export function isAllowedAudiusStreamUrl(value: string): boolean {
  return isSafeAudiusStreamUrl(value);
}
