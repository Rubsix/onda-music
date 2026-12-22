import { describe, expect, it } from "vitest";
import { djRefillTracks, dominantSessionArtists, needsDjRefill } from "@/lib/dj-live";
import type { Track } from "@/lib/types";

const track = (key: string) => ({ key, title: key, artists: [] }) as unknown as Track;

describe("radio infinita de DJ Livi", () => {
  it("recarga solo en sesiones de DJ cuando quedan 2 canciones o menos", () => {
    expect(needsDjRefill("djlivi:session", 10, 7)).toBe(true);
    expect(needsDjRefill("djlivi:session", 10, 5)).toBe(false);
    expect(needsDjRefill("playlist:abc", 10, 9)).toBe(false);
  });

  it("añade canciones nuevas sin repetir las de la cola", () => {
    const queue = [track("a"), track("b")];
    expect(djRefillTracks(queue, [track("b"), track("c"), track("c"), track("d")]).map((t) => t.key)).toEqual(["c", "d"]);
  });
});


describe("radio infinita en sesiones de un artista", () => {
  const song = (key: string, ...artists: string[]) => ({ key, spotifyId: null, uri: null, title: key, artists: artists.map((name) => ({ id: null, name })), album: null, image: null, durationMs: 1, explicit: false });

  it("reconoce la sesión de un artista, colaboraciones incluidas", () => {
    const queue = [song("a", "Bad Bunny"), song("b", "Bad Bunny", "Jhay Cortez"), song("c", "Bad Bunny"), song("d", "Bad Bunny"), song("e", "Bad Bunny")];
    expect(dominantSessionArtists(queue)).toEqual(["Bad Bunny"]);
  });

  it("una sesión variada no tiene artista dominante", () => {
    const queue = ["A", "B", "C", "D", "E", "F"].map((name, i) => song(String(i), name));
    expect(dominantSessionArtists(queue)).toEqual([]);
  });

  it("no repite otra versión de una canción que ya está en la cola", () => {
    expect(djRefillTracks([song("x", "Feid")], [{ ...song("y", "Feid"), title: "x" }, song("z", "Feid")]).map((t) => t.key)).toEqual(["z"]);
  });
});
