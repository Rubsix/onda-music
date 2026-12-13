import { describe, expect, it } from "vitest";
import type { ListeningEntry } from "@/lib/listening-history";
import type { ListeningArchiveSnapshot } from "@/lib/listening-archive";
import type { TasteArtistDiscovery } from "@/lib/taste-profile";
import type { Track } from "@/lib/types";
import { buildTasteRadar } from "@/lib/taste-radar";

const track = (key: string, artistId: string, artistName: string): Track => ({
  key,
  spotifyId: key,
  uri: `spotify:track:${key}`,
  title: `Canción ${key}`,
  artists: [{ id: artistId, name: artistName }],
  album: null,
  image: null,
  durationMs: 180_000,
  explicit: false,
});

const entry = (id: string, item: Track, playedAt: number): ListeningEntry => ({ id, track: item, playedAt });
const discovery = (name: string, firstListenedAt: number): TasteArtistDiscovery => ({
  name,
  id: name.toLowerCase(),
  image: null,
  firstListenedAt,
});

describe("Radar de gustos", () => {
  const now = new Date(2026, 9, 9, 12, 0, 0);
  const beforeWeek = new Date(2026, 9, 4, 18).getTime();
  const thisWeek = new Date(2026, 9, 6, 18).getTime();

  it("resume la semana local de lunes a hoy y separa artistas recién registrados", () => {
    const first = track("a", "artist-a", "Artista A");
    const second = track("b", "artist-b", "Artista B");
    const summary = buildTasteRadar(
      [entry("1", first, beforeWeek), entry("2", first, thisWeek), entry("3", second, thisWeek)],
      [discovery("Artista A", beforeWeek), discovery("Artista B", thisWeek)],
      "week",
      now,
    );

    expect(summary.totalPlays).toBe(2);
    expect(summary.uniqueTracks).toBe(2);
    expect(summary.uniqueArtists).toBe(2);
    expect(summary.topArtists[0]).toMatchObject({ name: "Artista A", plays: 1 });
    expect(summary.newArtists.map((artist) => artist.name)).toEqual(["Artista B"]);
    expect(summary.label.toLowerCase()).toContain("oct");
  });

  it("incluye más canciones y artistas en las listas del radar", () => {
    const entries = Array.from({ length: 12 }, (_, index) => {
      const item = track(`radar-${index}`, `artist-${index}`, `Artista ${index}`);
      return entry(`radar-entry-${index}`, item, thisWeek + index);
    });
    const summary = buildTasteRadar(entries, [], "week", now);

    expect(summary.topTracks).toHaveLength(10);
    expect(summary.topArtists).toHaveLength(10);
  });

  it("el resumen mensual comienza el primer día del mes local", () => {
    const old = track("old", "artist-old", "Artista anterior");
    const current = track("current", "artist-new", "Artista nuevo");
    const archive: ListeningArchiveSnapshot = {
      days: [{ date: "2026-10-06", plays: 12 }],
      months: [{ month: "2026-10", plays: 44, tracks: [] }],
    };
    const summary = buildTasteRadar(
      [
        entry("old", old, new Date(2026, 8, 30, 23, 59).getTime()),
        entry("current", current, thisWeek),
      ],
      [
        discovery("Artista anterior", new Date(2026, 8, 30, 23, 59).getTime()),
        discovery("Artista nuevo", thisWeek),
      ],
      "month",
      now,
      archive,
    );

    expect(summary.totalPlays).toBe(44);
    expect(summary.activeDays).toBe(1);
    expect(summary.newArtists.map((artist) => artist.name)).toEqual(["Artista nuevo"]);
    expect(summary.label.toLowerCase()).toContain("octubre");
  });
});
