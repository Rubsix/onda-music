import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Guardián del botón masivo de reintento y de la etiqueta accesible restaurada. */

const read = (rel: string) => readFileSync(join(__dirname, "..", rel), "utf8");

describe("reintentar todas las descargas fallidas", () => {
  const view = read("src/components/views/OfflineView.tsx");

  it("existe el botón condicionado a trabajos fallidos/cancelados", () => {
    expect(view).toContain('const failedJobs = jobs.filter((job) => job.status === "failed" || job.status === "cancelled")');
    expect(view).toContain("{failedJobs.length > 0 && <button");
    expect(view).toContain("queueDownloads(failedJobs.map((job) => job.track))");
    expect(view).toContain("Reintentar todas (");
  });

  it("los reintentos individuales se mantienen", () => {
    expect(view).toContain("queueDownloads([job.track])");
  });

  it("la etiqueta accesible del botón eliminar volvió a la tabla", () => {
    expect(view).toContain('removeLabel={selectedGroup && !selectedIsVirtual ? `Quitar ${selectedIsAlbum ? "del álbum" : "de la playlist"} (conservar archivo)` : "Eliminar archivo descargado"}');
  });
});
