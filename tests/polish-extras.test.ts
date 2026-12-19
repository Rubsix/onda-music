import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { centerSquare } from "@/lib/cover-image";

describe("pulido y extras", () => {
  it("la portada personalizada recorta un cuadrado centrado", () => {
    expect(centerSquare(1200, 800)).toEqual({ sx: 200, sy: 0, side: 800 });
    expect(centerSquare(500, 900)).toEqual({ sx: 0, sy: 200, side: 500 });
  });

  it("la playlist local permite cambiar y quitar la portada", () => {
    const view = readFileSync("src/components/views/PlaylistView.tsx", "utf8");
    expect(view).toContain("fileToCoverDataUrl(file)");
    // El cambio de portada vive en la hoja «Nombre y datos».
    expect(view).toContain("onPickCover={isLocal && !isManagedDaily ? pickCover : undefined}");
    expect(view).toContain("? removeCover : undefined");
    const details = readFileSync("src/components/PlaylistDetailsSheet.tsx", "utf8");
    expect(details).toContain("Cambiar portada");
    expect(details).toContain("Quitar portada propia");
  });

  it("la barra lateral de escritorio muestra fijados y carpetas", () => {
    const sidebar = readFileSync("src/components/Sidebar.tsx", "utf8");
    expect(sidebar).toContain("arrangeLibrary(organizable, organization)");
    expect(sidebar).toContain("Fijar arriba");
    expect(sidebar).toContain("Mover a carpeta");
    expect(sidebar).toContain("Eliminar carpeta");
  });
});
