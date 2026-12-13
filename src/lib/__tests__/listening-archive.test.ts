import { beforeEach, describe, expect, it } from "vitest";
import { clearClientSession } from "@/lib/session-client";
import {
  clearListeningArchive,
  exportListeningArchiveSnapshot,
  getListeningArchive,
  mergeListeningArchiveSnapshot,
  recordListeningArchiveEntries,
  recordListeningArchiveEntry,
  removeListeningArchiveEntry,
} from "@/lib/listening-archive";
import type { ListeningEntry } from "@/lib/listening-history";
import type { Track } from "@/lib/types";

const track: Track = {
  key: "spotify:track:track-1",
  spotifyId: "track-1",
  uri: "spotify:track:track-1",
  title: "Canción",
  artists: [{ id: "artist-1", name: "Artista" }],
  album: { id: "album-1", name: "Disco" },
  image: null,
  durationMs: 180_000,
  explicit: false,
};
const entry = (id: string, playedAt: number, item = track): ListeningEntry => ({ id, playedAt, track: item });
const makeTrack = (key: string): Track => ({
  ...track,
  key,
  spotifyId: key,
  uri: `spotify:track:${key}`,
  title: `Canción ${key}`,
  artists: [{ id: `artist-${key}`, name: `Artista ${key}` }],
});

beforeEach(() => {
  localStorage.clear();
  clearClientSession();
});

describe("archivo de actividad musical", () => {
  it("agrega una escucha una sola vez, descuenta borrados y puede limpiarse", () => {
    const now = Date.now();
    const localMidnight = new Date(now);
    localMidnight.setHours(0, 0, 0, 0);
    const first = entry("entry-1", Math.max(localMidnight.getTime(), now - 60_000));
    const second = entry("entry-2", now);
    recordListeningArchiveEntry(first);
    recordListeningArchiveEntry(first);
    recordListeningArchiveEntry(second);
    expect(getListeningArchive().days.at(-1)?.plays).toBe(2);
    expect(getListeningArchive().months[0].plays).toBe(2);

    removeListeningArchiveEntry(first);
    expect(getListeningArchive().days.at(-1)?.plays).toBe(1);
    clearListeningArchive();
    expect(getListeningArchive().days).toEqual([]);
  });

  it("conserva todas las reproducciones y canciones del mes, incluso por encima de los límites anteriores", () => {
    const start = new Date(2026, 9, 15, 12).getTime();
    const repeatedTrack = makeTrack("very-popular");
    const entries = [
      ...Array.from({ length: 5_100 }, (_, index) => entry(`repeat-${index}`, start + index * 1_000, repeatedTrack)),
      ...Array.from({ length: 95 }, (_, index) => entry(`unique-${index}`, start + index * 1_000, makeTrack(`unique-track-${index}`))),
    ];

    recordListeningArchiveEntries(entries);

    const month = getListeningArchive().months.find((item) => item.month === "2026-10");
    expect(month?.plays).toBe(entries.length);
    expect(month?.tracks).toHaveLength(96);
    expect(month?.tracks.find((item) => item.track.key === repeatedTrack.key)?.plays).toBe(5_100);
  });

  it("cuenta reproducciones por playlist y las descuenta al eliminar una escucha", () => {
    const at = new Date(2026, 9, 15, 12).getTime();
    const playlist = { id: "playlist-1", name: "Noche latina", image: "https://example.test/playlist.jpg" };
    const first = { ...entry("playlist-entry-1", at), playlist };
    const second = { ...entry("playlist-entry-2", at + 30_000), playlist };
    recordListeningArchiveEntries([first, second]);

    const month = getListeningArchive().months.find((item) => item.month === "2026-10");
    expect(month?.playlistPlays).toEqual([{ ...playlist, plays: 2 }]);
    expect(month?.playlistStatsComplete).toBe(true);

    removeListeningArchiveEntry(first);
    expect(getListeningArchive().months.find((item) => item.month === "2026-10")?.playlistPlays)
      .toEqual([{ ...playlist, plays: 1 }]);
  });

  it("mantiene totales exactos por fuente y los actualiza al borrar una escucha", () => {
    const spotifyEntry = entry("spotify-entry", new Date(2026, 9, 10, 12).getTime(), track);
    const youtubeTrack: Track = {
      ...track,
      key: "yt:youtube-1",
      spotifyId: null,
      uri: null,
      title: "Versión de YouTube",
      source: "youtube",
      videoId: "youtube-1",
    };
    const youtubeEntry = entry("youtube-entry", new Date(2026, 9, 11, 12).getTime(), youtubeTrack);

    recordListeningArchiveEntries([spotifyEntry, youtubeEntry]);
    const month = getListeningArchive().months.find((item) => item.month === "2026-10");
    expect(month?.sourcePlays).toEqual({ spotify: 1, youtube: 1 });
    expect(month?.sourceStatsComplete).toBe(true);

    removeListeningArchiveEntry(youtubeEntry);
    expect(getListeningArchive().months.find((item) => item.month === "2026-10")?.sourcePlays)
      .toEqual({ spotify: 1, youtube: 0 });
  });

  it("detecta archivos antiguos que pudieron alcanzar el tope de canciones", () => {
    const legacyTracks = Object.fromEntries(Array.from({ length: 80 }, (_, index) => {
      const item = makeTrack(`legacy-${index}`);
      return [item.key, { track: item, plays: 1 }];
    }));
    localStorage.setItem("onda.listening_archive.v1:anonymous", JSON.stringify({
      version: 1,
      days: { "2026-10-15": 80 },
      months: { "2026-10": { plays: 80, tracks: legacyTracks } },
      seenEntryIds: [],
    }));

    expect(getListeningArchive().months[0].trackListComplete).toBe(false);
    expect(getListeningArchive().months[0].playlistStatsComplete).toBe(false);
  });

  it("exporta y combina resúmenes mensuales de respaldo", () => {
    const first = entry("entry-1", Date.now());
    recordListeningArchiveEntry(first);
    const snapshot = exportListeningArchiveSnapshot();
    clearListeningArchive();

    mergeListeningArchiveSnapshot(snapshot);
    expect(getListeningArchive().days.reduce((sum, day) => sum + day.plays, 0)).toBe(1);
    expect(getListeningArchive().months[0].tracks[0].track.key).toBe(track.key);
  });
});
