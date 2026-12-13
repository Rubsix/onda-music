import { beforeEach, describe, expect, it } from "vitest";
import { sessionHeaders } from "@/lib/api";
import { clearClientSession, getClientSession, needsNativeSpotifyReconnect, setClientSession, type ClientSession } from "@/lib/session-client";

const STORAGE_KEY = "onda.session.v2";

beforeEach(() => {
  localStorage.clear();
  clearClientSession();
});

describe("sesión del cliente", () => {
  it("migra y elimina credenciales de Spotify de sesiones antiguas en localStorage", () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      mode: "sp_dc",
      userId: "spotify-user",
      userName: "Mi cuenta",
      spDc: "sensitive-session-cookie",
      spKey: "sensitive-session-key",
    }));

    expect(getClientSession()).toEqual({
      mode: "sp_dc",
      userId: "spotify-user",
      userName: "Mi cuenta",
    });
    expect(localStorage.getItem(STORAGE_KEY)).not.toContain("sensitive-session-cookie");
    expect(localStorage.getItem(STORAGE_KEY)).not.toContain("sensitive-session-key");
    expect(sessionHeaders()).not.toHaveProperty("x-sp-dc");
    expect(sessionHeaders()).not.toHaveProperty("x-sp-key");
  });

  it("solo pide reconectar en Android si una sesión completa perdió su clave cifrada", () => {
    expect(needsNativeSpotifyReconnect({ mode: "sp_dc", userId: "spotify-user" }, true)).toBe(true);
    expect(needsNativeSpotifyReconnect({ mode: "sp_dc", spDc: "saved-secret" }, true)).toBe(false);
    expect(needsNativeSpotifyReconnect({ mode: "sp_dc", userId: "spotify-user" }, false)).toBe(false);
    expect(needsNativeSpotifyReconnect({ mode: "profile", userId: "spotify-user" }, true)).toBe(false);
  });

  it("solo persiste los campos públicos de la sesión nueva", () => {
    setClientSession({
      mode: "oauth",
      userId: "spotify-user",
      spDc: "must-not-persist",
      spKey: "must-not-persist-either",
    } as unknown as ClientSession);

    expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null")).toEqual({
      mode: "oauth",
      userId: "spotify-user",
    });
  });
});
