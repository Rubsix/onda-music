import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guardián del Buzón: el port de Master borró el archivo y todo el cableado
 * de MusicApp (igual que había borrado el control de tono/velocidad). Si una
 * fusión futura vuelve a enterrarlo, este test falla.
 */

const root = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

describe("pestaña Buzón restaurada", () => {
  it("el archivo de la vista existe", () => {
    expect(existsSync(join(root, "src/components/views/BuzonView.tsx"))).toBe(true);
  });

  it("MusicApp la importa, la renderiza y tiene la pestaña en la navegación", () => {
    const app = read("src/components/MusicApp.tsx");
    expect(app).toContain('import("@/components/views/BuzonView")');
    expect(app).toContain('{view.type === "buzon" && <BuzonView />}');
    // Por decisión del usuario (botonera recargada), el Buzón NO ocupa un icono
    // de la barra inferior: sigue siendo accesible desde el encabezado
    // (MailHistoryButton, «Mis dedicatorias») y por deep link ?buzon=1.
    expect(app).not.toContain('{ type: "buzon" as const, label:');
    expect(app).toContain("<MailHistoryButton />");
    expect(app).toContain("grid-cols-6");
    // La barra inferior tiene exactamente 6 entradas: una sola fila sin salto.
    const navBlock = app.slice(app.indexOf("const mobileNav = ["), app.indexOf("];", app.indexOf("const mobileNav = [")));
    expect(navBlock.match(/label: /g) ?? []).toHaveLength(6);
  });

  it("el tipo View, los deep links y VIEW_TYPES lo conocen", () => {
    expect(read("src/lib/types.ts")).toContain('{ type: "buzon" }');
    const app = read("src/components/MusicApp.tsx");
    expect(app).toContain('"buzon"');
    expect(app).toContain('"trash"');
    expect(app).toContain('"?buzon=1"');
    expect(app).toContain('"?trash=1"');
    expect(app).toContain('q.get("buzon")');
    expect(app).toContain('q.get("trash")');
  });
});
