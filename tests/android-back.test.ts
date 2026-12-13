import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const main = readFileSync(join(ROOT, "mobile/main.tsx"), "utf8");
const musicApp = readFileSync(join(ROOT, "src/components/MusicApp.tsx"), "utf8");
const backHook = readFileSync(join(ROOT, "src/hooks/useAndroidBack.ts"), "utf8");
const confirm = readFileSync(join(ROOT, "src/components/ConfirmDialog.tsx"), "utf8");
const jam = readFileSync(join(ROOT, "src/components/Jam.tsx"), "utf8");

describe("Botón de atrás de Android gobierna la app", () => {
  it("los consumidores por prioridad siguen primero; después el shell (pila de vistas)", () => {
    expect(backHook).toContain("export function handleAndroidBack()");
    expect(backHook).toContain("b.priority - a.priority || b.order - a.order");
    expect(backHook).toContain("export function setAndroidShellBackHandler");
    expect(backHook.indexOf("sorted.some"), "el shell responde tras los modales").toBeLessThan(
      backHook.indexOf("shellHandler()"),
    );
  });

  it("hay UNA sola suscripción a backButton, en el bootstrap móvil, y minimiza solo en la raíz", () => {
    expect(main).toContain('App.addListener("backButton"');
    expect(main).toContain("if (!handleAndroidBack()) void App.minimizeApp()");
    expect(musicApp, "MusicApp no duplica la suscripción").not.toContain('App.addListener("backButton"');
    expect(musicApp).not.toContain("exitApp");
  });

  it("MusicApp aporta su pila de vistas como handler de shell (atrás vuelve, no sale)", () => {
    expect(musicApp).toContain("setAndroidShellBackHandler(() => backRef.current())");
    expect(musicApp).toContain("if (index > 0)");
    expect(musicApp.indexOf("go(-1)"), "pop de la pila interna").toBeGreaterThan(musicApp.indexOf("if (index > 0)"));
  });

  it("los diálogos de confirmación cancelan con atrás", () => {
    expect(confirm).toContain("useAndroidBack(open,");
    expect(confirm).toContain("onCancel(); return true;");
  });

  it("el modal del Jam sigue cerrándose con atrás", () => {
    expect(jam).toContain("useAndroidBack(modalOpen,");
  });
});
