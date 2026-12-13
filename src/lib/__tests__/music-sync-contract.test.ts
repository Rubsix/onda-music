import { describe, expect, it } from "vitest";
import {
  EMPTY_MUSIC_SYNC_STATE,
  mergeMusicSyncStates,
  parseMusicSyncState,
  type MusicSyncState,
} from "@/lib/music-sync-contract";
import type { ListeningEntry } from "@/lib/listening-history";
import type { Track } from "@/lib/types";
import { LISTENING_HISTORY_LIMIT } from "@/lib/listening-constants";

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

const entry = (id: string, playedAt: number): ListeningEntry => ({ id, playedAt, track });
const state = (patch: Partial<MusicSyncState>): MusicSyncState => ({ ...EMPTY_MUSIC_SYNC_STATE, ...patch });

describe("contrato de sincronización musical", () => {
  it("valida el estado hasta el nuevo límite y rechaza un historial mayor", () => {
    expect(parseMusicSyncState(state({ history: [entry("a", 100)] }))).not.toBeNull();
    const maximum = Array.from({ length: LISTENING_HISTORY_LIMIT }, (_, i) => entry(String(i), i));
    expect(parseMusicSyncState({ ...EMPTY_MUSIC_SYNC_STATE, history: maximum })).not.toBeNull();
    expect(parseMusicSyncState({ ...EMPTY_MUSIC_SYNC_STATE, history: [...maximum, entry("extra", LISTENING_HISTORY_LIMIT)] })).toBeNull();
  });

  it("combina escuchas, deduplicando y respetando borrados y limpieza", () => {
    const merged = mergeMusicSyncStates(
      state({ history: [entry("deleted", 300), entry("cleared", 200), entry("kept", 400)] }),
      state({ history: [entry("same-play", 400)], deletedHistoryIds: ["deleted"], historyClearAt: 250 }),
    );
    expect(merged.history.map((item) => item.id)).toEqual(["kept"]);
    expect(merged.historyClearAt).toBe(250);
  });

  it("propaga vistos, preferencias recientes y tombstones de colas", () => {
    const queue = { id: "queue-1", name: "Después", savedAt: 10, contextId: null, tracks: [track] };
    const merged = mergeMusicSyncStates(
      state({
        notifications: { knownIds: ["release-1"], unreadIds: ["release-1"], readIds: [] },
        notificationPreferences: { releaseType: "all", lookbackDays: 365, unreadOnly: false, updatedAt: 1 },
        savedQueues: [queue],
      }),
      state({
        notifications: { knownIds: ["release-1"], unreadIds: ["release-1"], readIds: ["release-1"] },
        notificationPreferences: { releaseType: "ep", lookbackDays: 30, unreadOnly: true, updatedAt: 2 },
        deletedQueueIds: ["queue-1"],
      }),
    );
    expect(merged.notifications.unreadIds).toEqual([]);
    expect(merged.notifications.readIds).toContain("release-1");
    expect(merged.notificationPreferences).toMatchObject({ releaseType: "ep", lookbackDays: 30, unreadOnly: true });
    expect(merged.savedQueues).toEqual([]);
  });
});
