import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { apiFetchMock } = vi.hoisted(() => ({ apiFetchMock: vi.fn() }));
vi.mock("@/lib/backend", () => ({ apiFetch: apiFetchMock }));
vi.mock("@/lib/api", () => ({ sessionHeaders: () => ({}) }));
vi.mock("@/lib/connectivity", () => ({ isOnline: () => true }));

import { fetchLyrics, getCachedLyrics } from "@/lib/lyrics";
import type { LyricsResponse } from "@/lib/lyrics-types";
import type { Track } from "@/lib/types";

const track = { key: "k", title: "Inevitable", artists: [{ name: "Shakira" }], durationMs: 192_600 } as unknown as Track;
const synced: LyricsResponse = { synced: true, lines: [{ startMs: 1500, words: "Hola" }], provider: "LRCLIB" };
const plain: LyricsResponse = { synced: false, lines: [{ startMs: 0, words: "Hola" }], provider: "Spotify" };
const answer = (lyrics: LyricsResponse) => apiFetchMock.mockResolvedValueOnce(Response.json(lyrics));

describe("letras guardadas en el teléfono", () => {
  beforeEach(() => { localStorage.clear(); apiFetchMock.mockReset(); });
  afterEach(() => localStorage.clear());

  it("una letra sin tiempos no pisa la sincronizada", async () => {
    answer(synced);
    await fetchLyrics(track);
    answer(plain);
    expect(await fetchLyrics(track)).toEqual(synced);
    expect(getCachedLyrics("k")).toEqual(synced);
  });

  it("la sincronizada sí sustituye a la que no tenía tiempos", async () => {
    answer(plain);
    expect(await fetchLyrics(track)).toEqual(plain);
    answer(synced);
    expect(await fetchLyrics(track)).toEqual(synced);
    expect(getCachedLyrics("k")).toEqual(synced);
  });
});
