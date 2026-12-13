import { describe, expect, it, vi } from "vitest";
import { buildSmartContinuation } from "@/lib/smart-continuation";
import type { Track } from "@/lib/types";

function track(key: string, title: string, artist = "Artista A"): Track {
  return {
    key,
    spotifyId: key.startsWith("sp:") ? key.slice(3) : null,
    uri: null,
    title,
    artists: [{ id: artist, name: artist }],
    album: null,
    image: null,
    durationMs: 180_000,
    explicit: false,
  };
}

describe("continuación inteligente desde búsquedas", () => {
  it("combina canciones similares y del mismo artista, evitando títulos homónimos", async () => {
    const seed = track("sp:seed", "Sin Ti");
    const fetchRadio = vi.fn().mockResolvedValue([
      track("radio-homonym", "Sin Ti", "Otro artista"),
      track("radio-similar", "Un tema parecido", "Artista B"),
    ]);
    const fetchArtist = vi.fn().mockResolvedValue([
      track("artist-next", "Otra canción", "Artista A"),
      track("artist-homonym", "SIN TI", "Otro artista"),
      track("radio-similar", "Un tema parecido", "Artista B"),
    ]);

    const result = await buildSmartContinuation(seed, fetchRadio, fetchArtist);

    expect(fetchRadio).toHaveBeenCalledWith(seed);
    expect(fetchArtist).toHaveBeenCalledWith("Artista A");
    expect(result.map((item) => item.key)).toHaveLength(2);
    expect(new Set(result.map((item) => item.key))).toEqual(new Set(["radio-similar", "artist-next"]));
    expect(result.every((item) => item.isRecommended)).toBe(true);
    expect(result.find((item) => item.key === "artist-next")?.recommendBadge).toBe("Artista A");
  });

  it("conserva la recomendación del artista si falla la radio", async () => {
    const seed = track("seed", "Canción inicial");
    const result = await buildSmartContinuation(
      seed,
      vi.fn().mockRejectedValue(new Error("radio no disponible")),
      vi.fn().mockResolvedValue([track("artist-track", "Otra canción")]),
    );

    expect(result.map((item) => item.key)).toEqual(["artist-track"]);
  });
});
