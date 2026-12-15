import { afterEach, describe, expect, it, vi } from "vitest";
import { buildPartyQuestions, partyVerdict, scorePartyAnswers } from "@/lib/wrapped-party";
import { answerParty, createParty, getParty } from "@/lib/wrapped-party-store";

const stats = {
  periodLabel: "2026",
  totalMinutes: 12_345,
  topArtists: ["Bad Bunny", "KAROL G", "Feid", "Frank Ocean", "SZA"],
  topTracks: [
    { title: "DtMF", artist: "Bad Bunny" },
    { title: "Si Antes", artist: "KAROL G" },
    { title: "Lost", artist: "Frank Ocean" },
    { title: "luther", artist: "Kendrick Lamar" },
  ],
  soundStatus: "Casado",
  firstTrack: "Lost — Frank Ocean",
};

afterEach(() => { vi.unstubAllEnvs(); });

describe("Wrapped Party", () => {
  it("arma preguntas con la respuesta entre las opciones y sin duplicados", () => {
    const questions = buildPartyQuestions(stats, "seed");
    expect(questions.length).toBeGreaterThanOrEqual(5);
    for (const question of questions) {
      expect(question.options[question.answer]).toBeTruthy();
      expect(new Set(question.options).size).toBe(question.options.length);
    }
    expect(questions[0].options[questions[0].answer]).toBe("Bad Bunny");
    expect(questions.find((item) => item.id === "minutes")?.options[questions.find((item) => item.id === "minutes")!.answer]).toContain("5.000");
    expect(buildPartyQuestions(stats, "seed")).toEqual(questions);
  });

  it("cuenta aciertos y da un veredicto", () => {
    const questions = buildPartyQuestions(stats, "seed");
    expect(scorePartyAnswers(questions, questions.map((item) => item.answer))).toBe(questions.length);
    expect(scorePartyAnswers(questions, [])).toBe(0);
    expect(partyVerdict(5, 5)).toContain("memoria");
    expect(partyVerdict(0, 5)).toContain("amigos");
  });

  it("guarda la fiesta sin exponer respuestas y arma la tabla", async () => {
    vi.stubEnv("VERCEL", "");
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
    const questions = buildPartyQuestions(stats, "seed");
    const created = await createParty("Rubén", "2026", questions);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const party = await getParty(created.code);
    expect(party?.questions[0]).not.toHaveProperty("answer");
    const perfect = await answerParty(created.code, "jugador-uno", "Laura", questions.map((item) => item.answer));
    expect(perfect).toMatchObject({ ok: true, score: questions.length });
    await answerParty(created.code, "jugador-dos", "Beto", []);
    const again = await answerParty(created.code, "jugador-dos", "Beto", [questions[0].answer]);
    expect(again.ok && again.party.results.map((row) => row.name)).toEqual(["Laura", "Beto"]);
    expect(again.ok && again.party.results[1].score).toBe(1);
    expect(await createParty("x", "y", [{ prompt: "?", options: ["a"], answer: 3 }])).toMatchObject({ ok: false });
    expect(await answerParty("ZZZZZZ", "jugador-uno", "Laura", [])).toMatchObject({ ok: false, reason: "not_found" });
  });
});
