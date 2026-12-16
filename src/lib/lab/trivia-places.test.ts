import { describe, expect, it } from "vitest";
import { buildTrivia, lyricQuestion, triviaShareText } from "@/lib/lab/trivia";
import { placeAt, placeCell, recordPlay, renamePlace } from "@/lib/lab/places";
import type { ListeningEntry } from "@/lib/listening-history";
import type { Track } from "@/lib/types";

const track = (n: number) => ({ key: `k${n}`, title: `Canción ${n}`, artists: [{ id: null, name: `Artista ${n % 6}` }], album: null, image: null, durationMs: 200_000 }) as unknown as Track;
let seed = 7;
const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

describe("trivia de tu música", () => {
  const now = Date.UTC(2026, 11, 15);
  const entries: ListeningEntry[] = [];
  for (let n = 0; n < 12; n++) for (let r = 0; r <= (n === 3 ? 20 : n % 5); r++) entries.push({ id: `${n}-${r}`, track: track(n), playedAt: now - (n + 1) * 3_600_000 - r });

  it("arma preguntas con una sola respuesta correcta entre 4 opciones", () => {
    const questions = buildTrivia(entries, now, 8, random);
    expect(questions.length).toBeGreaterThanOrEqual(4);
    for (const question of questions) {
      expect(question.options).toHaveLength(4);
      expect(new Set(question.options).size).toBe(4);
      expect(question.answer).toBeGreaterThanOrEqual(0);
    }
    const top = questions.find((question) => question.kind === "topTrack");
    expect(top && top.options[top.answer]).toBe("Canción 3");
  });

  it("sin historial suficiente no inventa preguntas", () => {
    expect(buildTrivia(entries.slice(0, 3), now)).toEqual([]);
  });

  it("oculta una palabra de la letra", () => {
    const question = lyricQuestion(track(1), ["yo quiero bailar contigo toda la noche", "mirando las estrellas desde la ventana", "cantando canciones bajo la lluvia"], random);
    expect(question?.prompt).toContain("____");
    expect(question && question.options[question.answer].length).toBeGreaterThanOrEqual(4);
    expect(triviaShareText(3, 5)).toContain("3/5");
  });
});

describe("recuerdos por lugar", () => {
  it("redondea a ~1 km, cuenta reproducciones y reconoce el lugar", () => {
    expect(placeCell(4.71234, -74.07219).id).toBe("4.71,-74.07");
    let places = recordPlay([], 4.71234, -74.07219, track(1), 1);
    places = recordPlay(places, 4.7121, -74.0701, track(1), 2);
    places = recordPlay(places, 4.7121, -74.0701, track(2), 3);
    expect(places).toHaveLength(1);
    expect(places[0].plays[0]).toMatchObject({ key: "k1", count: 2 });
    places = renamePlace(places, places[0].id, "  Casa ");
    expect(placeAt(places, 4.715, -74.068)?.name).toBe("Casa");
    expect(placeAt(places, 6.25, -75.56)).toBeNull();
  });
});
