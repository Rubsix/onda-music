import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Guardián del arranque sin conexión: entrar a oír lo descargado jamás debe romperse. */

const read = (rel: string) => readFileSync(join(__dirname, "..", rel), "utf8");

describe("arranque del APK sin internet", () => {
  it("ningún init nativo puede dejar la app en negro: React siempre monta", () => {
    const boot = read("mobile/main.tsx");
    expect(boot).toContain('guard(initializeClientSession(), "sesión")');
    expect(boot).toContain('guard(initializeConnectivity(), "conectividad")');
    expect(boot).toContain('guard(initializeDownloads(), "descargas")');
    expect(boot).toContain('console.warn("[bootstrap] listeners fallaron:');
  });

  it("el índice de guardados tiene foto local en Android (arranque frío sin bridge)", () => {
    const offline = read("src/lib/offline.ts");
    expect(offline).toContain('const LS_SNAPSHOT_KEY = "onda.offline.snapshot"');
    expect(offline).toContain("localStorage.setItem(LS_SNAPSHOT_KEY");
    expect(offline).toContain("localStorage.getItem(LS_SNAPSHOT_KEY)");
  });

  it("AppGate sigue declino directo al modo offline; Boot entra solo si la red falla", () => {
    const gate = read("src/components/AppGate.tsx");
    expect(gate).toContain("!online && saved.length > 0");
    expect(gate).toContain("<MusicApp startOffline");
    const app = read("src/components/MusicApp.tsx");
    expect(app).toContain("exitedOffline.current");
    expect(app).toContain("setOfflineMode(true);");
    expect(app).toContain("!isOnline()");
  });

  it("el modo offline tiene PRIORIDAD sobre la pantalla de error de sesión", () => {
    // Bug vc61: «Entrar sin conexión» subía offlineMode pero el return de error
    // iba primero y la tapaba para siempre; el botón parecía no funcionar.
    const app = read("src/components/MusicApp.tsx");
    const offlineIdx = app.indexOf("if (offlineMode) {");
    const errorIdx = app.indexOf("if (error) {");
    expect(offlineIdx).toBeGreaterThanOrEqual(0);
    expect(errorIdx).toBeGreaterThanOrEqual(0);
    expect(offlineIdx).toBeLessThan(errorIdx);
  });

  it("la bandera de red no ignora el modo avión real (navigator.onLine)", () => {
    const conn = read("src/lib/connectivity.ts");
    expect(conn).toContain("nativeOnline && navigator.onLine");
  });
});
