import { describe, expect, it, vi } from "vitest";

const { spMock } = vi.hoisted(() => ({ spMock: vi.fn(async () => undefined) }));

vi.mock("@/lib/api", () => ({ sp: spMock }));
vi.mock("@/lib/taste-profile", () => ({ recordTrackLike: vi.fn(), seedFromSpotifyTaste: vi.fn() }));

import { getLocalLikedEntries, isHiddenByUnlike, setTracksLiked } from "./useLikes";
import type { Track } from "@/lib/types";

function makeTrack(id: string): Track {
  return {
    key: id,
    spotifyId: id,
    uri: `spotify:track:${id}`,
    title: `Canción ${id}`,
    artists: [{ id: "a", name: "Artista" }],
    album: null,
    image: null,
    durationMs: 1000,
    explicit: false,
  } as Track;
}

const calls = () => spMock.mock.calls as unknown as [string, { method: string }][];

describe("«Me gusta» de varias canciones a la vez (Seleccionar → Eliminar / Deshacer)", () => {
  it("guarda todas al instante y avisa a Spotify en tandas de 40", async () => {
    const tracks = Array.from({ length: 45 }, (_, i) => makeTrack(`bulk${i}`));
    const count = await setTracksLiked(tracks, true, (t) => (t.key === "bulk0" ? "2020-01-01T00:00:00.000Z" : null));
    expect(count).toBe(45);
    const entries = getLocalLikedEntries();
    expect(entries.filter((e) => e.track.key.startsWith("bulk"))).toHaveLength(45);
    // Deshacer devuelve la fecha original (aquí la de bulk0); el resto usa «ahora».
    expect(entries.find((e) => e.track.key === "bulk0")?.added_at).toBe("2020-01-01T00:00:00.000Z");
    expect(calls()).toHaveLength(2);
    expect(calls().every(([path, init]) => path.startsWith("me/library?uris=") && init.method === "PUT")).toBe(true);
    expect(decodeURIComponent(calls()[1][0]).split(",")).toHaveLength(5);
  });

  it("quitar oculta al momento las canciones del servidor y manda DELETE", async () => {
    const tracks = [makeTrack("gone1"), makeTrack("gone2")];
    await setTracksLiked(tracks, true);
    spMock.mockClear();
    const count = await setTracksLiked(tracks, false);
    expect(count).toBe(2);
    expect(tracks.every((t) => isHiddenByUnlike(t))).toBe(true);
    expect(getLocalLikedEntries().some((e) => e.track.key.startsWith("gone"))).toBe(false);
    expect(calls()).toHaveLength(1);
    expect(calls()[0][1].method).toBe("DELETE");
  });

  it("las canciones sin URI de Spotify (YouTube) se ignoran sin pedir nada", async () => {
    const youtube = { ...makeTrack("yt1"), uri: undefined, spotifyId: undefined } as unknown as Track;
    expect(await setTracksLiked([youtube], true)).toBe(0);
    expect(spMock).not.toHaveBeenCalled();
  });

  it("si Spotify falla, el cambio local se mantiene", async () => {
    spMock.mockRejectedValueOnce(new Error("sin red"));
    const track = makeTrack("offline1");
    await expect(setTracksLiked([track], true)).resolves.toBe(1);
    expect(getLocalLikedEntries().some((e) => e.track.key === "offline1")).toBe(true);
  });
});
