import { beforeEach, describe, expect, it } from "vitest";
import type { ListeningArchiveSnapshot } from "@/lib/listening-archive";
import type { Track } from "@/lib/types";
import {
  buildAnnualWrappedStats,
  isAnnualWrappedAvailable,
  markAnnualWrappedSeen,
  shouldAutoShowAnnualWrapped,
} from "@/lib/annual-wrapped";

function track(key: string, title: string, artist: string, durationMs: number): Track {
  return {
    key,
    title,
    artists: [{ id: `artist-${artist.toLowerCase()}`, name: artist }],
    album: { id: `album-${artist.toLowerCase()}`, name: `${artist} Collection` },
    image: null,
    durationMs,
    explicit: false,
    spotifyId: key,
    uri: `spotify:track:${key}`,
  };
}

const songA = track("song-a", "Luz de enero", "Luz", 60_000);
const songB = track("song-b", "Camino", "Mar", 120_000);
const songC = track("song-c", "Vuelve", "Luz", 180_000);

const archive: ListeningArchiveSnapshot = {
  days: [
    { date: "2025-12-31", plays: 99 },
    { date: "2026-01-02", plays: 4 },
    { date: "2026-12-30", plays: 7 },
    { date: "2027-01-01", plays: 88 },
  ],
  months: [
    {
      month: "2025-12",
      plays: 99,
      tracks: [{ track: songA, plays: 99 }],
      sourcePlays: { spotify: 99, youtube: 0 },
      sourceStatsComplete: true,
      trackListComplete: true,
    },
    {
      month: "2026-01",
      plays: 4,
      tracks: [{ track: songA, plays: 2 }, { track: songB, plays: 2 }],
      sourcePlays: { spotify: 4, youtube: 0 },
      sourceStatsComplete: true,
      trackListComplete: true,
    },
    {
      month: "2026-12",
      plays: 5,
      tracks: [{ track: songA, plays: 3 }, { track: songC, plays: 2 }],
      sourcePlays: { spotify: 3, youtube: 2 },
      sourceStatsComplete: true,
      trackListComplete: true,
    },
    {
      month: "2027-01",
      plays: 88,
      tracks: [{ track: songB, plays: 88 }],
      sourcePlays: { spotify: 88, youtube: 0 },
      sourceStatsComplete: true,
      trackListComplete: true,
    },
  ],
};

describe("Wrapped anual", () => {
  beforeEach(() => localStorage.clear());

  it("is available only on December 31 in the local calendar", () => {
    expect(isAnnualWrappedAvailable(new Date(2026, 11, 30, 23, 59))).toBe(false);
    expect(isAnnualWrappedAvailable(new Date(2026, 11, 31, 0, 0))).toBe(true);
    expect(isAnnualWrappedAvailable(new Date(2026, 11, 31, 23, 59))).toBe(true);
    expect(isAnnualWrappedAvailable(new Date(2027, 0, 1, 0, 0))).toBe(false);
  });

  it("aggregates every archived month in the year, merging repeated tracks and excluding adjacent years", () => {
    const stats = buildAnnualWrappedStats(archive, 2026);

    expect(stats).not.toBeNull();
    expect(stats).toMatchObject({
      year: 2026,
      totalPlays: 9,
      totalMinutes: 15,
      uniqueTracks: 3,
      uniqueArtists: 2,
      activeDays: 2,
      activeMonths: 2,
      bestDay: { date: "2026-12-30", plays: 7 },
      bestMonth: { month: "2026-12", plays: 5 },
      sourcePlays: { spotify: 7, youtube: 2 },
      trackListComplete: true,
      sourceStatsComplete: true,
    });
    expect(stats?.monthBreakdown).toHaveLength(12);
    expect(stats?.monthBreakdown[0]).toMatchObject({ month: "2026-01", plays: 4 });
    expect(stats?.monthBreakdown[5]).toMatchObject({ month: "2026-06", plays: 0 });
    expect(stats?.monthBreakdown[11]).toMatchObject({ month: "2026-12", plays: 5 });
    expect(stats?.topTracks[0]).toMatchObject({ track: { key: "song-a" }, plays: 5 });
    expect(stats?.topArtists[0]).toMatchObject({ name: "Luz", plays: 7, topTrack: { key: "song-a" } });
    expect(stats?.topAlbums[0]).toMatchObject({ name: "Luz Collection", plays: 7, topTrack: { key: "song-a" } });
    expect(stats?.queueTracks.map((item) => item.key)).toEqual(["song-a", "song-b", "song-c"]);
  });

  it("estimates time for plays whose legacy archive no longer has track-level detail", () => {
    const partialArchive: ListeningArchiveSnapshot = {
      days: [{ date: "2026-04-05", plays: 10 }],
      months: [{
        month: "2026-04",
        plays: 10,
        tracks: [{ track: songB, plays: 2 }],
        trackListComplete: false,
        sourcePlays: { spotify: 10, youtube: 0 },
        sourceStatsComplete: false,
      }],
    };

    expect(buildAnnualWrappedStats(partialArchive, 2026)).toMatchObject({
      totalPlays: 10,
      totalMinutes: 32,
      uniqueTracks: 1,
      trackListComplete: false,
      sourceStatsComplete: false,
    });
  });

  it("auto-presents only once on December 31 and only if that year's archive has data", () => {
    const dec31 = new Date(2026, 11, 31, 12);
    expect(shouldAutoShowAnnualWrapped(archive, new Date(2026, 11, 30, 23, 59))).toBeNull();
    expect(shouldAutoShowAnnualWrapped({ days: [], months: [] }, dec31)).toBeNull();
    expect(shouldAutoShowAnnualWrapped(archive, dec31)?.year).toBe(2026);

    markAnnualWrappedSeen(2026);
    expect(shouldAutoShowAnnualWrapped(archive, dec31)).toBeNull();
    expect(shouldAutoShowAnnualWrapped(archive, new Date(2027, 11, 31, 12))?.year).toBe(2027);
  });
});
