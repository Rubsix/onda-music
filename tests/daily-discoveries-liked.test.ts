// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@/lib/types";

const t = (id: string, title = `Song ${id}`, artist = `Artist ${id}`): Track => ({
  key: id, spotifyId: id, uri: `spotify:track:${id}`, title, artists: [{ id: null, name: artist }],
  album: null, image: null, durationMs: 1, explicit: false,
});

describe("Descubrimientos diarios sin Tus me gusta", () => {
  beforeEach(() => { localStorage.clear(); vi.resetModules(); });

  it("quita lo que Spotify marca como guardado, lo que diste ♥ aquí y otras versiones de esas canciones", async () => {
    localStorage.setItem("onda.liked_tracks_v1", JSON.stringify([
      { uri: "spotify:track:local", added_at: "2026-01-01", track: t("local", "Tengo Ganas", "Bad Bunny") },
    ]));
    const { filterOutLiked } = await import("@/hooks/useLikes");
    const check = vi.fn(async (uris: string[]) => Object.fromEntries(uris.map((u) => [u, u.endsWith(":remote")])));
    const out = await filterOutLiked([
      t("local"), t("live", "Tengo Ganas (En Vivo)", "Bad Bunny"), t("remote"), t("new"),
    ], check);
    expect(out.map((x) => x.key)).toEqual(["new"]);
    // Solo se consulta a Spotify lo que no se sabía ya localmente.
    expect(check).toHaveBeenCalledWith(["spotify:track:remote", "spotify:track:new"]);
  });

  it("si Spotify no responde conserva las que no pudo comprobar", async () => {
    const { filterOutLiked } = await import("@/hooks/useLikes");
    const out = await filterOutLiked([t("a")], async () => { throw new Error("offline"); });
    expect(out).toHaveLength(1);
  });

  it("la generación y la selección guardada de hoy pasan por el filtro", () => {
    const source = readFileSync("src/hooks/useDailyDiscoveries.ts", "utf8");
    expect(source).toContain("await filterOutLiked(await fetchSmartRecommendations(seeds, 60, artistNames))");
    expect(source).toContain("await filterOutLiked(cached.tracks)");
  });
});
