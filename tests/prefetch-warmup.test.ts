import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guardianes de la turboprecarga: sello de frescura para saltar el probe,
 * precarga hacia atrás y al restaurar la app.
 */

const read = (rel: string) => readFileSync(join(__dirname, "..", rel), "utf8");
const resolver = read("android/app/src/main/java/app/onda/music/SongResolver.java");
const service = read("android/app/src/main/java/app/onda/music/OndaPlaybackService.java");

describe("menos espera al cargar", () => {
  it("las fuentes verificadas hace <90 s se saltan el probe del play", () => {
    expect(resolver).toContain("probeSkippable");
    expect(resolver).toContain("verifiedAtMs");
    expect(service).toContain("SongResolver.probeSkippable(");
    expect(service).toContain("playbackProbeSkippedMs");
  });

  it("markVerified estampa el sello de tiempo", () => {
    expect(resolver).toContain("confirmed.verifiedAtMs = System.currentTimeMillis()");
  });

  it("al abrir la app se precarga la pista restaurada y hacia atrás también", () => {
    expect(service).toContain("warmRestored();");
    expect(service).toContain("queue.get(index - 1)");
  });

  it("la cola de precargas tiene 10 huecos y resuelve 2 filas a la vez", () => {
    expect(resolver).toContain("new WarmupQueue(10, 2, warmExecutor)");
    expect(resolver).toContain("ThreadPoolExecutor(0, 3, 30");
  });

  it("la lógica del salto de probe tiene pruebas JVM", () => {
    expect(read("android/app/src/test/java/app/onda/music/SongResolverTest.java")).toContain(
      "freshVerifiedSourcesSkipThePlaybackProbe",
    );
  });
});
