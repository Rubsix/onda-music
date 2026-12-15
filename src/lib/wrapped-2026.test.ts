import { describe, expect, it } from "vitest";
import type { ListeningEntry } from "@/lib/listening-history";
import type { Track } from "@/lib/types";
import { entriesInPeriod, introTrack, listeningPlace, listeningReceipt, soundStatus, timeMachine, wrappedPeriod, yearAsBook, yearCalendar, monthlySoundtrack } from "@/lib/wrapped-2026";

const track = (key: string, artist: string, album = "Álbum"): Track => ({
  key, spotifyId: key, uri: `spotify:track:${key}`, title: `Canción ${key}`,
  artists: [{ id: artist, name: artist }], album: { id: album, name: album }, image: null, durationMs: 180_000, explicit: false,
});
const entry = (t: Track, playedAt: number, index = 0): ListeningEntry => ({ id: `${t.key}-${playedAt}-${index}`, track: t, playedAt });

describe("Wrapped 2026", () => {
  it("delimita años y meses y ordena la escucha del periodo", () => {
    const period = wrappedPeriod("2026-03")!;
    const inside = entry(track("a", "x"), new Date(2026, 2, 10).getTime());
    const before = entry(track("b", "x"), new Date(2026, 1, 28).getTime());
    const first = entry(track("c", "x"), new Date(2026, 2, 1, 8).getTime());
    const result = entriesInPeriod([inside, before, first], period);
    expect(result.map((item) => item.track.key)).toEqual(["c", "a"]);
    expect(introTrack(result)?.track.key).toBe("c");
    expect(wrappedPeriod("2026")!.end).toBe(new Date(2027, 0, 1).getTime());
    expect(wrappedPeriod("2026-13")).toBeNull();
  });

  it("asigna «Casado» a quien escucha casi siempre al mismo artista", () => {
    const base = new Date(2026, 0, 1).getTime();
    const entries = Array.from({ length: 40 }, (_, index) => entry(track(`t${index % 4}`, index < 30 ? "fiel" : `otro${index}`), base + index * 86_400_000));
    expect(soundStatus(entries, 60)?.id).toBe("married");
  });

  it("asigna «Soltero y explorando» a quien cambia de artista todo el tiempo", () => {
    const base = new Date(2026, 0, 1).getTime();
    const entries = Array.from({ length: 40 }, (_, index) => entry(track(`t${index}`, `artista${index}`), base + index * 86_400_000));
    expect(soundStatus(entries, 40)?.id).toBe("single");
    expect(soundStatus(entries.slice(0, 5), 40)).toBeNull();
  });

  it("elige un lugar del mundo según los géneros principales", () => {
    expect(listeningPlace([{ name: "Reggaeton", plays: 10 }])?.city).toBe("San Juan");
    expect(listeningPlace([{ name: "zzz", plays: 3 }, { name: "Rock alternativo", plays: 2 }])?.city).toBe("Londres");
    expect(listeningPlace([{ name: "desconocido", plays: 1 }])).toBeNull();
  });

  it("titula el año como un libro de forma estable", () => {
    const input = { periodKey: "2026", topArtist: "Bad Bunny", topTrack: "DtMF", bestMonthLabel: "enero 2026", topGenre: "Reggaeton", status: null };
    const book = yearAsBook(input)!;
    expect(book.title.length).toBeGreaterThan(5);
    expect(yearAsBook(input)!.title).toBe(book.title);
    expect(book.chapters[0]).toContain("DtMF");
    expect(yearAsBook({ ...input, topArtist: null, topTrack: null })).toBeNull();
  });

  it("resume años anteriores para la máquina del tiempo", () => {
    const old = track("viejo", "x");
    const years = timeMachine({ days: [], months: [
      { month: "2024-05", plays: 30, tracks: [{ track: old, plays: 20 }] },
      { month: "2025-01", plays: 10, tracks: [{ track: track("n", "y"), plays: 9 }] },
      { month: "2026-01", plays: 99, tracks: [] },
    ] }, 2026);
    expect(years.map((item) => item.year)).toEqual([2025, 2024]);
    expect(years[1].track?.key).toBe("viejo");
  });

  it("arma el recibo de escucha con racha, días y minutos", () => {
    const hit = track("hit", "x");
    const base = new Date(2026, 4, 1, 22).getTime();
    const entries = [entry(hit, base), entry(hit, base + 1000, 1), entry(hit, base + 2000, 2), entry(track("o", "y"), base + 3000), entry(hit, base + 86_400_000)];
    const receipt = listeningReceipt(entries, (item) => item.key === "hit", "Hit", "x");
    expect(receipt.plays).toBe(4);
    expect(receipt.repeatStreak).toBe(3);
    expect(receipt.activeDays).toBe(2);
    expect(receipt.minutes).toBe(12);
    expect(receipt.share).toBeCloseTo(0.8);
    expect(listeningReceipt([], () => false, "x", "y", 7).plays).toBe(7);
  });
});

describe("edad musical", () => {
  it("usa el año mediano ponderado por reproducciones", async () => {
    const { musicalAge } = await import("@/lib/wrapped-2026");
    const result = musicalAge([{ year: 2021, weight: 50 }, { year: 2022, weight: 10 }, { year: 1999, weight: 5 }, { year: 2024, weight: 3 }], 2026);
    expect(result).toEqual({ age: 22, medianYear: 2021, eraLabel: "principios de la década de 2020" });
    expect(musicalAge([{ year: 1987, weight: 9 }, { year: 1988, weight: 1 }, { year: 1985, weight: 1 }], 2026)?.eraLabel).toBe("finales de los 80");
    expect(musicalAge([{ year: 2020, weight: 1 }], 2026)).toBeNull();
  });
});

describe("tarjetas de artista", () => {
  it("cuenta primera escucha, canciones, días y minutos sin importar tildes", async () => {
    const { artistCardStats, firstPlayOf } = await import("@/lib/wrapped-2026");
    const track = (key: string, artist: string): Track => ({ key, spotifyId: null, uri: null, title: key, artists: [{ id: null, name: artist }], album: null, image: null, durationMs: 180_000, explicit: false });
    const day = 86_400_000;
    const entries: ListeningEntry[] = [
      { id: "1", playedAt: 10 * day, track: track("a", "Rosalía") },
      { id: "2", playedAt: 10 * day + 1000, track: track("a", "Rosalía") },
      { id: "3", playedAt: 12 * day, track: track("b", "ROSALIA") },
    ];
    const stats = artistCardStats(entries, ["Rosalía", "Nadie"]);
    expect(stats.get("Rosalía")).toEqual({ firstPlayedAt: 10 * day, songs: 2, days: 2, minutes: 9, plays: 3 });
    expect(stats.get("Nadie")?.plays).toBe(0);
    expect(firstPlayOf(entries, "b")).toBe(12 * day);
  });
});

describe("datos de álbum", () => {
  it("cuenta minutos, días, meses y el día pico", async () => {
    const { albumFacts } = await import("@/lib/wrapped-2026");
    const day = 86_400_000;
    const track = (key: string): Track => ({ key, spotifyId: null, uri: null, title: key, artists: [{ id: null, name: "A" }], album: { id: null, name: "Disco" }, image: null, durationMs: 120_000, explicit: false } as Track);
    const entries: ListeningEntry[] = [
      { id: "1", playedAt: 40 * day, track: track("a") },
      { id: "2", playedAt: 40 * day + 5000, track: track("b") },
      { id: "3", playedAt: 80 * day, track: track("a") },
    ];
    expect(albumFacts(entries, "disco")).toEqual({ minutes: 6, days: 2, months: 2, peakDay: 40 * day, peakDayPlays: 2 });
  });
});

describe("solo en el Wrapped anual", () => {
  it("arma el calendario del año con días activos, mejor día y racha", () => {
    const calendar = yearCalendar([
      { date: "2026-01-01", plays: 2 },
      { date: "2026-01-02", plays: 5 },
      { date: "2026-01-03", plays: 1 },
      { date: "2026-03-10", plays: 3 },
      { date: "2025-12-31", plays: 40 },
    ], 2026, new Date(2026, 11, 31, 12).getTime());
    expect(calendar.months).toHaveLength(12);
    expect(calendar.months[1].days).toHaveLength(28);
    expect(calendar.months[0].days.slice(0, 3)).toEqual([2, 5, 1]);
    expect(calendar.activeDays).toBe(4);
    expect(calendar.best).toEqual({ date: "2026-01-02", plays: 5 });
    expect(calendar.longestStreak).toBe(3);
    expect(calendar.elapsedDays).toBe(365);
  });

  it("elige la canción de cada mes y deja en silencio los meses vacíos", () => {
    const song = (key: string) => track(key, "Artista");
    const soundtrack = monthlySoundtrack({
      days: [],
      months: [
        { month: "2026-02", plays: 9, tracks: [{ track: song("a"), plays: 2 }, { track: song("b"), plays: 7 }] },
        { month: "2025-02", plays: 50, tracks: [{ track: song("z"), plays: 50 }] },
      ],
    }, 2026);
    expect(soundtrack).toHaveLength(12);
    expect(soundtrack[1]).toMatchObject({ month: "2026-02", label: "febrero", plays: 9, trackPlays: 7 });
    expect(soundtrack[1].track?.key).toBe("b");
    expect(soundtrack[0].track).toBeNull();
  });
});
