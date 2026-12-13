import { beforeEach, describe, expect, it } from "vitest";
import { clearClientSession, setClientSession } from "@/lib/session-client";
import { clearSavedQueues, getSavedQueues, mergeSavedQueues, removeSavedQueue, saveQueueForLater } from "@/lib/saved-queues";
import type { Track } from "@/lib/types";

const track: Track = {
  key: "spotify:track:track-1",
  spotifyId: "track-1",
  uri: "spotify:track:track-1",
  title: "Canción",
  artists: [{ name: "Artista", id: "artist-1" }],
  album: { name: "Disco", id: "album-1" },
  image: null,
  durationMs: 180_000,
  explicit: false,
};

beforeEach(() => {
  localStorage.clear();
  clearClientSession();
});

describe("colas guardadas", () => {
  it("guarda, reanuda y elimina una cola sin que reaparezca al sincronizar", () => {
    const saved = saveQueueForLater([track], "spotify:playlist:mix", "Para luego");
    expect(getSavedQueues()).toEqual([saved]);

    removeSavedQueue(saved.id);
    expect(getSavedQueues()).toEqual([]);
    expect(mergeSavedQueues([saved])).toEqual([]);
    expect(getSavedQueues()).toEqual([]);
  });

  it("mantiene las colas separadas por cuenta", () => {
    setClientSession({ mode: "oauth", userId: "alice" });
    const saved = saveQueueForLater([track], null);
    setClientSession({ mode: "oauth", userId: "bob" });
    expect(getSavedQueues()).toEqual([]);
    setClientSession({ mode: "oauth", userId: "alice" });
    expect(getSavedQueues()).toEqual([saved]);
  });

  it("combina colas remotas y conserva la versión más reciente", () => {
    const saved = saveQueueForLater([track], null, "Cola A");
    const newer = { ...saved, name: "Cola actualizada", savedAt: saved.savedAt + 1000 };
    expect(mergeSavedQueues([newer])).toEqual([newer]);
    expect(getSavedQueues()).toEqual([newer]);
  });
});
