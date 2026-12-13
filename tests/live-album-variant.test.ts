import { describe, expect, it } from "vitest";
import { albumVariant, scoreYoutubeCandidate } from "@/lib/youtube-server";

const candidate = (title: string, byline: string, seconds: number) =>
  ({ videoId: "x", title, byline, seconds, fromMusic: false });

describe("variante en vivo declarada solo en el álbum («Tengo Ganas»)", () => {
  const album = "Tengo Ganas (En Vivo Desde El Campín)";
  const artist = "Andrés Cepeda, Maluma";

  it("no cambia el en-vivo por la 2.0 ni por la de estudio", () => {
    const v2 = scoreYoutubeCandidate(candidate("Andrés Cepeda, Maluma - Tengo Ganas 2.0 - Video Oficial", "Andrés Cepeda y Maluma", 167), "Tengo Ganas", artist, 205_000, album);
    const studio = scoreYoutubeCandidate(candidate("Andrés Cepeda - Tengo Ganas (Audio Oficial)", "Andrés Cepeda", 190), "Tengo Ganas", artist, 205_000, album);
    const live = scoreYoutubeCandidate(candidate("Andrés Cepeda ft. Maluma - Tengo Ganas (En Vivo desde El Campín 2025)", "Javier Macías", 205), "Tengo Ganas", artist, 205_000, album);
    expect(v2).toBe(Number.NEGATIVE_INFINITY);
    expect(studio).toBe(Number.NEGATIVE_INFINITY);
    expect(live).toBeGreaterThan(60);
  });

  it("solo confía en marcadores claros de álbum", () => {
    expect(albumVariant("Lo Mejor Que Hay En Mi Vida (En Vivo)")).toBe("live");
    expect(albumVariant("MTV Unplugged")).toBe("acoustic");
    expect(albumVariant("Live Your Life")).toBe("");
    expect(albumVariant("El Carpintero")).toBe("");
  });
});
