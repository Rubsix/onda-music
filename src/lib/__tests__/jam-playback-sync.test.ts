import { describe, expect, it } from "vitest";
import {
  JAM_POSITION_DRIFT_THRESHOLD_MS,
  JAM_POSITION_SEEK_COOLDOWN_MS,
  shouldHardSyncJamPosition,
} from "@/lib/jam-playback-sync";

describe("Jam position correction", () => {
  it("does not seek for ordinary network/timer jitter", () => {
    expect(shouldHardSyncJamPosition(10_000, 10_000 + JAM_POSITION_DRIFT_THRESHOLD_MS, false, 0, 10_000)).toBe(false);
  });

  it("waits until playback has buffered before correcting position", () => {
    expect(shouldHardSyncJamPosition(1_000, 9_000, true, 0, 10_000)).toBe(false);
  });

  it("corrects material drift once, then enforces a cooldown", () => {
    expect(shouldHardSyncJamPosition(1_000, 7_000, false, 0, 10_000)).toBe(true);
    expect(shouldHardSyncJamPosition(1_000, 9_000, false, 10_000, 10_000 + JAM_POSITION_SEEK_COOLDOWN_MS - 1)).toBe(false);
    expect(shouldHardSyncJamPosition(1_000, 9_000, false, 10_000, 10_000 + JAM_POSITION_SEEK_COOLDOWN_MS)).toBe(true);
  });

  it("ignores invalid positions", () => {
    expect(shouldHardSyncJamPosition(Number.NaN, 8_000, false, 0, 10_000)).toBe(false);
  });
});

import {
  JAM_NUDGE_MAX,
  clampJamLatency,
  createJamClock,
  jamTargetPositionMs,
  planJamCorrection,
} from "@/lib/jam-playback-sync";

describe("reloj del Jam", () => {
  it("usa la muestra con el viaje más corto", () => {
    const clock = createJamClock();
    expect(clock.ready()).toBe(false);
    expect(clock.offsetMs()).toBe(0);
    clock.add(1_000, 1_400, 5_200); // viaje lento: 4000 ± 200
    clock.add(2_000, 2_100, 6_080); // viaje rápido: 4030
    expect(clock.ready()).toBe(true);
    expect(clock.offsetMs()).toBe(4_030);
    expect(clock.now(10_000)).toBe(14_030);
  });
  it("ignora respuestas sin hora del servidor (servidor antiguo)", () => {
    const clock = createJamClock();
    clock.add(1_000, 1_100, undefined);
    expect(clock.ready()).toBe(false);
  });
});

describe("posición del anfitrión", () => {
  it("proyecta desde el momento de la medida y suma el ajuste manual", () => {
    expect(jamTargetPositionMs({ positionMs: 10_000, positionAt: 1_000, beatAt: 1_300 }, 1_500)).toBe(10_500);
    expect(jamTargetPositionMs({ positionMs: 10_000, beatAt: 1_000 }, 1_500, 200)).toBe(10_700);
    expect(jamTargetPositionMs({ positionMs: 10_000, positionAt: 1_000, paused: true }, 9_000, 200)).toBe(10_000);
    expect(jamTargetPositionMs({ positionMs: 19_900, positionAt: 1_000 }, 2_000, 0, 20_000)).toBe(19_750);
  });
  it("limita el ajuste manual a ±500 ms en pasos de 50", () => {
    expect(clampJamLatency(130)).toBe(150);
    expect(clampJamLatency(-900)).toBe(-500);
    expect(clampJamLatency("x")).toBe(0);
  });
});

describe("corrección sin saltos", () => {
  it("no toca nada con diferencias mínimas ni en pausa", () => {
    expect(planJamCorrection(10_000, 10_040, false, false, 0, 50_000)).toEqual({ kind: "none", rate: 1 });
    expect(planJamCorrection(10_000, 10_400, false, true, 0, 50_000)).toEqual({ kind: "none", rate: 1 });
  });
  it("acelera o frena en proporción, hasta un 4 %", () => {
    expect(planJamCorrection(10_000, 10_300, false, false, 0, 50_000)).toEqual({ kind: "nudge", rate: 1 + JAM_NUDGE_MAX });
    expect(planJamCorrection(10_300, 10_000, false, false, 0, 50_000)).toEqual({ kind: "nudge", rate: 1 - JAM_NUDGE_MAX });
    const gentle = planJamCorrection(10_000, 10_090, false, false, 0, 50_000);
    expect(gentle.kind).toBe("nudge");
    expect(gentle.rate).toBeGreaterThan(1);
    expect(gentle.rate).toBeLessThan(1 + JAM_NUDGE_MAX);
  });
  it("salta con diferencias grandes, y entre saltos se acerca sin saltar", () => {
    expect(planJamCorrection(0, 5_000, false, false, 0, 50_000).kind).toBe("seek");
    expect(planJamCorrection(0, 5_000, false, false, 48_000, 50_000)).toEqual({ kind: "nudge", rate: 1 + JAM_NUDGE_MAX });
  });
});
