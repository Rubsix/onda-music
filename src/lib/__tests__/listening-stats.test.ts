import { describe, expect, it } from "vitest";
import { buildListeningActivityStats, buildListeningStats, buildSmartPlaylistIdeas } from "@/lib/listening-stats";
import type { ListeningEntry } from "@/lib/listening-history";
import type { Track } from "@/lib/types";

const track = (key: string, artistId = "artist-a", artistName = "Artist A"): Track => ({
  key,
  spotifyId: key,
  uri: `spotify:track:${key}`,
  title: `Track ${key}`,
  artists: [{ id: artistId, name: artistName }],
  album: { id: "album", name: "Album" },
  image: null,
  durationMs: 180_000,
  explicit: false,
});

const entry = (id: string, item: Track, playedAt: number): ListeningEntry => ({
  id,
  track: item,
  playedAt,
});

describe("estadísticas y playlists inteligentes", () => {
  it("resume reproducciones únicas y artistas más escuchados", () => {
    const first = track("first", "artist-a", "Artista A");
    const second = track("second", "artist-b", "Artista B");
    const stats = buildListeningStats([
      entry("1", first, new Date(2026, 9, 5).getTime()),
      entry("2", first, new Date(2026, 9, 6).getTime()),
      entry("3", second, new Date(2026, 9, 6).getTime()),
    ]);

    expect(stats.totalPlays).toBe(3);
    expect(stats.uniqueTracks).toBe(2);
    expect(stats.uniqueArtists).toBe(2);
    expect(stats.activeDays).toBe(2);
    expect(stats.topTracks[0]).toMatchObject({ track: first, plays: 2 });
    expect(stats.topArtists[0]).toMatchObject({ name: "Artista A", plays: 2 });
    expect(stats.weekdayCounts.reduce((sum, count) => sum + count, 0)).toBe(3);
  });

  it("conserva un ranking más amplio de canciones y artistas", () => {
    const entries = Array.from({ length: 60 }, (_, index) => {
      const item = track(`rank-${index}`, `artist-${index}`, `Artist ${index}`);
      return entry(`rank-entry-${index}`, item, index + 1);
    });
    const stats = buildListeningStats(entries);

    expect(stats.uniqueTracks).toBe(60);
    expect(stats.uniqueArtists).toBe(60);
    expect(stats.topTracks).toHaveLength(50);
    expect(stats.topArtists).toHaveLength(50);
  });

  it("resume rachas y actividad del calendario de escucha", () => {
    expect(buildListeningActivityStats([
      { date: "2026-10-01", plays: 2 },
      { date: "2026-10-02", plays: 1 },
      { date: "2026-10-04", plays: 4 },
    ], "2026-10-05")).toEqual({
      totalPlays: 7,
      activeDays: 3,
      currentStreak: 1,
      longestStreak: 2,
    });
  });

  it("cuenta la racha actual cuando incluye hoy y la reinicia si terminó antes de ayer", () => {
    expect(buildListeningActivityStats([
      { date: "2026-10-04", plays: 1 },
      { date: "2026-10-05", plays: 2 },
    ], "2026-10-05").currentStreak).toBe(2);
    expect(buildListeningActivityStats([
      { date: "2026-10-01", plays: 1 },
      { date: "2026-10-02", plays: 1 },
    ], "2026-10-05").currentStreak).toBe(0);
  });

  it("genera listas de más repetidas, recientes y mezcla personal sin duplicados", () => {
    const frequent = track("frequent");
    const recent = track("recent", "artist-b", "Artist B");
    const ideas = buildSmartPlaylistIdeas(
      [
        entry("1", frequent, 1_000),
        entry("2", recent, 2_000),
        entry("3", frequent, 3_000),
      ],
      [recent, frequent, recent],
    );

    expect(ideas.map((idea) => idea.id)).toEqual(["most-played", "recent-listens", "taste-mix"]);
    expect(ideas[0].tracks.map((item) => item.key)).toEqual(["frequent", "recent"]);
    expect(ideas[1].tracks.map((item) => item.key)).toEqual(["frequent", "recent"]);
    expect(ideas[2].tracks.map((item) => item.key)).toEqual(["recent", "frequent"]);
  });

  it("no ofrece ideas sin canciones registradas o favoritas", () => {
    expect(buildSmartPlaylistIdeas([], [])).toEqual([]);
  });
});
