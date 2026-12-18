import { describe, expect, it } from "vitest";
import { savedCandidates, shuffled } from "@/lib/saved-music";
import type { Track } from "@/lib/types";

const track = (key: string, title = `Canción ${key}`) => ({ key, title }) as Track;

describe("escuchar lo guardado", () => {
  it("junta descargas, cola e historial sin repetir canciones", () => {
    const result = savedCandidates(
      [{ track: track("a") }],
      [track("b"), track("a")],
      [{ track: track("c") }, { track: track("b") }],
    );
    expect(result.map((t) => t.key)).toEqual(["a", "b", "c"]);
  });

  it("descarta entradas sin clave o sin título", () => {
    const result = savedCandidates([], [track(""), { key: "x" } as Track, track("y")], []);
    expect(result.map((t) => t.key)).toEqual(["y"]);
  });

  it("baraja sin perder ni repetir canciones y sin tocar la lista original", () => {
    const items = ["a", "b", "c", "d", "e"];
    let seed = 3;
    const random = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
    const result = shuffled(items, random);
    expect(result.slice().sort()).toEqual(items);
    expect(items).toEqual(["a", "b", "c", "d", "e"]);
  });
});
