import { beforeEach, describe, expect, it } from "vitest";
import { clearClientSession, setClientSession } from "@/lib/session-client";
import {
  getArtistNotificationState,
  getUnreadArtistNotificationCount,
  markAllArtistNotificationsRead,
  markArtistNotificationRead,
  mergeArtistNotificationState,
  registerNewArtistReleases,
} from "@/lib/artist-notification-state";
import type { ArtistReleaseUpdate } from "@/lib/artist-notifications";

const update: ArtistReleaseUpdate = {
  artist: { id: "artist-1", name: "Artista", uri: "spotify:artist:artist-1" },
  album: { id: "album-1", name: "Disco", uri: "spotify:album:album-1", release_date: "2026-10-01" },
  releaseTimestamp: Date.UTC(2026, 9, 1),
};

beforeEach(() => {
  localStorage.clear();
  clearClientSession();
});

describe("estado de lectura de notificaciones de artistas", () => {
  it("cuenta lanzamientos nuevos una sola vez y permite marcarlos como vistos", () => {
    registerNewArtistReleases([update]);
    registerNewArtistReleases([update]);
    expect(getUnreadArtistNotificationCount()).toBe(1);

    expect(markAllArtistNotificationsRead()).toBe(1);
    expect(getUnreadArtistNotificationCount()).toBe(0);
    registerNewArtistReleases([update]);
    expect(getUnreadArtistNotificationCount()).toBe(0);
  });

  it("marca un lanzamiento individual y no lo vuelve a contar al combinar dispositivos", () => {
    const second = {
      ...update,
      album: { ...update.album, id: "album-2", name: "Segundo disco", uri: "spotify:album:album-2" },
    };
    registerNewArtistReleases([update, second]);
    expect(markArtistNotificationRead("artist-1:album-1")).toBe(true);
    expect(getUnreadArtistNotificationCount()).toBe(1);

    mergeArtistNotificationState({
      knownIds: ["artist-1:album-1"],
      unreadIds: ["artist-1:album-1"],
      readIds: ["artist-1:album-1"],
    });
    expect(getArtistNotificationState().readIds).toContain("artist-1:album-1");
    expect(getUnreadArtistNotificationCount()).toBe(1);
  });

  it("separa los contadores por cuenta", () => {
    setClientSession({ mode: "oauth", userId: "alice" });
    registerNewArtistReleases([update]);
    expect(getUnreadArtistNotificationCount()).toBe(1);

    setClientSession({ mode: "oauth", userId: "bob" });
    expect(getUnreadArtistNotificationCount()).toBe(0);
    registerNewArtistReleases([update]);
    expect(getUnreadArtistNotificationCount()).toBe(1);
  });
});
