import { describe, expect, it, vi } from "vitest";
import type { Track } from "@/lib/types";

vi.mock("@/hooks/player", () => ({ usePlayer: () => ({}), usePlayerControls: () => ({}) }));

import { suggestionPrompt, withoutExcludedArtists } from "./DjLivi";

const song = (title: string, ...artists: string[]): Track => ({
  key: title, spotifyId: title, uri: title, title,
  artists: artists.map((name) => ({ id: `${name}-id`, name })),
  album: { id: "a", name: "a" }, image: null, durationMs: 1, explicit: false,
} as unknown as Track);

describe("DJ: artistas excluidos y sugerencias", () => {
  it("quita las canciones del artista excluido, también como colaboración", () => {
    const list = [song("Uno", "Bad Bunny"), song("Dos", "Feid", "Bad Bunny"), song("Tres", "Karol G")];
    expect(withoutExcludedArtists(list, ["bad bunny"]).map((t) => t.title)).toEqual(["Tres"]);
    expect(withoutExcludedArtists(list, [])).toHaveLength(3);
  });

  it("convierte la sugerencia en una petición sin el emoji", () => {
    expect(suggestionPrompt("🔥 Lo mejor de Feid")).toBe("Lo mejor de Feid");
    expect(suggestionPrompt("⏭️ Siguiente")).toBe("Siguiente");
  });
});
