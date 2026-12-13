import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guardianes de Android Auto y del temporizador mejorado: ambos cruzan
 * manifest/session/UI y son fáciles de romper en una fusión futura.
 */

const read = (rel: string) => readFileSync(join(__dirname, "..", rel), "utf8");

describe("Android Auto (MediaLibrarySession)", () => {
  it("el manifest declara la app automotive de tipo media", () => {
    const manifest = read("android/app/src/main/AndroidManifest.xml");
    expect(manifest).toContain("com.google.android.gms.car.application");
    expect(manifest).toContain("automotive_app_desc");
    const desc = read("android/app/src/main/res/xml/automotive_app_desc.xml");
    expect(desc).toContain('name="media"');
  });

  it("el servicio expone el árbol de navegación y resuelve items", () => {
    const svc = read("android/app/src/main/java/app/onda/music/OndaPlaybackService.java");
    expect(svc).toContain("extends MediaLibraryService");
    expect(svc).toContain("onGetLibraryRoot");
    expect(svc).toContain("onGetChildren");
    expect(svc).toContain("DEFAULT_SESSION_AND_LIBRARY_COMMANDS");
    expect(svc).toContain("\"onda.track.\"");
    expect(svc).toContain("resolveAutoItem");
  });
});

describe("temporizador mejorado", () => {
  it("la UI ofrece 'Fin de la canción' y muestra el estado", () => {
    const ui = read("src/components/ui.tsx");
    expect(ui).toContain("Fin de la canción");
    expect(ui).toContain("endOfTrack");
    expect(ui).toContain("setSleepTimer(-1)");
  });

  it("el puente nativo y el servicio aceptan el sentinel -1", () => {
    expect(read("src/hooks/native-player.tsx")).toContain('control("sleep", -1)');
    const svc = read("android/app/src/main/java/app/onda/music/OndaPlaybackService.java");
    expect(svc).toContain("SLEEP_END_OF_TRACK");
    expect(svc).toContain("beginSleepFade");
  });

  it("«fin de la canción» pausa EXACTO en el borde y no pelea con el crossfade", () => {
    const svc = read("android/app/src/main/java/app/onda/music/OndaPlaybackService.java");
    // Media3 pausa en el borde del item, sin dejar arrancar la siguiente.
    expect(svc).toContain("setPauseAtEndOfMediaItems(atEnd)");
    expect(svc).toContain("applySleepPauseAtEnd()");
    // La pausa de borde apaga el temporizador; una pausa manual no lo toca.
    expect(svc).toContain("PLAY_WHEN_READY_CHANGE_REASON_END_OF_MEDIA_ITEM");
    // Con el temporizador de fin de canción NO se arman fundidos nuevos.
    expect(svc).toContain("if (sleepAt == SLEEP_END_OF_TRACK) return;");
    // Un fundido que el temporizador por minutos cortaría no debe empezar.
    expect(svc).toContain("sleepBeforeFadeEnds");
  });

  it("el motor web tiene respaldo por intervalo (setTimeout atrasado con pantalla apagada)", () => {
    const web = read("src/hooks/player.tsx");
    const effect = web.slice(web.indexOf("Temporizador de apagado"));
    expect(effect).toContain("window.setInterval");
    expect(effect).toContain("Date.now() >= at");
  });
});
