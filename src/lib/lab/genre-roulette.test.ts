import { describe, expect, it } from "vitest";
import type { Track } from "@/lib/types";
import { GENRES, canRetire, genreAt, pickGenre, pickTurnTracks, turnFinished, turnProgress, wheelTarget } from "./genre-roulette";

const track = (key: string): Track => ({ key, spotifyId: null, uri: null, title: key, artists: [{ id: null, name: key }], album: null, image: null, durationMs: 1, explicit: false });

describe("Ruleta de géneros", () => {
  it("la rueda se detiene justo en el género elegido, hacia delante y con vueltas", () => {
    const count = GENRES.length;
    let current = 0;
    for (let index = 0; index < count; index++) {
      for (const jitter of [0, 0.5, 0.99]) {
        const target = wheelTarget(current, index, count, () => jitter);
        expect(target).toBeGreaterThanOrEqual(current + 5 * 360);
        expect(genreAt(target, count)).toBe(index);
        current = target;
      }
    }
  });

  it("no repite el mismo género dos veces seguidas", () => {
    for (const value of [0, 0.3, 0.6, 0.99]) {
      const avoid = pickGenre(GENRES.length, () => value);
      expect(pickGenre(GENRES.length, () => value, avoid)).not.toBe(avoid);
    }
  });

  it("arma 10 canciones y evita las que ya sonaron en otros turnos", () => {
    const found = Array.from({ length: 15 }, (_, i) => track(`t${i}`));
    const played = new Set(["t0", "t1", "t2", "t3", "t4"]);
    const turn = pickTurnTracks(found, played, () => 0.3);
    expect(turn).toHaveLength(10);
    expect(turn.some((item) => played.has(item.key))).toBe(false);
    // Si no alcanzan las nuevas, completa con repetidas.
    expect(pickTurnTracks(found.slice(0, 11), played, () => 0.3)).toHaveLength(10);
  });

  it("retirarse solo se ofrece desde el segundo giro", () => {
    expect(canRetire(0)).toBe(false);
    expect(canRetire(1)).toBe(true);
  });

  it("el turno termina al acabar la última canción, no al pausarla", () => {
    const base = { contextId: "lab:genre:1", turnContext: "lab:genre:1", queueIndex: 9, queueLength: 10, paused: true, buffering: false, positionMs: 199_000, durationMs: 200_000 };
    expect(turnFinished(base)).toBe(true);
    expect(turnFinished({ ...base, positionMs: 60_000 })).toBe(false);
    expect(turnFinished({ ...base, queueIndex: 8 })).toBe(false);
    expect(turnFinished({ ...base, paused: false })).toBe(false);
    expect(turnFinished({ ...base, buffering: true })).toBe(false);
    expect(turnFinished({ ...base, contextId: "otro" })).toBe(false);
  });

  it("cuenta por la posición en la cola: una canción saltada sola también avanza", () => {
    // Antes contaba las canciones que la pantalla vio pasar: si la 10 fallaba, se quedaba en 9.
    expect(turnProgress(9, 10)).toBe(10);
    expect(turnProgress(-1, 10)).toBe(1);
    expect(turnProgress(4, 9)).toBe(5);
  });
});
