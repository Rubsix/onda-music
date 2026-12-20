import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guardianes del emparejamiento canción↔video (SongScorer) y de la firma release.
 */

const read = (rel: string) => readFileSync(join(__dirname, "..", rel), "utf8");
const java = (name: string) => read(`android/app/src/main/java/app/onda/music/${name}`);

describe("SongScorer: emparejamiento sin latencia extra", () => {
  it("los dos buscadores puntúan y filtran con SongScorer", () => {
    for (const file of ["YoutubeExtractor.java", "NativeYoutube.java"]) {
      expect(java(file)).toContain("SongScorer.score(");
      expect(java(file)).toContain("SongScorer.accepts");
    }
  });

  it("el scorer tiene rechazo duro por duración y penalización de versiones", () => {
    const scorer = java("SongScorer.java");
    expect(scorer).toContain("DURATION_HARD_RATIO");
    expect(scorer).toContain("VERSION_WORDS");
    expect(scorer).toContain("ACCEPT_THRESHOLD");
    expect(scorer).toContain("VERSION = 14");
    expect(scorer).toContain("LIVE_WORDS");
    expect(scorer).toContain("artistCoverage < 0.5");
    expect(scorer).toContain("HARD_VERSION_WORDS");
  });

  it("la carrera de búsqueda lanza primero el catálogo innertube", () => {
    const resolver = java("SongResolver.java");
    const inner = resolver.indexOf('"innertube-search"');
    const newpipe = resolver.indexOf('"newpipe-search"');
    expect(inner).toBeGreaterThan(-1);
    expect(newpipe).toBeGreaterThan(-1);
    expect(inner).toBeLessThan(newpipe);
  });

  it("la huella del caché incluye la versión del scorer (invalida matches viejos)", () => {
    expect(java("SongResolver.java")).toContain("SongScorer.VERSION");
  });

  it("el cliente nativo consulta el catálogo de canciones de YouTube Music (paridad con la web)", () => {
    const innertube = java("NativeYoutube.java");
    expect(innertube).toContain("searchMusicSongs");
    expect(innertube).toContain("WEB_REMIX");
    expect(innertube).toContain("EgWKAQIIAWoKEAkQBRAKEAMQBA==");
    expect(innertube).toContain("musicResponsiveListItemRenderer");
    expect(innertube).toContain("true, wantedAlbum");
    expect(innertube.indexOf("searchMusicSongs(track, query)")).toBeLessThan(
      innertube.indexOf('searchVideos(track, query + " audio")'),
    );
  });

  it("el puntaje premia el catálogo oficial de canciones", () => {
    const scorer = java("SongScorer.java");
    expect(scorer).toContain("boolean fromMusicCatalog");
    expect(scorer).toContain("if (fromMusicCatalog) points += 5;");
    expect(scorer).toContain("coreCoverage * 55.0 + titleCoverage * 10.0");
  });

  it("hay pruebas JVM del scorer que corre el CI", () => {
    const test = read("android/app/src/test/java/app/onda/music/SongScorerTest.java");
    expect(test).toContain("durationHardRejectsUnrelatedContent");
    expect(test).toContain("unwantedVariantsAreRejected");
    expect(test).toContain("featuredArtistsAndAlbumSuffixDoNotRejectTheMatchingCoreTitle");
  });

  it("el resolver web conserva etiquetas de versión, valida score mínimo e invalida la caché anterior", () => {
    const server = read("src/lib/youtube-server.ts");
    expect(server).toContain("MATCHER_VERSION = 11");
    expect(server).toContain("LIVE_MARKERS");
    expect(server).toContain("MIN_MATCH_SCORE = 60");
    expect(server).toContain("VERSION_MARKERS");
    expect(server).toContain("scoreYoutubeCandidate");
    expect(server).not.toContain("replace(/\\(.*?\\)|\\[.*?\\]/g");
    expect(server).toContain("|${norm(album)}|");
    expect(read("src/app/api/yt/resolve/route.ts")).toContain('sp.get("al")');
    expect(read("src/hooks/player.tsx")).toContain("al: t.album?.name ?? \"\"");
    expect(read("src/hooks/player.tsx")).toContain("onda.v2.");
  });
});

describe("APK release firmada", () => {
  it("gradle firma el buildTypes.release con la llave persistente", () => {
    const gradle = read("android/app/build.gradle");
    expect(gradle).toMatch(/signingConfigs \{[\s\S]*release \{/);
    expect(gradle).toContain("signingConfig signingConfigs.release");
  });

  it("el CI compila y publica el APK release como Release, sin depender de artefactos", () => {
    const workflow = read(".github/workflows/android.yml");
    expect(workflow).toContain(":app:assembleRelease");
    expect(workflow).toContain('cp android/app/build/outputs/apk/release/app-release.apk "update-feed/ONDA-$code.apk"');
    expect(workflow).toContain("gh release create");
    // GitHub no admite aritmética en sus expresiones: el código de versión se calcula en el shell.
    expect(workflow).not.toMatch(/\$\{\{[^}]*\+[^}]*\}\}/);
  });

  it("solo publica una versión nueva cuando el commit lleva «[apk]» o se lanza a mano", () => {
    const workflow = read(".github/workflows/android.yml");
    expect(workflow).toContain("contains(github.event.head_commit.message, '[apk]')");
    expect(workflow).toContain("github.event_name == 'workflow_dispatch'");
    expect(workflow).toContain("--notes-file release-notes.md");
  });
});
