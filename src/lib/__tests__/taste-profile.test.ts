import { beforeAll, describe, expect, it } from "vitest";
import type { SpArtist, Track } from "@/lib/types";
import { clearClientSession, setClientSession } from "@/lib/session-client";
import {
  getTasteRecommendationSignals,
  getTasteSnapshot,
  recordEarlySkip,
  recordDjPreference,
  recordTrackCompleted,
  recordTrackLike,
  recordTrackPlay,
  recordRecommendationFeedback,
  getRecommendationFeedback,
  seedFromSpotifyTaste,
  seedTasteDiscoveriesFromHistory,
} from "@/lib/taste-profile";

/**
 * El store de gustos es un singleton a nivel de módulo: los tests de este
 * archivo se ejecutan en orden y miden cambios RELATIVOS sobre él.
 */

function mkArtist(name: string, idx: number): SpArtist {
  return { id: `ar${idx}`, name, uri: `spotify:artist:ar${idx}` };
}

function mkTrack(key: string, title: string, artist: string): Track {
  return {
    key,
    spotifyId: key,
    uri: `spotify:track:${key}`,
    title,
    artists: [{ id: null, name: artist }],
    album: null,
    image: null,
    durationMs: 200_000,
    explicit: false,
  };
}

function scoreOf(name: string): number | null {
  const s = getTasteSnapshot().topArtists.find((a) => a.name === name);
  return s?.score ?? null;
}

let seeded: { A: number; B: number; C: number; D: number };

describe("perfil de gustos", () => {
  beforeAll(() => {
    const a = mkArtist("Ana Vega", 0);
    const b = mkArtist("Bola 9", 1);
    const c = mkArtist("Café Tambo", 2);
    seedFromSpotifyTaste({
      topArtists: [a, b, c],
      likedTracks: [mkTrack("lk1", "Canción Favorita", "Danza Maní")],
    });
    const snap = getTasteSnapshot();
    seeded = {
      A: snap.topArtists.find((x) => x.name === "Ana Vega")?.score ?? -1,
      B: snap.topArtists.find((x) => x.name === "Bola 9")?.score ?? -1,
      C: snap.topArtists.find((x) => x.name === "Café Tambo")?.score ?? -1,
      D: snap.topArtists.find((x) => x.name === "Danza Maní")?.score ?? -1,
    };
  });

  it("siembra con los gustos de Spotify (top artista > artista de pistas)", () => {
    expect(seeded.A).toBe(12); // índice 0 del top
    expect(seeded.B).toBe(12); // índice 1
    expect(seeded.C).toBe(11); // índice 2
    expect(seeded.D).toBe(5); // artístico de "me gusta"
    expect(getTasteSnapshot().favoriteTracks.some((t) => t.key === "lk1")).toBe(true);
  });

  it("reproducir / completar / saltar / gustar mueven el score", () => {
    // +3 por reproducción, +4 extra por completada.
    recordTrackPlay(mkTrack("p1", "Un tema", "Ana Vega"));
    expect(scoreOf("Ana Vega")).toBeCloseTo(seeded.A + 3, 5);
    recordTrackCompleted(mkTrack("p1", "Un tema", "Ana Vega"));
    expect(scoreOf("Ana Vega")).toBeCloseTo(seeded.A + 7, 5);

    // Salto rápido: -1.5.
    recordEarlySkip(mkTrack("s1", "No me gusta", "Café Tambo"));
    expect(scoreOf("Café Tambo")).toBeCloseTo(seeded.C - 1.5, 5);

    // Me gusta: +7; quitarlo: -3.
    recordTrackLike(mkTrack("l1", "Me encanta", "Bola 9"), true);
    expect(scoreOf("Bola 9")).toBeCloseTo(seeded.B + 7, 5);
    recordTrackLike(mkTrack("l1", "Me encanta", "Bola 9"), false);
    expect(scoreOf("Bola 9")).toBeCloseTo(seeded.B + 4, 5);
  });

  it("guarda y permite retirar la reacción a una recomendación sin duplicarla", () => {
    const track = mkTrack("recommendation-feedback", "Sugerencia", "Artista de sugerencias");
    const before = scoreOf("Artista de sugerencias") ?? 0;

    expect(getRecommendationFeedback(track)).toBeNull();
    expect(recordRecommendationFeedback(track, "more")).toBe("more");
    expect(getRecommendationFeedback(track)).toBe("more");
    expect(scoreOf("Artista de sugerencias")).toBe(before + 6);
    expect(getTasteSnapshot().favoriteTracks.some((favorite) => favorite.key === track.key)).toBe(false);
    expect(recordRecommendationFeedback(track, "more")).toBeNull();
    expect(getRecommendationFeedback(track)).toBeNull();
    const neutralSignal = getTasteRecommendationSignals().find((signal) => signal.name === "Artista de sugerencias");
    expect(neutralSignal?.score).toBe(before);
  });

  it("conserva la primera escucha para el Radar de gustos, incluso tras completar una canción", () => {
    const artistTrack = mkTrack("discovery-track", "Primera escucha", "Artista Descubierto");
    seedTasteDiscoveriesFromHistory([
      { id: "later", track: artistTrack, playedAt: 2_000 },
      { id: "earlier", track: artistTrack, playedAt: 1_000 },
    ]);
    const before = getTasteSnapshot().discoveries.find((artist) => artist.name === "Artista Descubierto");
    expect(before?.firstListenedAt).toBe(1_000);

    recordTrackPlay(artistTrack);
    recordTrackCompleted(artistTrack);
    const after = getTasteSnapshot().discoveries.find((artist) => artist.name === "Artista Descubierto");
    expect(after?.firstListenedAt).toBe(1_000);
  });

  it("no recomienda placeholders neutrales, pero conserva señales reales con score cero", () => {
    const track = mkTrack("neutral-discovery", "Descubrimiento neutral", "Artista Neutral");
    seedTasteDiscoveriesFromHistory([{ id: "neutral", track, playedAt: 3_000 }]);
    expect(getTasteRecommendationSignals().some((signal) => signal.name === "Artista Neutral")).toBe(false);

    recordTrackPlay(track);
    recordEarlySkip(track);
    recordEarlySkip(track);
    const signal = getTasteRecommendationSignals().find((item) => item.name === "Artista Neutral");
    expect(signal?.score).toBe(0);
  });

  it("las pistas favoritas quedan al frente (MRU) con tope", () => {
    recordTrackPlay(mkTrack("m1", "Recién escuchada", "Nuevo Artista"));
    const favs = getTasteSnapshot().favoriteTracks;
    expect(favs[0].key).toBe("m1");
    expect(favs.length).toBeLessThanOrEqual(25);
  });

  it("las preferencias explícitas de DJ Livi suman y registran el mood", () => {
    recordDjPreference(["Ana Vega"], "Chill");
    expect(scoreOf("Ana Vega")).toBeGreaterThan(seeded.A);
    const moods = getTasteSnapshot().moods;
    expect(moods.some((m) => m.name === "Chill" && m.count >= 1)).toBe(true);
  });

  it("mantiene perfiles independientes al cambiar de cuenta en el mismo navegador", () => {
    setClientSession({ mode: "profile", userId: "taste-user-a" });
    recordTrackPlay(mkTrack("scope-a", "Tema de A", "Artista A"));

    setClientSession({ mode: "profile", userId: "taste-user-b" });
    expect(getTasteSnapshot().topArtists.some((artist) => artist.name === "Artista A")).toBe(false);
    recordTrackPlay(mkTrack("scope-b", "Tema de B", "Artista B"));

    setClientSession({ mode: "profile", userId: "taste-user-a" });
    expect(getTasteSnapshot().topArtists.some((artist) => artist.name === "Artista A")).toBe(true);
    expect(getTasteSnapshot().topArtists.some((artist) => artist.name === "Artista B")).toBe(false);
    clearClientSession();
  });
});
