import { describe, expect, it } from "vitest";
import { alarmMix } from "@/lib/lab/alarm-mix";
import type { ListeningEntry } from "@/lib/listening-history";
import type { Track } from "@/lib/types";

const track = (key: string) => ({ key, title: key, artists: [{ id: key, name: `A-${key}` }] }) as unknown as Track;
const play = (key: string, at: Date) => ({ id: `${key}-${at.getTime()}`, track: track(key), playedAt: at.getTime() }) as unknown as ListeningEntry;

describe("mix del despertador", () => {
  const now = new Date(2026, 11, 16, 21, 0);
  const morning = (day: number) => new Date(2026, 11, day, 6, 40);
  const night = (day: number) => new Date(2026, 11, day, 22, 10);

  it("prioriza lo que escuchas a la hora de la alarma y luego lo más repetido", () => {
    const history = [play("cafe", morning(14)), play("cafe", morning(15)), play("noche", night(14)), play("noche", night(15)), play("noche", night(13)), play("otra", night(12))];
    expect(alarmMix(history, 6, 30, now).map((item) => item.key)).toEqual(["cafe", "noche", "otra"]);
  });

  it("sin historial devuelve vacío (la vista completa con una búsqueda)", () => {
    expect(alarmMix([], 7, 0, now)).toEqual([]);
  });

  it("respeta el límite y no repite", () => {
    const history = Array.from({ length: 40 }, (_, i) => play(`k${i % 30}`, night(1 + (i % 10))));
    const mix = alarmMix(history, 7, 0, now, 25);
    expect(mix).toHaveLength(25);
    expect(new Set(mix.map((item) => item.key)).size).toBe(25);
  });
});

import { alarmMoment, describeAlarm } from "@/lib/lab/alarm-mix";

describe("día del despertador", () => {
  const now = new Date(2026, 11, 16, 21, 15);
  it("a las 6 de la mañana del día siguiente", () => {
    expect(alarmMoment(now, 6, 0, 1)).toEqual(new Date(2026, 11, 17, 6, 0));
    expect(alarmMoment(now, 6, 0, null)).toEqual(new Date(2026, 11, 17, 6, 0));
    expect(describeAlarm(new Date(2026, 11, 17, 6, 0), now)).toBe("mañana jueves 17 a las 6:00 · en 8 h 45 min");
  });
  it("hoy más tarde y pasado mañana", () => {
    expect(alarmMoment(now, 22, 30, null)).toEqual(new Date(2026, 11, 16, 22, 30));
    expect(alarmMoment(now, 6, 0, 2)).toEqual(new Date(2026, 11, 18, 6, 0));
    expect(describeAlarm(new Date(2026, 11, 18, 6, 0), now)).toMatch(/^pasado mañana viernes 18 a las 6:00/);
  });
});
