export interface MailLyricsLine {
  /** Absolute timestamp from an LRC lyric, or null for plain lyrics. */
  startMs: number | null;
  words: string;
}

export interface MailLyrics {
  synced: boolean;
  lines: MailLyricsLine[];
}

interface LyricsRecord {
  trackName?: unknown;
  artistName?: unknown;
  duration?: unknown;
  plainLyrics?: unknown;
  syncedLyrics?: unknown;
}

const LRCLIB_URL = "https://lrclib.net/api/search";
const REQUEST_TIMEOUT_MS = 3_500;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const EMPTY_CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_SIZE = 300;
const MAX_LYRICS_LINES = 100;
const MAX_LINE_LENGTH = 320;

const cache = new Map<string, { at: number; value: MailLyrics | null }>();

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

function cleanLine(value: string): string {
  return value
    .replace(/\u0000/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_LINE_LENGTH);
}

/** Parse common LRC timestamps (including several timestamps on one line). */
export function parseSyncedMailLyrics(value: string): MailLyricsLine[] {
  const lines: MailLyricsLine[] = [];
  const timestampPattern = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;

  for (const raw of value.split(/\r?\n/)) {
    const timestamps = [...raw.matchAll(timestampPattern)];
    if (!timestamps.length) continue;
    const words = cleanLine(raw.replace(timestampPattern, ""));
    if (!words || /^\[[a-z ]+\]$/i.test(words)) continue;

    for (const match of timestamps) {
      const minutes = Number(match[1]);
      const seconds = Number(match[2]);
      const fraction = (match[3] ?? "").padEnd(3, "0").slice(0, 3);
      const milliseconds = minutes * 60_000 + seconds * 1_000 + Number(fraction || 0);
      if (Number.isFinite(milliseconds)) lines.push({ startMs: milliseconds, words });
    }
  }

  return lines
    .sort((a, b) => (a.startMs ?? 0) - (b.startMs ?? 0))
    .slice(0, MAX_LYRICS_LINES);
}

function lyricsFromRecord(record: LyricsRecord): MailLyrics | null {
  if (typeof record.syncedLyrics === "string") {
    const syncedLines = parseSyncedMailLyrics(record.syncedLyrics);
    if (syncedLines.length > 0) return { synced: true, lines: syncedLines };
  }

  if (typeof record.plainLyrics !== "string") return null;
  const plainLines = record.plainLyrics
    .split(/\r?\n/)
    .map(cleanLine)
    .filter(Boolean)
    .slice(0, MAX_LYRICS_LINES)
    .map((words) => ({ startMs: null, words }));
  return plainLines.length > 0 ? { synced: false, lines: plainLines } : null;
}

function recordMatches(record: LyricsRecord, title: string, artist: string): boolean {
  if (typeof record.trackName !== "string" || typeof record.artistName !== "string") return false;
  const wantedTitle = normalizeName(title);
  const foundTitle = normalizeName(record.trackName);
  const wantedArtist = normalizeName(artist);
  const foundArtist = normalizeName(record.artistName);
  if (!wantedTitle || !foundTitle || !wantedArtist || !foundArtist) return false;

  // LRCLIB search is fuzzy; only show lyrics when both track and main artist
  // are an exact match (or one title adds a version/remaster suffix).
  const titleMatches =
    wantedTitle === foundTitle ||
    wantedTitle.startsWith(`${foundTitle} `) ||
    foundTitle.startsWith(`${wantedTitle} `);
  const artistMatches =
    wantedArtist === foundArtist ||
    wantedArtist.startsWith(`${foundArtist} `) ||
    foundArtist.startsWith(`${wantedArtist} `);
  return titleMatches && artistMatches;
}

function cacheKey(title: string, artist: string): string {
  return `${normalizeName(artist)}|${normalizeName(title)}`;
}

function remember(key: string, value: MailLyrics | null): void {
  if (cache.size >= MAX_CACHE_SIZE) {
    const oldest = [...cache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (oldest) cache.delete(oldest[0]);
  }
  cache.set(key, { at: Date.now(), value });
}

/**
 * Best-effort lookup for the public song mailbox. It returns only lyric lines,
 * never the matched title or artist, and never stores the audio sample.
 */
export async function lookupMailLyrics(
  title: string,
  artist: string,
  durationMs?: number | null,
): Promise<MailLyrics | null> {
  const key = cacheKey(title, artist);
  const hit = cache.get(key);
  if (hit) {
    const ttl = hit.value ? CACHE_TTL_MS : EMPTY_CACHE_TTL_MS;
    if (Date.now() - hit.at < ttl) return hit.value;
    cache.delete(key);
  }

  const query = new URLSearchParams({ q: `${artist} ${title}`.slice(0, 240) });
  try {
    const response = await fetch(`${LRCLIB_URL}?${query.toString()}`, {
      headers: {
        Accept: "application/json",
        "User-Agent": "ONDA/1.0 (public song mailbox)",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      remember(key, null);
      return null;
    }

    const payload = (await response.json()) as unknown;
    if (!Array.isArray(payload)) {
      remember(key, null);
      return null;
    }

    const records = payload.filter(
      (item): item is LyricsRecord => item !== null && typeof item === "object",
    );
    const match = records
      .filter((item) => recordMatches(item, title, artist))
      .sort((a, b) => {
        const target = Number(durationMs) > 0 ? Number(durationMs) / 1000 : 0;
        const da = Number(a.duration);
        const db = Number(b.duration);
        if (target > 0 && Number.isFinite(da) && Number.isFinite(db)) {
          return Math.abs(da - target) - Math.abs(db - target);
        }
        return 0;
      })[0];
    const lyrics = match ? lyricsFromRecord(match) : null;
    remember(key, lyrics);
    return lyrics;
  } catch {
    remember(key, null);
    return null;
  }
}
