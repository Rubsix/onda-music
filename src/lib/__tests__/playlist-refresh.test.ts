import { describe, expect, it } from "vitest";
import {
  createPlaylistAutoRefresh,
  isPlaylistRefreshDue,
  nextRefreshRetryAt,
  normalizeRefreshIntervalDays,
} from "@/lib/playlist-refresh";

const DAY_MS = 24 * 60 * 60 * 1_000;

describe("recurring playlist refresh schedule", () => {
  it("sets the requested interval from the most recent refresh", () => {
    const now = Date.parse("2026-10-01T12:00:00.000Z");
    const schedule = createPlaylistAutoRefresh(10, 100, now);

    expect(schedule.intervalDays).toBe(10);
    expect(schedule.trackLimit).toBe(100);
    expect(schedule.lastRefreshedAt).toBe(new Date(now).toISOString());
    expect(schedule.nextRefreshAt).toBe(new Date(now + 10 * DAY_MS).toISOString());
  });

  it("does not run until the date is due and supports a retry date", () => {
    const now = Date.parse("2026-10-01T00:00:00.000Z");
    const schedule = createPlaylistAutoRefresh(2, 50, now);
    expect(isPlaylistRefreshDue(schedule, now + DAY_MS)).toBe(false);
    expect(isPlaylistRefreshDue(schedule, now + 2 * DAY_MS)).toBe(true);
    expect(isPlaylistRefreshDue({ ...schedule, retryAt: nextRefreshRetryAt(now) }, now + DAY_MS)).toBe(true);
  });

  it("clamps recurrence and track counts to supported bounds", () => {
    expect(normalizeRefreshIntervalDays(0)).toBe(1);
    expect(normalizeRefreshIntervalDays(500)).toBe(365);
    const schedule = createPlaylistAutoRefresh(500, 250, 0);
    expect(schedule.intervalDays).toBe(365);
    expect(schedule.trackLimit).toBe(100);
  });

  it("keeps a refreshable source without enabling a recurrence", () => {
    const schedule = createPlaylistAutoRefresh(null, 40, 0);
    expect(schedule.source).toBe("spotify-top-tracks");
    expect(schedule.intervalDays).toBeNull();
    expect(schedule.nextRefreshAt).toBeNull();
    expect(isPlaylistRefreshDue(schedule, DAY_MS * 1_000)).toBe(false);
  });

  it("stores a DJ request so the same natural-language selection can be repeated", () => {
    const schedule = createPlaylistAutoRefresh(7, 24, 0, "dj-request", "rock para entrenar");
    expect(schedule).toMatchObject({
      source: "dj-request",
      prompt: "rock para entrenar",
      intervalDays: 7,
      trackLimit: 24,
    });
  });
});
