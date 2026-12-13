import { describe, expect, it } from "vitest";
import { buildPlaylistIndex, coreTitle, isInPlaylist, pickSeeds, rankRecommendations } from "../src/lib/playlist-recommendations";
import type { Track } from "../src/lib/types";

const t = (id: string, title: string, artist: string): Track => ({
  key: id, spotifyId: id, uri: `spotify:track:${id}`, title, artists: [{ id: null, name: artist }],
  album: null, image: null, durationMs: 200_000, explicit: false,
});

describe("Agregar a esta playlist (recomendaciones estilo Spotify)", () => {
  it("normaliza versiones del mismo título", () => {
    expect(coreTitle("Tengo Ganas (En Vivo)")).toBe("tengo ganas");
    expect(coreTitle("Song - Remastered 2011")).toBe("song");
  });

  it("las semillas empiezan por lo más reciente y rotan con cada actualización", () => {
    const list = Array.from({ length: 30 }, (_, i) => t(`s${i}`, `Canción ${i}`, `Artista ${i}`));
    const first = pickSeeds(list, 0);
    const second = pickSeeds(list, 1);
    expect(first.slice(0, 2).map((s) => s.key)).toEqual(["s0", "s1"]);
    expect(second.slice(0, 2).map((s) => s.key)).toEqual(["s0", "s1"]);
    expect(first.slice(2).map((s) => s.key)).not.toEqual(second.slice(2).map((s) => s.key));
    expect(new Set(first.map((s) => s.key)).size).toBe(first.length);
  });

  it("premia el consenso, descarta lo que ya está (y sus versiones) y limita artistas", () => {
    const playlist = [t("p1", "Uno", "A"), t("p2", "Dos", "B")];
    const shared = t("x1", "Compartida", "C");
    const radios = [
      { seed: playlist[0]!, weight: 1, tracks: [t("y1", "Sola", "D"), shared, t("p2", "Dos", "B"), t("v1", "Uno (Live)", "A")] },
      { seed: playlist[1]!, weight: 1, tracks: [shared, t("d1", "D1", "E"), t("d2", "D2", "E"), t("d3", "D3", "E")] },
    ];
    const out = rankRecommendations(radios, playlist, new Set());
    expect(out[0]!.track.key).toBe("x1");
    expect(out.map((r) => r.track.key)).not.toContain("p2");
    expect(out.map((r) => r.track.key)).not.toContain("v1");
    expect(out.filter((r) => r.track.artists[0]!.name === "E")).toHaveLength(2);
    expect(rankRecommendations(radios, playlist, new Set(["x1"])).map((r) => r.track.key)).not.toContain("x1");
  });

  it("reconoce la misma canción en otro lanzamiento, con feat., otro orden de artistas o desde YouTube", () => {
    const index = buildPlaylistIndex([
      { key: "album-id", title: "Tití Me Preguntó", artists: [{ id: null, name: "Bad Bunny" }] },
      { key: "p2", title: "Hawái", artists: [{ id: null, name: "Maluma" }, { id: null, name: "The Weeknd" }] },
    ]);
    const as = (key: string, title: string, ...names: string[]) => ({ key, title, artists: names.map((name) => ({ id: null, name })) });
    expect(isInPlaylist(as("single-id", "Tití Me Preguntó", "Bad Bunny"), index)).toBe(true);
    expect(isInPlaylist(as("x", "Titi me pregunto (Live)", "Bad Bunny"), index)).toBe(true);
    expect(isInPlaylist(as("y", "Hawái - Remix", "The Weeknd", "Maluma"), index)).toBe(true);
    expect(isInPlaylist(as("z", "Hawái feat. The Weeknd", "Maluma"), index)).toBe(true);
    expect(isInPlaylist(as("yt:1", "Tití Me Preguntó", "Bad Bunny - Topic"), index)).toBe(true);
    expect(isInPlaylist(as("n", "Me Porto Bonito", "Bad Bunny"), index)).toBe(false);
  });
});
