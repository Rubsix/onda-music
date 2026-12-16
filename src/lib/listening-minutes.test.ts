import { describe, expect, it } from "vitest";
import { buildListeningMinutes } from "@/lib/listening-stats";

describe("minutos escuchados en vivo", () => {
  it("suma hoy, la semana (desde el lunes) y el mes con la duración de cada canción", () => {
    const now = new Date(2026, 11, 16, 20, 0); // miércoles 16 de diciembre
    const at = (day: number, hour = 10) => new Date(2026, 11, day, hour).getTime();
    const entries = [
      { playedAt: at(16), track: { durationMs: 240_000 } }, // hoy: 4 min
      { playedAt: at(14), track: { durationMs: 180_000 } }, // lunes: 3 min
      { playedAt: at(13), track: { durationMs: 600_000 } }, // domingo anterior: solo mes
      { playedAt: new Date(2026, 10, 30).getTime(), track: { durationMs: 600_000 } }, // otro mes
      { playedAt: at(16, 9), track: { durationMs: 0 } }, // sin duración: 3,5 min
    ];
    expect(buildListeningMinutes(entries, now)).toEqual({ today: 8, week: 11, month: 21 });
  });
});
