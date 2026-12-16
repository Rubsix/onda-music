import { describe, expect, it } from "vitest";
import { djRefillTracks, needsDjRefill } from "@/lib/dj-live";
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
