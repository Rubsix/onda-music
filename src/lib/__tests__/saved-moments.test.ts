import { beforeEach, describe, expect, it } from "vitest";
import { clearClientSession, setClientSession } from "@/lib/session-client";
import { deleteSavedMoment, getSavedMoments, saveMoment } from "@/lib/saved-moments";
import type { Track } from "@/lib/types";

const track: Track = {
  key: "track-1",
  spotifyId: "track-1",
  uri: "spotify:track:track-1",
  title: "Canción guardada",
  artists: [{ id: "artist-1", name: "Artista" }],
  album: { id: "album-1", name: "Disco" },
  image: null,
  durationMs: 180_000,
  explicit: false,
};

beforeEach(() => {
  localStorage.clear();
  clearClientSession();
});

describe("Momentos guardados", () => {
  it("guarda canción, posición y nota, y elimina el recuerdo", () => {
    const moment = saveMoment(track, 73_456, "Esta parte me recuerda el viaje", 10_000);

    expect(moment).toMatchObject({ track, positionMs: 73_456, note: "Esta parte me recuerda el viaje", createdAt: 10_000 });
    expect(getSavedMoments()).toEqual([moment]);
    deleteSavedMoment(moment.id);
    expect(getSavedMoments()).toEqual([]);
  });

  it("limpia la nota y limita el instante a la duración de la canción", () => {
    const moment = saveMoment(track, 240_000, "  Mi recuerdo  ", 20_000);
    expect(moment.positionMs).toBe(track.durationMs);
    expect(moment.note).toBe("Mi recuerdo");
  });

  it("requiere una nota y separa los momentos por cuenta", () => {
    expect(() => saveMoment(track, 1_000, "   ")).toThrow("Escribe una nota breve");

    setClientSession({ mode: "oauth", userId: "moment-user-a" });
    saveMoment(track, 1_000, "Solo para A", 30_000);
    setClientSession({ mode: "oauth", userId: "moment-user-b" });
    expect(getSavedMoments()).toEqual([]);
    saveMoment(track, 2_000, "Solo para B", 40_000);
    expect(getSavedMoments().map((moment) => moment.note)).toEqual(["Solo para B"]);
  });
});
