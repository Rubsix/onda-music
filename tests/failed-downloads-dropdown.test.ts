import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Guardián del menú desplegable de descargas fallidas (vc60). */

const read = (rel: string) => readFileSync(join(__dirname, "..", rel), "utf8");

describe("menú desplegable de descargas fallidas", () => {
  const view = read("src/components/views/OfflineView.tsx");

  it("las fallidas salen de la cola activa y viven en un bloque plegable", () => {
    expect(view).toContain('aria-label="Descargas fallidas"');
    expect(view).toContain('aria-controls="descargas-fallidas-lista"');
    expect(view).toContain("aria-expanded={failedOpen}");
    // La cola principal solo lista trabajos activos.
    expect(view).toContain("{active.map((job) => {");
  });

  it("acciones en lote: reintentar todas y quitar todas", () => {
    expect(view).toContain("queueDownloads(failedJobs.map((job) => job.track))");
    expect(view).toContain("dismissDownload(job.key))))");
    expect(view).toContain("Quitar todas");
  });

  it("listas largas se acotan a 8 con expansor", () => {
    expect(view).toContain("failedJobs.slice(0, 8)");
    expect(view).toContain("setShowAllFailed(true)");
    expect(view).toContain("Ver las {failedJobs.length} fallidas");
  });
});
