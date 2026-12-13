import { beforeEach, describe, expect, it } from "vitest";
import { clearClientSession, setClientSession } from "@/lib/session-client";
import {
  getArtistNotificationPreferences,
  mergeArtistNotificationPreferences,
  setArtistNotificationPreferences,
} from "@/lib/artist-notification-preferences";

beforeEach(() => {
  localStorage.clear();
  clearClientSession();
});

describe("preferencias de novedades", () => {
  it("guarda tipo, antigüedad y filtro de no leídas por cuenta", () => {
    setClientSession({ mode: "oauth", userId: "alice" });
    setArtistNotificationPreferences({ releaseType: "single", lookbackDays: 30, unreadOnly: true });
    expect(getArtistNotificationPreferences()).toMatchObject({ releaseType: "single", lookbackDays: 30, unreadOnly: true });

    setClientSession({ mode: "oauth", userId: "bob" });
    expect(getArtistNotificationPreferences()).toMatchObject({ releaseType: "all", lookbackDays: 365, unreadOnly: false });
  });

  it("solo acepta una preferencia sincronizada más reciente", () => {
    setArtistNotificationPreferences({ releaseType: "ep", lookbackDays: 90 });
    const current = getArtistNotificationPreferences();
    mergeArtistNotificationPreferences({ releaseType: "single", lookbackDays: 7, unreadOnly: true, updatedAt: current.updatedAt + 1000 });
    expect(getArtistNotificationPreferences()).toMatchObject({ releaseType: "single", lookbackDays: 7, unreadOnly: true });
  });
});
