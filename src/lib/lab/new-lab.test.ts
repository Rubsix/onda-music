import { describe, expect, it } from "vitest";
import type { ListeningEntry } from "@/lib/listening-history";
import type { Track } from "@/lib/types";
import { musicPulse } from "./pulse";
import { secondChance } from "./second-chance";
import { roulettePool, rouletteQueue, spinRoulette } from "./roulette";
import { opensIn, readyCapsules, sealCapsule } from "./capsule";

const DAY = 86_400_000;
const NOW = new Date(2026, 11, 22, 18, 0).getTime();
const track = (key: string, artist = key, durationMs = 180_000): Track => ({ key, spotifyId: null, uri: null, title: key, artists: [{ id: null, name: artist }], album: null, image: null, durationMs, explicit: false });
let n = 0;
const entry = (t: Track, playedAt: number): ListeningEntry => ({ id: String(n++), track: t, playedAt });

describe("Tus números", () => {
  it("cuenta la racha, los minutos de hoy y compara semanas", () => {
    const a = track("a"), b = track("b");
    const entries = [
      entry(a, NOW - 1 * 3600_000), entry(a, NOW - 2 * 3600_000), entry(b, NOW - 3 * 3600_000),
      entry(a, NOW - 1 * DAY), entry(b, NOW - 2 * DAY),
      entry(a, NOW - 9 * DAY),
    ];
    const pulse = musicPulse(entries, NOW);
    expect(pulse.streak).toBe(3);
    expect(pulse.todayPlays).toBe(3);
    expect(pulse.todayMinutes).toBe(9);
    expect(pulse.weekMinutes).toBe(15);
    expect(pulse.lastWeekMinutes).toBe(3);
    expect(pulse.weekChange).toBe(400);
    expect(pulse.todayTop?.track.key).toBe("a");
  });

  it("la racha no se rompe por la mañana si ayer sí hubo música", () => {
    const pulse = musicPulse([entry(track("a"), NOW - DAY), entry(track("a"), NOW - 2 * DAY)], NOW);
    expect(pulse.streak).toBe(2);
    expect(pulse.bestStreak).toBe(2);
  });

  it("solo llama «nuevos» a artistas recientes si el historial es más antiguo", () => {
    const old = entry(track("x", "Viejo"), NOW - 100 * DAY);
    const recent = entry(track("y", "Nuevo"), NOW - 3 * DAY);
    expect(musicPulse([old, recent], NOW).newArtists).toEqual(["Nuevo"]);
    expect(musicPulse([recent], NOW).newArtists).toEqual([]);
  });
});

describe("Dales otra oportunidad", () => {
  it("elige artistas que casi no suenan y que no sonaron esta semana", () => {
    const fav = track("fav", "Favorito");
    const entries = [
      ...Array.from({ length: 6 }, (_, i) => entry(fav, NOW - i * DAY)),
      entry(track("rara", "Raro"), NOW - 20 * DAY),
      entry(track("reciente", "Reciente"), NOW - 2 * DAY),
    ];
    expect(secondChance(entries, NOW).map((item) => item.key)).toEqual(["rara"]);
  });
});

describe("Ruleta musical", () => {
  const pool = roulettePool([entry(track("mucho"), 1), entry(track("mucho"), 2), entry(track("mucho"), 3), entry(track("mucho"), 4), entry(track("poco"), 5)]);

  it("favorece lo que menos suena y no repite la última", () => {
    expect(spinRoulette(pool, () => 0.0)?.key).toBe("mucho");
    expect(spinRoulette(pool, () => 0.99)?.key).toBe("poco");
    expect(spinRoulette(pool, () => 0.0, "mucho")?.key).toBe("poco");
  });

  it("la cola empieza por la elegida y no repite", () => {
    const queue = rouletteQueue(track("poco"), pool, () => 0.5);
    expect(queue[0].key).toBe("poco");
    expect(new Set(queue.map((item) => item.key)).size).toBe(queue.length);
  });
});

describe("Cápsula del tiempo", () => {
  it("queda sellada hasta la fecha y no guarda más que la canción", () => {
    const capsule = sealCapsule({ ...track("c"), videoId: "secreto" } as Track, "  Hola futuro  ", 7, NOW);
    expect(capsule.message).toBe("Hola futuro");
    expect("videoId" in capsule.track).toBe(false);
    expect(readyCapsules([capsule], NOW + 6 * DAY)).toEqual([]);
    expect(readyCapsules([capsule], NOW + 7 * DAY)).toHaveLength(1);
    expect(readyCapsules([{ ...capsule, openedAt: NOW }], NOW + 8 * DAY)).toEqual([]);
    expect(opensIn(capsule, NOW)).toBe("en 7 días");
    expect(opensIn(sealCapsule(track("d"), "", 365, NOW), NOW)).toBe("en 1 año");
  });
});
