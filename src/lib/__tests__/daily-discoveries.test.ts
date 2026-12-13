import { beforeEach, describe, expect, it } from "vitest";
import {
  dailyDiscoveriesPlaylistId,
  getDailyDiscoveriesPlaylist,
  saveDailyDiscoveriesPlaylist,
} from "@/hooks/useLocalPlaylists";
import { getLocalDayKey } from "@/hooks/useDailyDiscoveries";
import type { Track } from "@/lib/types";

function mkTrack(key: string): Track {
  return {
    key,
    spotifyId: key,
    uri: `spotify:track:${key}`,
    title: `Canción ${key}`,
    artists: [{ id: null, name: "Artista" }],
    album: null,
    image: `https://images.example/${key}.jpg`,
    durationMs: 180_000,
    explicit: false,
  };
}

describe("Descubrimientos diarios locales", () => {
  beforeEach(() => {
    localStorage.removeItem("onda.custom_playlists_v1");
  });

  it("usa la fecha del calendario local", () => {
    expect(getLocalDayKey(new Date(2026, 9, 4, 23, 59))).toBe("2026-10-04");
  });

  it("separa la playlist por persona y la guarda solo como playlist de ONDA", () => {
    const userA = "daily-user-a";
    const userB = "daily-user-b";
    const saved = saveDailyDiscoveriesPlaylist(userA, "2026-10-04", [mkTrack("one")]);

    expect(saved).toMatchObject({
      id: dailyDiscoveriesPlaylistId(userA),
      managed: "daily-discoveries",
      ownerUserId: userA,
      refreshedOn: "2026-10-04",
      spotifySync: "local-only",
      name: "Descubrimientos diarios",
      tracks: [expect.objectContaining({ key: "one" })],
    });
    expect(getDailyDiscoveriesPlaylist(userA)?.tracks[0]?.key).toBe("one");
    expect(getDailyDiscoveriesPlaylist(userB)).toBeNull();
    expect(localStorage.getItem("onda.custom_playlists_v1")).toContain("Descubrimientos diarios");
    expect(dailyDiscoveriesPlaylistId(userA)).not.toBe(dailyDiscoveriesPlaylistId(userB));

    const refreshed = saveDailyDiscoveriesPlaylist(userA, "2026-10-05", [mkTrack("two")]);
    expect(refreshed?.id).toBe(saved?.id);
    expect(refreshed?.refreshedOn).toBe("2026-10-05");
    expect(refreshed?.tracks.map((track) => track.key)).toEqual(["two"]);
  });

  it("no crea una playlist vacía si aún no hay recomendaciones", () => {
    expect(saveDailyDiscoveriesPlaylist("daily-user-empty", "2026-10-04", [])).toBeNull();
  });
});
