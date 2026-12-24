export interface PlaylistAutoRefresh {
  source: "spotify-top-tracks" | "dj-request" | "fusion";
  /** Playlist fusión (Laboratorio): amigos del chat cuyos gustos se combinan. */
  friends?: { id: string; name: string }[];
  /** Saved DJ query used again when a DJ-request playlist is refreshed. */
  prompt?: string;
  /** Null means the playlist can be refreshed but has no recurrence enabled. */
  intervalDays: number | null;
  trackLimit: number;
  lastRefreshedAt: string | null;
  nextRefreshAt: string | null;
  retryAt?: string | null;
  lastError?: string;
}

const DAY_MS = 24 * 60 * 60 * 1_000;

export function normalizeRefreshIntervalDays(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.max(1, Math.min(365, Math.floor(value)));
}

export function createPlaylistAutoRefresh(
  intervalDays: number | null,
  trackLimit: number,
  now = Date.now(),
  source: PlaylistAutoRefresh["source"] = "spotify-top-tracks",
  prompt?: string,
  friends?: { id: string; name: string }[],
): PlaylistAutoRefresh {
  const interval = intervalDays === null ? null : normalizeRefreshIntervalDays(intervalDays);
  const lastRefreshedAt = new Date(now).toISOString();
  return {
    source,
    ...(source === "dj-request" && prompt ? { prompt } : {}),
    ...(source === "fusion" && friends?.length ? { friends: friends.slice(0, 10).map((friend) => ({ id: friend.id, name: friend.name })) } : {}),
    intervalDays: interval,
    trackLimit: Number.isFinite(trackLimit) ? Math.max(1, Math.min(100, Math.floor(trackLimit))) : 1,
    lastRefreshedAt,
    nextRefreshAt: interval === null ? null : new Date(now + interval * DAY_MS).toISOString(),
    retryAt: null,
  };
}

export function isPlaylistRefreshDue(
  refresh: PlaylistAutoRefresh | null | undefined,
  now = Date.now(),
): boolean {
  if (!refresh || refresh.intervalDays === null) return false;
  const dueAt = Date.parse(refresh.retryAt || refresh.nextRefreshAt || "");
  return Number.isFinite(dueAt) && dueAt <= now;
}

export function nextRefreshRetryAt(now = Date.now()): string {
  return new Date(now + DAY_MS).toISOString();
}
