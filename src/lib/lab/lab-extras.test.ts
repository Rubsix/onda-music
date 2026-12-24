import { describe, expect, it } from "vitest";
import { blendLists } from "@/lib/lab/blend";
import { daypartOf, formatHour, musicClock, weekdayIndex } from "@/lib/lab/clock";
import { fitToDuration } from "@/lib/lab/fit-list";
import { buildGuessRounds, clipStart, GUESS_CLIP_MS, guessLabel, guessPool, guessPoints } from "@/lib/lab/guess";
import { aYearAgo, describeAgo, rediscover } from "@/lib/lab/rediscover";
import { isYearRange, rangeLabel, timeMachineQueries } from "@/lib/lab/time-machine";
import type { ListeningEntry } from "@/lib/listening-history";
import type { Track } from "@/lib/types";

const track = (n: number, durationMs = 200_000, title = `Canción ${n}`) =>
  ({ key: `k${n}`, title, artists: [{ id: null, name: `Artista ${n % 6}` }], album: null, image: null, durationMs, explicit: false, spotifyId: null, uri: null }) as Track;
const seeded = (start: number) => { let seed = start; return () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }; };
const DAY = 86_400_000;
const now = new Date(2026, 11, 17, 12, 0, 0).getTime();

describe("adivina la canción", () => {
  const entries: ListeningEntry[] = [];
  for (let n = 0; n < 12; n++) for (let r = 0; r <= n % 4; r++) entries.push({ id: `${n}-${r}`, track: track(n), playedAt: now - n * DAY - r });
  // Otra versión del mismo título y una canción demasiado corta: no entran.
  entries.push({ id: "dup", track: track(50, 200_000, "Canción 3 (En vivo)"), playedAt: now });
  entries.push({ id: "short", track: track(51, 30_000), playedAt: now });

  it("usa las más escuchadas sin títulos repetidos ni canciones de menos de 1 min", () => {
    const pool = guessPool(entries);
    expect(pool.map((item) => item.key)).not.toContain("k51");
    expect(pool.filter((item) => item.title.startsWith("Canción 3"))).toHaveLength(1);
    expect(pool[0].key).toBe("k3");
  });

  it("cada ronda trae 4 opciones distintas con la correcta y un fragmento dentro de la canción", () => {
    const rounds = buildGuessRounds(guessPool(entries), 8, seeded(3));
    expect(rounds).toHaveLength(8);
    expect(new Set(rounds.map((round) => round.track.key)).size).toBe(8);
    for (const round of rounds) {
      expect(round.options).toHaveLength(4);
      expect(new Set(round.options).size).toBe(4);
      expect(round.options[round.answer]).toBe(guessLabel(round.track));
      expect(round.startMs).toBeGreaterThanOrEqual(0);
      expect(round.startMs + GUESS_CLIP_MS).toBeLessThanOrEqual(round.track.durationMs);
    }
  });

  it("las rondas salen primero de lo que ya está en el teléfono; las opciones falsas, de todo el historial", () => {
    const pool = guessPool(entries);
    const ready = new Set(pool.slice(-3).map((item) => item.key));
    const rounds = buildGuessRounds(pool, 8, seeded(5), ready);
    expect(rounds).toHaveLength(8);
    expect(rounds.slice(0, 3).every((round) => ready.has(round.track.key))).toBe(true);
    expect(rounds.slice(3).some((round) => ready.has(round.track.key))).toBe(false);
  });

  it("no arma un juego con menos de 4 canciones", () => {
    expect(buildGuessRounds([track(1), track(2), track(3)])).toEqual([]);
  });

  it("el fragmento cae en la parte central aunque la canción sea corta", () => {
    expect(clipStart(200_000, () => 0)).toBe(50_000);
    expect(clipStart(200_000, () => 1)).toBe(110_000);
    expect(clipStart(70_000, () => 1) + GUESS_CLIP_MS).toBeLessThanOrEqual(70_000);
  });

  it("acertar rápido da más puntos y fallar no da nada", () => {
    expect(guessPoints(true, 0)).toBe(100);
    expect(guessPoints(true, 7_500)).toBe(50);
    expect(guessPoints(true, 60_000)).toBe(10);
    expect(guessPoints(false, 0)).toBe(0);
  });
});

describe("redescubre", () => {
  const entries: ListeningEntry[] = [
    ...Array.from({ length: 6 }, (_, i) => ({ id: `a${i}`, track: track(1), playedAt: now - 60 * DAY - i })),
    ...Array.from({ length: 4 }, (_, i) => ({ id: `b${i}`, track: track(2), playedAt: now - 40 * DAY - i })),
    // Muy escuchada pero sonó ayer: no es un redescubrimiento.
    ...Array.from({ length: 9 }, (_, i) => ({ id: `c${i}`, track: track(3), playedAt: now - (i === 0 ? DAY : 90 * DAY) })),
    // Solo dos veces: no basta.
    ...Array.from({ length: 2 }, (_, i) => ({ id: `d${i}`, track: track(4), playedAt: now - 100 * DAY - i })),
    { id: "y1", track: track(5), playedAt: now - 365 * DAY + 2 * DAY },
    { id: "y2", track: track(5), playedAt: now - 365 * DAY },
    { id: "y3", track: track(6), playedAt: now - 365 * DAY - 3 * DAY },
  ];

  it("solo trae lo que sonó 3+ veces y lleva un mes sin sonar, de más a menos escuchada", () => {
    expect(rediscover(entries, now).map((item) => item.track.key)).toEqual(["k1", "k2"]);
    expect(rediscover(entries, now)[0].plays).toBe(6);
  });

  it("hace un año: lo que sonó alrededor de esta fecha el año pasado", () => {
    expect(aYearAgo(entries, now)).toEqual([track(5), track(6)]);
  });

  it("describe el tiempo en palabras", () => {
    expect(describeAgo(3 * DAY)).toBe("hace 3 días");
    expect(describeAgo(40 * DAY)).toBe("hace 5 semanas");
    expect(describeAgo(95 * DAY)).toBe("hace 3 meses");
    expect(describeAgo(400 * DAY)).toBe("hace más de un año");
  });
});

describe("tu reloj musical", () => {
  it("cuenta por día de la semana y hora y resume cada parte del día", () => {
    const monday8 = new Date(2026, 11, 14, 8, 30).getTime();
    const friday22 = new Date(2026, 11, 11, 22, 10).getTime();
    const entries: ListeningEntry[] = [
      ...Array.from({ length: 30 }, (_, i) => ({ id: `m${i}`, track: track(i % 3), playedAt: monday8 + i })),
      ...Array.from({ length: 5 }, (_, i) => ({ id: `f${i}`, track: track(7), playedAt: friday22 + i })),
    ];
    const clock = musicClock(entries, now);
    expect(clock.total).toBe(35);
    expect(clock.grid[0][8]).toBe(30);
    expect(clock.grid[4][22]).toBe(5);
    expect(clock.peakHour).toBe(8);
    expect(clock.peakDay).toBe(0);
    const morning = clock.dayparts.find((part) => part.id === "manana");
    expect(morning?.plays).toBe(30);
    expect(morning?.tracks).toHaveLength(3);
    expect(clock.dayparts.find((part) => part.id === "noche")?.topArtist).toBe("Artista 1");
    expect(clock.dayparts.find((part) => part.id === "madrugada")?.plays).toBe(0);
  });

  it("sin historial no inventa una hora pico", () => {
    const clock = musicClock([], now);
    expect(clock.peakHour).toBeNull();
    expect(clock.max).toBe(0);
  });

  it("partes del día, días y horas en español", () => {
    expect(daypartOf(3)).toBe("madrugada");
    expect(daypartOf(6)).toBe("manana");
    expect(daypartOf(18)).toBe("tarde");
    expect(daypartOf(23)).toBe("noche");
    expect(weekdayIndex(new Date(2026, 11, 20))).toBe(6);
    expect(formatHour(0)).toBe("12 a. m.");
    expect(formatHour(15)).toBe("3 p. m.");
  });
});

describe("lista a la medida", () => {
  const library = Array.from({ length: 120 }, (_, i) => track(i, 150_000 + ((i * 7919) % 150) * 1_000));

  it("suma casi exactamente el tiempo pedido, sin repetir canciones", () => {
    for (const minutes of [15, 30, 45, 90]) {
      const fitted = fitToDuration(library, minutes * 60_000, seeded(minutes));
      expect(Math.abs(fitted.totalMs - minutes * 60_000)).toBeLessThanOrEqual(30_000);
      expect(new Set(fitted.tracks.map((item) => item.key)).size).toBe(fitted.tracks.length);
      expect(fitted.tracks.reduce((sum, item) => sum + item.durationMs, 0)).toBe(fitted.totalMs);
    }
  });

  it("descarta canciones de menos de 1 min o de más de 12", () => {
    const fitted = fitToDuration([track(1, 30_000), track(2, 20 * 60_000), track(3, 180_000)], 10 * 60_000, seeded(1));
    expect(fitted.tracks.map((item) => item.key)).toEqual(["k3"]);
  });
});

describe("mezcla de dos", () => {
  it("lo común va primero, luego se turnan y nada se repite", () => {
    const a = [track(1), track(2), track(3), track(4)];
    const b = [track(3), track(10), track(11), track(1)];
    const blend = blendLists(a, b, 200, seeded(5));
    expect(blend.shared).toBe(2);
    expect(blend.tracks.slice(0, 2).map((item) => item.key).sort()).toEqual(["k1", "k3"]);
    expect(blend.tracks).toHaveLength(6);
    expect(new Set(blend.tracks.map((item) => item.key)).size).toBe(6);
  });

  it("respeta el límite", () => {
    const a = Array.from({ length: 50 }, (_, i) => track(i));
    const b = Array.from({ length: 50 }, (_, i) => track(100 + i));
    expect(blendLists(a, b, 30, seeded(2)).tracks).toHaveLength(30);
  });
});

describe("máquina del tiempo", () => {
  it("acepta un año o una década y arma búsquedas con filtro de año", () => {
    expect(isYearRange("1998")).toBe(true);
    expect(isYearRange("1990-1999")).toBe(true);
    expect(isYearRange("1999-1990")).toBe(false);
    // Desde 1950 (antes desde 1960).
    expect(isYearRange("1950")).toBe(true);
    expect(isYearRange("1949")).toBe(false);
    expect(rangeLabel("1950-1959")).toBe("los 50s");
    expect(isYearRange("year:1998")).toBe(false);
    expect(timeMachineQueries("1998")[0]).toBe("year:1998");
    expect(timeMachineQueries("malo")).toEqual([]);
    expect(rangeLabel("1980-1989")).toBe("los 80s");
    expect(rangeLabel("2004")).toBe("2004");
  });
});
