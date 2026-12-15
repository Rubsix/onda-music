import { randomBytes, randomInt } from "node:crypto";
import { createStoredJam, mutateStoredJam, readStoredJam } from "@/lib/jam-persistence";
import {
  PARTY_MAX_PLAYERS, PARTY_TTL_MS, scorePartyAnswers,
  type PartyPublic, type PartyQuestionWithAnswer, type PartyResult,
} from "@/lib/wrapped-party";

/** Se guarda en el mismo almacén del Jam, con su propio prefijo de código. */
interface StoredParty {
  code: string;
  hostToken: string;
  hostName: string;
  periodLabel: string;
  createdAt: number;
  questions: PartyQuestionWithAnswer[];
  results: (PartyResult & { playerId: string })[];
}

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const KEY_PREFIX = "PARTY-";
const ttlSeconds = () => Math.ceil(PARTY_TTL_MS / 1000);
export const normalizePartyCode = (raw: string) => String(raw ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
const clean = (raw: unknown, max: number, fallback: string) => (typeof raw === "string" ? raw.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "") || fallback;

function validQuestions(raw: unknown): PartyQuestionWithAnswer[] | null {
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > 8) return null;
  const out: PartyQuestionWithAnswer[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") return null;
    const candidate = item as Partial<PartyQuestionWithAnswer>;
    if (!Array.isArray(candidate.options) || candidate.options.length < 2 || candidate.options.length > 4) return null;
    const options = candidate.options.map((option) => clean(option, 120, ""));
    if (options.some((option) => !option)) return null;
    if (!Number.isInteger(candidate.answer) || candidate.answer! < 0 || candidate.answer! >= options.length) return null;
    out.push({ id: clean(candidate.id, 20, `q${out.length}`), prompt: clean(candidate.prompt, 140, "¿?"), options, answer: candidate.answer! });
  }
  return out;
}

function publicView(party: StoredParty): PartyPublic {
  return {
    code: party.code,
    hostName: party.hostName,
    periodLabel: party.periodLabel,
    questions: party.questions.map(({ id, prompt, options }) => ({ id, prompt, options })),
    results: [...party.results].sort((a, b) => b.score - a.score || a.at - b.at).map(({ name, score, total, at }) => ({ name, score, total, at })),
    expiresAt: party.createdAt + PARTY_TTL_MS,
  };
}

export async function createParty(hostName: unknown, periodLabel: unknown, rawQuestions: unknown): Promise<{ ok: true; code: string; hostToken: string } | { ok: false; reason: string }> {
  const questions = validQuestions(rawQuestions);
  if (!questions) return { ok: false, reason: "bad_questions" };
  for (let attempt = 0; attempt < 8; attempt++) {
    const code = Array.from({ length: 6 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
    const party: StoredParty = {
      code, hostToken: randomBytes(24).toString("base64url"), hostName: clean(hostName, 40, "Alguien"),
      periodLabel: clean(periodLabel, 40, "este año"), createdAt: Date.now(), questions, results: [],
    };
    if (await createStoredJam(KEY_PREFIX + code, JSON.stringify(party), ttlSeconds())) return { ok: true, code, hostToken: party.hostToken };
  }
  return { ok: false, reason: "busy" };
}

function decode(raw: string | null): StoredParty | null {
  if (!raw) return null;
  try { return JSON.parse(raw) as StoredParty; } catch { return null; }
}

export async function getParty(code: string): Promise<PartyPublic | null> {
  const party = decode(await readStoredJam(KEY_PREFIX + normalizePartyCode(code)));
  return party && Date.now() - party.createdAt < PARTY_TTL_MS ? publicView(party) : null;
}

/** Guarda la jugada (una por jugador; repetir reemplaza su resultado). */
export type PartyAnswerResult = { ok: true; score: number; total: number; correct: number[]; party: PartyPublic } | { ok: false; reason: string };
export async function answerParty(code: string, playerId: unknown, name: unknown, answers: unknown): Promise<PartyAnswerResult> {
  if (!Array.isArray(answers)) return { ok: false, reason: "bad_answers" };
  const id = clean(playerId, 64, "");
  if (id.length < 8) return { ok: false, reason: "bad_player" };
  const key = KEY_PREFIX + normalizePartyCode(code);
  return mutateStoredJam<PartyAnswerResult>(key, (raw) => {
    const party = decode(raw);
    if (!party || Date.now() - party.createdAt >= PARTY_TTL_MS) return { result: { ok: false as const, reason: "not_found" }, value: raw, ttl: ttlSeconds() };
    const others = party.results.filter((result) => result.playerId !== id);
    if (others.length >= PARTY_MAX_PLAYERS) return { result: { ok: false as const, reason: "full" }, value: raw, ttl: ttlSeconds() };
    const score = scorePartyAnswers(party.questions, answers);
    const total = party.questions.length;
    party.results = [...others, { playerId: id, name: clean(name, 30, "Invitado"), score, total, at: Date.now() }];
    const remaining = Math.max(1, Math.ceil((party.createdAt + PARTY_TTL_MS - Date.now()) / 1000));
    return { result: { ok: true as const, score, total, correct: party.questions.map((item) => item.answer), party: publicView(party) }, value: JSON.stringify(party), ttl: remaining };
  });
}
