import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isTestAppId } from "@/lib/lab/flags";

describe("Laboratorio solo en ONDA Test", () => {
  it("reconoce solo el paquete de prueba", () => {
    expect(isTestAppId("app.onda.music.test")).toBe(true);
    expect(isTestAppId("app.onda.music")).toBe(false);
    expect(isTestAppId(null)).toBe(false);
  });

  it("los permisos nuevos (alarma, ubicación) van solo en el manifiesto de ONDA Test", () => {
    const main = readFileSync("android/app/src/main/AndroidManifest.xml", "utf8");
    const side = readFileSync("android/app/src/side/AndroidManifest.xml", "utf8");
    for (const permission of ["USE_EXACT_ALARM", "ACCESS_COARSE_LOCATION", "RECEIVE_BOOT_COMPLETED"]) {
      expect(main).not.toContain(permission);
      expect(side).toContain(permission);
    }
    expect(main).not.toContain("LabAlarmReceiver");
  });

  it("el motor y las entradas del menú dependen del interruptor", () => {
    const runtime = readFileSync("src/components/lab/LabRuntime.tsx", "utf8");
    expect(runtime).toMatch(/if \(!enabled\) return null;/);
    expect(readFileSync("src/components/Sidebar.tsx", "utf8")).toMatch(/\{labEnabled && \(/);
    expect(readFileSync("src/components/MusicApp.tsx", "utf8")).toMatch(/\{labEnabled && \(/);
  });
});
