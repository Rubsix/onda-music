import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  applySyncedListeningHistory,
  clearListeningHistory,
  exportListeningHistoryBackup,
  getListeningHistory,
  importListeningHistoryBackup,
  LISTENING_HISTORY_LIMIT,
  previewListeningHistoryBackup,
  recordListeningTrack,
  removeListeningEntry,
} from "@/lib/listening-history";
import { clearClientSession, setClientSession } from "@/lib/session-client";
import { registerListeningPlaylistContexts, resetListeningPlaylistContextCache } from "@/lib/listening-playlists";
import { getListeningArchive, recordListeningArchiveEntries } from "@/lib/listening-archive";
import { recordTrackPlay } from "@/lib/taste-profile";
import type { Track } from "@/lib/types";

const track = (key: string): Track => ({
  key,
  spotifyId: key,
  uri: `spotify:track:${key}`,
  title: `Song ${key}`,
  artists: [{ id: "artist", name: "Artist" }],
  album: { id: "album", name: "Album" },
  image: null,
  durationMs: 180_000,
  explicit: false,
});

beforeEach(() => {
  localStorage.clear();
  resetListeningPlaylistContextCache();
  clearClientSession();
  clearListeningHistory();
});

describe("historial de canciones", () => {
  it("registra canciones en orden reciente y evita duplicados de eventos PLAYING", () => {
    recordListeningTrack(track("a"), 10_000);
    recordListeningTrack(track("a"), 15_000);
    recordListeningTrack(track("b"), 16_000);

    expect(getListeningHistory().map((entry) => entry.track.key)).toEqual(["b", "a"]);
  });

  it("asocia la reproducción a la playlist local activa y conserva repeticiones entre listas", () => {
    registerListeningPlaylistContexts([{ id: "playlist-1", name: "Playlist", image: null }]);
    recordTrackPlay(track("a"), "playlist-1");
    registerListeningPlaylistContexts([{ id: "playlist-2", name: "Otra lista", image: null }]);
    recordTrackPlay(track("a"), "playlist-2");

    expect(getListeningHistory()).toHaveLength(2);
    expect(getListeningHistory().map((entry) => entry.playlist?.id)).toEqual(["playlist-2", "playlist-1"]);
  });

  it("atribuye al mes actual cada escucha iniciada desde una playlist registrada", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 9, 15, 12, 0, 0));
    try {
      registerListeningPlaylistContexts([{ id: "october-list", name: "Playlist de octubre", image: null }]);
      recordTrackPlay(track("october-song"), "october-list");

      const currentMonth = getListeningArchive().months.find((month) => month.month === "2026-10");
      expect(currentMonth?.playlistPlays).toEqual([
        { id: "october-list", name: "Playlist de octubre", image: null, plays: 1 },
      ]);
      expect(currentMonth?.playlistStatsComplete).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("permite registrar una escucha repetida después de la ventana de deduplicación", () => {
    recordListeningTrack(track("a"), 10_000);
    recordListeningTrack(track("a"), 40_001);

    expect(getListeningHistory()).toHaveLength(2);
  });

  it("separa el historial por cuenta y permite borrar una escucha", () => {
    setClientSession({ mode: "oauth", userId: "alice" });
    recordListeningTrack(track("a"), 10_000);
    const id = getListeningHistory()[0].id;

    setClientSession({ mode: "oauth", userId: "bob" });
    expect(getListeningHistory()).toEqual([]);
    recordListeningTrack(track("b"), 20_000);
    expect(getListeningHistory().map((entry) => entry.track.key)).toEqual(["b"]);

    setClientSession({ mode: "oauth", userId: "alice" });
    expect(getListeningHistory().map((entry) => entry.track.key)).toEqual(["a"]);
    removeListeningEntry(id);
    expect(getListeningHistory()).toEqual([]);
  });

  it("exporta y combina respaldos, deduplicando escuchas que ya estaban", () => {
    recordListeningTrack(track("a"), 10_000);
    recordListeningTrack(track("b"), 30_000);
    const backup = exportListeningHistoryBackup();
    expect(JSON.parse(backup)).toMatchObject({ format: "onda-listening-history", version: 1 });

    clearListeningHistory();
    recordListeningTrack(track("a"), 10_000);
    recordListeningTrack(track("c"), 40_000);

    expect(previewListeningHistoryBackup(backup)).toMatchObject({ incoming: 2, added: 1, duplicates: 1, droppedByLimit: 0, total: 3 });
    expect(getListeningHistory().map((entry) => entry.track.key)).toEqual(["c", "a"]);
    expect(importListeningHistoryBackup(backup)).toEqual({ added: 1, total: 3, duplicates: 1, droppedByLimit: 0 });
    expect(getListeningHistory().map((entry) => entry.track.key)).toEqual(["c", "b", "a"]);
    expect(importListeningHistoryBackup(backup)).toEqual({ added: 0, total: 3, duplicates: 2, droppedByLimit: 0 });
  });

  it("previsualiza la importación del resumen de largo plazo en otra cuenta", () => {
    setClientSession({ mode: "oauth", userId: "alice" });
    recordListeningTrack(track("archive"), Date.now());
    const backup = exportListeningHistoryBackup();
    setClientSession({ mode: "oauth", userId: "bob" });

    expect(previewListeningHistoryBackup(backup)).toMatchObject({ added: 1, archiveDaysUpdated: 1 });
    expect(getListeningHistory()).toEqual([]);
  });

  it("rechaza respaldos dañados sin modificar el historial", () => {
    recordListeningTrack(track("a"), 10_000);
    const damaged = JSON.parse(exportListeningHistoryBackup()) as { entries: Array<{ track: Track }> };
    damaged.entries[0].track.title = "";

    expect(() => importListeningHistoryBackup(JSON.stringify(damaged))).toThrow("escuchas incompletas o dañadas");
    expect(getListeningHistory().map((entry) => entry.track.key)).toEqual(["a"]);
  });

  it("preserva el archivo agregado al podar el detalle sincronizado al nuevo límite", () => {
    const day = new Date(2026, 8, 15, 12).getTime();
    const seeded = Array.from({ length: LISTENING_HISTORY_LIMIT }, (_, index) => ({
      id: `seed-${index}`,
      track: track(`seed-track-${index}`),
      playedAt: day + index,
    }));
    localStorage.setItem("onda.listening_history.v1:anonymous", JSON.stringify(seeded));
    localStorage.setItem("onda.listening_history_deletions.v1:anonymous", JSON.stringify({ deletedIds: [], clearedAt: 0 }));
    const current = getListeningHistory();
    recordListeningArchiveEntries(current);

    applySyncedListeningHistory([{ id: "newer", track: track("newer"), playedAt: day + 1000 }]);
    expect(getListeningHistory()).toHaveLength(LISTENING_HISTORY_LIMIT);
    expect(getListeningArchive().days.reduce((sum, item) => sum + item.plays, 0)).toBe(LISTENING_HISTORY_LIMIT + 1);
  });

  it("limpia el historial local", () => {
    recordListeningTrack(track("a"), 10_000);
    clearListeningHistory();
    expect(getListeningHistory()).toEqual([]);
  });
});
