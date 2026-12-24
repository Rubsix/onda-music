import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EXTRAS_CHANNELS, GRADUATED_LAB_CARDS, isTestAppId } from "@/lib/lab/flags";

describe("Laboratorio solo en ONDA Test", () => {
  it("reconoce solo el paquete de prueba", () => {
    expect(isTestAppId("app.onda.music.test")).toBe(true);
    expect(isTestAppId("app.onda.music")).toBe(false);
    expect(isTestAppId(null)).toBe(false);
  });

  it("los permisos de los Extras (alarma, ubicación) van en el manifiesto principal, para la app oficial", () => {
    const main = readFileSync("android/app/src/main/AndroidManifest.xml", "utf8");
    for (const permission of ["USE_EXACT_ALARM", "ACCESS_COARSE_LOCATION", "RECEIVE_BOOT_COMPLETED"]) expect(main).toContain(permission);
    expect(main).toContain("LabAlarmReceiver");
  });

  it("el Laboratorio completo es de ONDA Test; la oficial solo ve Extras y la web nada", () => {
    expect(EXTRAS_CHANNELS).toEqual(["android"]);
    for (const id of ["car-mode", "translated-lyrics", "fusion", "alarm", "gestures"]) expect(GRADUATED_LAB_CARDS.has(id)).toBe(true);
    for (const id of ["visualizer", "devices"]) expect(GRADUATED_LAB_CARDS.has(id)).toBe(false);
    const runtime = readFileSync("src/components/lab/LabRuntime.tsx", "utf8");
    expect(runtime).toMatch(/if \(access === "none"\) return null;/);
    expect(readFileSync("src/components/Sidebar.tsx", "utf8")).toMatch(/\{labEnabled && \(/);
    expect(readFileSync("src/components/MusicApp.tsx", "utf8")).toMatch(/\{labEnabled && \(/);
    // El duelo del Jam también pasó a la oficial (vive en el panel del Jam).
    expect(GRADUATED_LAB_CARDS.has("jam-duel")).toBe(true);
    expect(readFileSync("src/components/Jam.tsx", "utf8")).toMatch(/useLabFeature\("jam-duel"\)/);
  });
});
