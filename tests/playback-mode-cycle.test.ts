import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { nextPlaybackMode, PLAYBACK_MODE_CYCLE } from "@/lib/shuffle-modes";
import type { ShuffleMode } from "@/lib/types";

/**
 * Descargas offline: la pantalla «Sonando» cicla los modos con un botón. Sin
 * conexión, Full Random (que consulta Spotify) fallaba y el ciclo se atascaba
 * en él: el usuario no podía salir del Modo Temática hasta «Orden normal».
 * Sin red el ciclo salta Full Random; los demás modos son 100% locales.
 */

const MODES: ShuffleMode[] = ["off", "shuffle", "smart", "thematic", "fullrandom"];

describe("nextPlaybackMode: el ciclo nunca atrapa al usuario sin conexión", () => {
  it("ciclo completo con red: off → shuffle → smart → thematic → fullrandom → off", () => {
    let mode: ShuffleMode = "off";
    const seen: ShuffleMode[] = [mode];
    for (let i = 0; i < PLAYBACK_MODE_CYCLE.length; i += 1) {
      mode = nextPlaybackMode(mode, true);
      seen.push(mode);
    }
    expect(seen).toEqual([...MODES, "off"]);
  });

  it("sin red se salta Full Random: thematic → off directamente", () => {
    expect(nextPlaybackMode("thematic", false)).toBe("off");
    expect(nextPlaybackMode("off", false)).toBe("shuffle");
    expect(nextPlaybackMode("smart", false)).toBe("thematic");
    expect(nextPlaybackMode("shuffle", false)).toBe("smart");
  });

  it("sin red el ciclo regresa al principio sin tocar Full Random", () => {
    let mode: ShuffleMode = "off";
    for (let i = 0; i < PLAYBACK_MODE_CYCLE.length + 1; i += 1) {
      mode = nextPlaybackMode(mode, false);
      expect(mode).not.toBe("fullrandom");
    }
  });

  it("Full Random activo y se va la red: el paso siguiente sigue a off", () => {
    expect(nextPlaybackMode("fullrandom", false)).toBe("off");
  });
});

describe("cableado del ciclo sin red en la pantalla «Sonando»", () => {
  const panel = readFileSync(path.join(__dirname, "../src/components/NowPlayingPanel.tsx"), "utf8");

  it("usa nextPlaybackMode con el estado real de conexión", () => {
    expect(panel).toContain("useOnline");
    expect(panel).toMatch(/nextPlaybackMode\(p\.shuffleMode, online\)/);
  });

  it("Descargas también tiene la barra de modos (antes solo existía en Me Gustas/playlists)", () => {
    const offline = readFileSync(path.join(__dirname, "../src/components/views/OfflineView.tsx"), "utf8");
    expect(offline).toContain("PlaylistModeBar");
    expect(offline).toMatch(/PlaylistModeBar tracks=\{tracks\}/);
  });

  it("las vistas siembran su lista canónica, nunca la cola transformada", () => {
    const liked = readFileSync(path.join(__dirname, "../src/components/views/LikedView.tsx"), "utf8");
    const playlist = readFileSync(path.join(__dirname, "../src/components/views/PlaylistView.tsx"), "utf8");
    expect(liked).toContain("modeBarTracks");
    expect(liked).toMatch(/PlaylistModeBar tracks=\{modeBarTracks\}/);
    expect(playlist).toContain("modeBarTracks");
    expect(playlist).toMatch(/PlaylistModeBar tracks=\{modeBarTracks\}/);
    // modeBarTracks nunca parte de la cola viva: solo de la lista real.
    const likedBlock = liked.slice(liked.indexOf("const modeBarTracks"), liked.indexOf("const modeBarTracks") + 700);
    const playlistBlock = playlist.slice(playlist.indexOf("const modeBarTracks"), playlist.indexOf("const modeBarTracks") + 700);
    expect(likedBlock).not.toContain("player.queue");
    expect(playlistBlock).not.toContain("player.queue");
  });
});
