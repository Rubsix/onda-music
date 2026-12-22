import { describe, expect, it } from "vitest";
import type { Track } from "@/lib/types";
import { keepRequestedArtists, pickArtistMatch, requestedOnlyArtists, trackCreditsArtist } from "./dj-artist-match";

const t = (...artists: [string | null, string][]): Pick<Track, "artists"> => ({ artists: artists.map(([id, name]) => ({ id, name })) });

describe("DJ: canciones del artista pedido", () => {
  it("elige el artista que coincide aunque Spotify lo devuelva segundo", () => {
    const items = [{ name: "Feid Remix Hits" }, { name: "Feid" }];
    expect(pickArtistMatch(items, "feid")?.name).toBe("Feid");
    expect(pickArtistMatch([{ name: "Peso Pluma" }], "peso pluma por")?.name).toBe("Peso Pluma");
    expect(pickArtistMatch([{ name: "Otro" }], "nadie")?.name).toBe("Otro");
  });

  it("con id solo entran sus canciones y colaboraciones", () => {
    expect(trackCreditsArtist(t(["x", "Bad Bunny"]), "Bad Bunny", "x")).toBe(true);
    expect(trackCreditsArtist(t(["y", "Jhay Cortez"], ["x", "Bad Bunny"]), "Bad Bunny", "x")).toBe(true);
    // Un recopilatorio: canción de otro artista con el mismo nombre parecido.
    expect(trackCreditsArtist(t(["z", "Bad Bunny Tribute Band"]), "Bad Bunny", "x")).toBe(false);
    expect(trackCreditsArtist(t(["z", "Karol G"]), "Bad Bunny", "x")).toBe(false);
  });

  it("sin id compara nombres completos, no fragmentos", () => {
    expect(trackCreditsArtist(t([null, "Bad"]), "Bad Bunny")).toBe(false);
    expect(trackCreditsArtist(t([null, "Rosalía"]), "rosalia")).toBe(true);
    expect(trackCreditsArtist(t([null, "Bad Bunny & Jhay Cortez"]), "Bad Bunny")).toBe(true);
  });
});

describe("filtro del teléfono para peticiones de un solo artista", () => {
  const t = (...names: string[]) => ({ artists: names.map((name) => ({ id: `${name}-id`, name })) });
  it("«2 horas de Martin Garrix» deja fuera a Maluma, Mikecrack y El Gran Martín", () => {
    const tracks = [t("Martin Garrix"), t("Maluma"), t("Martina La Peligrosa"), t("Mikecrack"), t("El Gran Martín"), t("Martin Garrix", "Dua Lipa")];
    const only = requestedOnlyArtists({ kind: "hours", artists: ["martin garrix"], moods: [], genres: [], contexts: [] });
    expect(only).toEqual(["martin garrix"]);
    expect(keepRequestedArtists(tracks, only, ["Martin Garrix"])).toHaveLength(2);
  });
  it("no filtra mezclas con ánimo o género, ni peticiones sin artista", () => {
    expect(requestedOnlyArtists({ kind: "hours", artists: ["feid"], moods: ["energy"], genres: [], contexts: [] })).toEqual([]);
    expect(requestedOnlyArtists({ kind: "genre", genres: ["rock"] })).toEqual([]);
    expect(requestedOnlyArtists({ kind: "artist_all", artist: "shakira" })).toEqual(["shakira"]);
  });
  it("usa el nombre que corrigió el servidor", () => {
    expect(keepRequestedArtists([t("Martin Garrix")], ["martin garix"], ["Martin Garrix"])).toHaveLength(1);
  });
});
