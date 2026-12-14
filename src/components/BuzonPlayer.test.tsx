import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

vi.mock("next/script", async () => {
  const { useEffect } = await vi.importActual<typeof import("react")>("react");
  return {
    default: function MockScript({ onReady }: { onReady?: () => void }) {
      useEffect(() => {
        onReady?.();
        // The mocked external script remains loaded for this mounted page.
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);
      return null;
    },
  };
});

import BuzonPlayer from "./BuzonPlayer";

const flushPromises = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};
const DIRECT_AUDIO_URL = "/api/mail/audio?code=ABC123";
const PREVIEW_WATCHDOG_MS = 12_000;
const DIRECT_WATCHDOG_MS = 20_000;

describe("BuzonPlayer preview fallback", () => {
  let container: HTMLDivElement;
  let root: Root;
  let audioPlayMock: MockInstance<HTMLMediaElement["play"]>;
  const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

  beforeEach(() => {
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: true, media: "", onchange: null, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(() => false) })));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            ok: true,
            audiusPreviewAvailable: true,
            message: "Para ti",
            excerpt: null,
            lyrics: null,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => undefined);
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
    audioPlayMock = vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(() => Promise.resolve());
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = false;
  });

  it("cambia automáticamente a la ruta de audio del servidor si Audius falla", async () => {
    await act(async () => {
      root.render(<BuzonPlayer code="ABC123" />);
      await flushPromises();
    });

    const playButton = container.querySelector<HTMLButtonElement>('button[aria-label="Reproducir"]');
    expect(playButton).not.toBeNull();
    await act(async () => {
      playButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await flushPromises();
    });

    const audio = container.querySelector("audio");
    expect(audio?.getAttribute("src")).toContain("/api/mail/preview?code=ABC123");
    expect(audioPlayMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      Object.defineProperty(audio, "error", { configurable: true, value: { code: 2 } });
      audio?.dispatchEvent(new Event("error", { bubbles: true }));
      await flushPromises();
    });

    expect(audio?.getAttribute("src")).toBe(DIRECT_AUDIO_URL);
    expect(audioPlayMock).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain("Vista previa · máximo 0:30");
    expect(container.textContent).not.toContain("Título secreto");
    expect(container.querySelector("iframe, video")).toBeNull();
  });

  it("usa el proxy del servidor si el navegador rechaza Audius al iniciar", async () => {
    audioPlayMock.mockImplementationOnce(() => Promise.reject(new DOMException("Formato no admitido", "NotSupportedError")));
    await act(async () => {
      root.render(<BuzonPlayer code="ABC123" />);
      await flushPromises();
    });

    const playButton = container.querySelector<HTMLButtonElement>('button[aria-label="Reproducir"]');
    expect(playButton).not.toBeNull();
    await act(async () => {
      playButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await flushPromises();
    });

    const audio = container.querySelector("audio");
    expect(audio?.getAttribute("src")).toBe(DIRECT_AUDIO_URL);
    expect(audioPlayMock).toHaveBeenCalledTimes(2);
    expect(container.textContent).not.toContain("Título secreto");
    expect(container.querySelector("iframe, video")).toBeNull();
  });

  it("cambia a la ruta de audio del servidor si la preview no avanza", async () => {
    await act(async () => {
      root.render(<BuzonPlayer code="ABC123" />);
      await flushPromises();
    });

    vi.useFakeTimers();
    const playButton = container.querySelector<HTMLButtonElement>('button[aria-label="Reproducir"]');
    await act(async () => {
      playButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await flushPromises();
    });
    expect(container.querySelector("audio")?.getAttribute("src")).toContain("/api/mail/preview?code=ABC123");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(PREVIEW_WATCHDOG_MS);
      await flushPromises();
    });

    expect(container.querySelector("audio")?.getAttribute("src")).toBe(DIRECT_AUDIO_URL);
    expect(audioPlayMock).toHaveBeenCalledTimes(2);
    expect(container.textContent).not.toContain("Título secreto");
    expect(container.querySelector("iframe, video")).toBeNull();
  });

  it("fuerza una nueva resolución directa una vez y deja de cargar si también falla", async () => {
    await act(async () => {
      root.render(<BuzonPlayer code="ABC123" />);
      await flushPromises();
    });

    vi.useFakeTimers();
    const playButton = container.querySelector<HTMLButtonElement>('button[aria-label="Reproducir"]');
    await act(async () => {
      playButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await flushPromises();
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(PREVIEW_WATCHDOG_MS);
      await flushPromises();
    });
    expect(container.querySelector("audio")?.getAttribute("src")).toBe(DIRECT_AUDIO_URL);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(DIRECT_WATCHDOG_MS);
      await flushPromises();
    });
    expect(container.querySelector("audio")?.getAttribute("src")).toBe(`${DIRECT_AUDIO_URL}&retry=1`);
    expect(audioPlayMock).toHaveBeenCalledTimes(3);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(DIRECT_WATCHDOG_MS);
      await flushPromises();
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("No se pudo cargar el audio");
  });

  it("oculta el video de YouTube y lo controla con botones propios", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      ok: true,
      audioMode: "youtube",
      videoId: "abcdefghijk",
      audiusPreviewAvailable: false,
      message: null,
      excerpt: null,
      lyrics: null,
    }), { status: 200, headers: { "Content-Type": "application/json" } })));

    await act(async () => {
      root.render(<BuzonPlayer code="ABC123" />);
      await flushPromises();
    });

    const iframe = container.querySelector<HTMLIFrameElement>('iframe[title="Reproductor de YouTube"]');
    expect(iframe?.src).toContain("youtube.com/embed/abcdefghijk");
    const engine = iframe?.closest<HTMLElement>(".buzon-yt-engine");
    expect(engine?.dataset.visible).toBe("false");
    expect(engine?.getAttribute("aria-hidden")).toBe("true");
    expect(container.textContent).not.toContain("reproductor visible");
    expect(container.querySelector('button[aria-label="Reproducir"]')).not.toBeNull();
  });

  it("el botón propio reproduce y pausa el video oculto, y solo lo muestra si el navegador lo bloquea", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      ok: true,
      audioMode: "youtube",
      videoId: "abcdefghijk",
      audiusPreviewAvailable: false,
      message: "Para ti, con cariño",
      excerpt: null,
      lyrics: null,
    }), { status: 200, headers: { "Content-Type": "application/json" } })));
    let onStateChange: ((event: { data: number }) => void) | null = null;
    const playVideo = vi.fn();
    const pauseVideo = vi.fn();
    const Player = vi.fn(function PlayerMock(
      this: Record<string, unknown>,
      _iframe: HTMLIFrameElement,
      options: { events: { onReady: () => void; onStateChange: (event: { data: number }) => void } },
    ) {
      Object.assign(this, { playVideo, pauseVideo, seekTo: vi.fn(), getCurrentTime: () => 0, getDuration: () => 200, destroy: vi.fn() });
      onStateChange = options.events.onStateChange;
      queueMicrotask(options.events.onReady);
    });
    vi.stubGlobal("YT", { Player, PlayerState: { PLAYING: 1, PAUSED: 2, BUFFERING: 3, ENDED: 0, CUED: 5 } });

    await act(async () => {
      root.render(<BuzonPlayer code="ABC123" />);
      await flushPromises();
    });
    expect(container.querySelector("blockquote")?.getAttribute("aria-label")).toBe("Para ti, con cariño");

    vi.useFakeTimers();
    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="Reproducir"]')?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await flushPromises();
    });
    expect(playVideo).toHaveBeenCalledTimes(1);

    await act(async () => {
      onStateChange?.({ data: 1 });
      await flushPromises();
    });
    expect(container.querySelector<HTMLElement>(".buzon-record-stage")?.dataset.playing).toBe("true");
    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="Pausar"]')?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(pauseVideo).toHaveBeenCalledTimes(1);
    expect(container.querySelector<HTMLElement>(".buzon-yt-engine")?.dataset.visible).toBe("false");

    // Un navegador que ignora el play programático: se deja ver el reproductor.
    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="Reproducir"]')?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await vi.advanceTimersByTimeAsync(4_100);
    });
    expect(container.querySelector<HTMLElement>(".buzon-yt-engine")?.dataset.visible).toBe("true");
    expect(container.textContent).toContain("pulsa play en el reproductor");
  });

  it("mantiene cerrada una dedicatoria programada sin solicitar sus canciones", async () => {
    const availableAt = Date.now() + 60_000;
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      ok: false,
      reason: "scheduled",
      availableAt,
      theme: "birthday",
    }), { status: 423, headers: { "Content-Type": "application/json" } })));

    await act(async () => {
      root.render(<BuzonPlayer code="ABC123" />);
      await flushPromises();
    });

    expect(container.querySelector("main")?.getAttribute("data-mail-theme")).toBe("birthday");
    expect(container.textContent).toContain("Tu regalo aún está cerrado");
    expect(container.textContent).toContain("No se ha revelado ninguna canción");
    expect(container.querySelector("iframe, audio[src]")).toBeNull();
  });

  it("pide adivinar primero y permite revelar la canción después", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        ok: true,
        gate: "guess",
        clue: "La escuchamos en un viaje.",
        theme: "love",
      }), { status: 200, headers: { "Content-Type": "application/json" } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        ok: true,
        audioMode: "youtube",
        videoId: "abcdefghijk",
        audiusPreviewAvailable: false,
        message: null,
        excerpt: null,
        lyrics: null,
        theme: "love",
      }), { status: 200, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    await act(async () => {
      root.render(<BuzonPlayer code="ABC123" />);
      await flushPromises();
    });
    expect(container.textContent).toContain("La escuchamos en un viaje.");
    expect(container.querySelector("iframe")).toBeNull();

    const revealButton = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("revelar de todas formas"));
    await act(async () => {
      revealButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await flushPromises();
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const secondRequest = JSON.parse(String(fetchMock.mock.calls[1][1]?.body)) as Record<string, unknown>;
    expect(secondRequest).toMatchObject({ action: "open", code: "ABC123", skipGuess: true });
    expect(container.querySelector<HTMLIFrameElement>('iframe[title="Reproductor de YouTube"]')?.src).toContain("abcdefghijk");
  });

  it("conserva el tema visual después de una respuesta incorrecta", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        ok: true,
        gate: "guess",
        clue: "Una pista especial.",
        theme: "love",
      }), { status: 200, headers: { "Content-Type": "application/json" } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        ok: false,
        reason: "wrong_guess",
        clue: "Una pista especial.",
      }), { status: 403, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    await act(async () => {
      root.render(<BuzonPlayer code="ABC123" />);
      await flushPromises();
    });
    const input = container.querySelector<HTMLInputElement>("#mail-guess");
    const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    valueSetter?.call(input, "Respuesta equivocada");
    await act(async () => {
      input?.dispatchEvent(new Event("input", { bubbles: true }));
      await flushPromises();
    });

    const submitButton = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Comprobar y abrir"));
    await act(async () => {
      submitButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await flushPromises();
    });

    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toMatchObject({ guess: "Respuesta equivocada" });
    expect(container.querySelector("main")?.getAttribute("data-mail-theme")).toBe("love");
    expect(container.textContent).toContain("Todavía no es esa");
  });

  it("muestra la lista de una mini-mixtape y cambia de canción", async () => {
    vi.stubGlobal("fetch", vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { action?: string };
      if (body.action === "lyrics") {
        return new Response(JSON.stringify({ ok: true, lyrics: null }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (body.action === "resolve-track") {
        return new Response(JSON.stringify({ ok: true, track: {
          spTrackId: "9876543210",
          videoId: "zzzzzzzzzzz",
          title: "Segunda canción",
          artist: "Artista dos",
          message: "Para seguir.",
          durationMs: 180_000,
          coverUrl: null,
          excerptStartMs: null,
          excerptEndMs: null,
          audiusPreviewAvailable: false,
          lyrics: null,
          available: true,
        } }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({
      ok: true,
      audioMode: "youtube",
      videoId: "abcdefghijk",
      audiusPreviewAvailable: false,
      message: "Un regalo para ti.",
      excerpt: null,
      lyrics: null,
      theme: "friendship",
      collectionTitle: "Rutas compartidas",
      tracks: [
        {
          spTrackId: "0123456789",
          videoId: "abcdefghijk",
          title: "Primera canción",
          artist: "Artista uno",
          message: "Para empezar.",
          durationMs: 180_000,
          coverUrl: null,
          excerptStartMs: null,
          excerptEndMs: null,
          audiusPreviewAvailable: false,
          lyrics: null,
          available: true,
        },
        {
          spTrackId: "9876543210",
          videoId: "zzzzzzzzzzz",
          title: "Segunda canción",
          artist: "Artista dos",
          message: "Para seguir.",
          durationMs: 180_000,
          coverUrl: null,
          excerptStartMs: null,
          excerptEndMs: null,
          audiusPreviewAvailable: false,
          lyrics: null,
          available: true,
        },
      ],
    }), { status: 200, headers: { "Content-Type": "application/json" } });
    }));

    await act(async () => {
      root.render(<BuzonPlayer code="ABC123" />);
      await flushPromises();
    });
    expect(container.querySelector("main")?.getAttribute("data-mail-theme")).toBe("friendship");
    expect(container.textContent).toContain("Rutas compartidas");
    expect(container.textContent).toContain("Para empezar.");
    expect(container.querySelector<HTMLIFrameElement>('iframe[title="Reproductor de YouTube"]')?.src).toContain("abcdefghijk");

    const secondTrackButton = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Segunda canción"));
    await act(async () => {
      secondTrackButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await flushPromises();
    });

    expect(container.querySelector<HTMLIFrameElement>('iframe[title="Reproductor de YouTube"]')?.src).toContain("zzzzzzzzzzz");
    expect(secondTrackButton?.getAttribute("aria-current")).toBe("true");
    expect(container.textContent).toContain("Para seguir.");
  });

  it("resuelve y carga otra canción de la mini-mixtape al seleccionarla", async () => {
    const firstLyrics = {
      synced: true,
      lines: [{ startMs: 0, words: "Primera frase" }, { startMs: 10_000, words: "Segunda frase" }],
    };
    const secondLyrics = {
      synced: true,
      lines: [{ startMs: 0, words: "Nuevas letras de fondo" }, { startMs: 8_000, words: "Siguen las letras" }],
    };
    const openResult = {
      ok: true,
      audioMode: "youtube",
      videoId: "abcdefghijk",
      audiusPreviewAvailable: false,
      message: null,
      excerpt: null,
      lyrics: firstLyrics,
      collectionTitle: "Mixtape",
      activeTrackIndex: 0,
      tracks: [
        {
          spTrackId: "0123456789",
          videoId: "abcdefghijk",
          title: "Primera canción",
          artist: "Artista uno",
          message: null,
          durationMs: 180_000,
          coverUrl: null,
          excerptStartMs: null,
          excerptEndMs: null,
          audiusPreviewAvailable: false,
          lyrics: firstLyrics,
          available: true,
        },
        {
          spTrackId: "9876543210",
          videoId: null,
          title: "Segunda canción",
          artist: "Artista dos",
          message: null,
          durationMs: 180_000,
          coverUrl: null,
          excerptStartMs: null,
          excerptEndMs: null,
          audiusPreviewAvailable: false,
          lyrics: null,
          available: true,
        },
      ],
    };
    const resolvedTrack = {
      spTrackId: "9876543210",
      videoId: "zzzzzzzzzzz",
      title: "Segunda canción",
      artist: "Artista dos",
      message: null,
      durationMs: 180_000,
      coverUrl: null,
      excerptStartMs: null,
      excerptEndMs: null,
      audiusPreviewAvailable: false,
      lyrics: null,
      available: true,
    };
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { action?: string };
      const payload = body.action === "resolve-track"
        ? { ok: true, track: resolvedTrack }
        : body.action === "lyrics"
          ? { ok: true, lyrics: secondLyrics }
          : openResult;
      return new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    vi.stubGlobal("fetch", fetchMock);

    await act(async () => {
      root.render(<BuzonPlayer code="ABC123" />);
      await flushPromises();
    });
    expect(container.querySelector(".buzon-lyrics-drift")).not.toBeNull();

    const secondTrackButton = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Segunda canción"));
    await act(async () => {
      secondTrackButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await flushPromises();
    });

    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toMatchObject({
      action: "resolve-track",
      code: "ABC123",
      trackIndex: 1,
      retry: false,
    });
    expect(JSON.parse(String(fetchMock.mock.calls[2][1]?.body))).toMatchObject({
      action: "lyrics",
      code: "ABC123",
      trackIndex: 1,
    });
    expect(container.querySelector<HTMLIFrameElement>('iframe[title="Reproductor de YouTube"]')?.src).toContain("zzzzzzzzzzz");
    expect(container.textContent).toContain("Nuevas letras de fondo");
    expect(container.querySelector(".buzon-lyrics-stage")?.getAttribute("data-active-lyric-index")).toBe("0");
  });

  it("reanuda automáticamente una mini-mixtape al cambiar de pista mientras se escucha", async () => {
    const openResult = {
      ok: true,
      audioMode: "youtube",
      videoId: "abcdefghijk",
      audiusPreviewAvailable: false,
      message: null,
      excerpt: null,
      lyrics: null,
      collectionTitle: "Mixtape",
      activeTrackIndex: 0,
      tracks: [
        {
          spTrackId: "0123456789",
          videoId: "abcdefghijk",
          title: "Primera canción",
          artist: "Artista uno",
          message: null,
          durationMs: 180_000,
          coverUrl: null,
          excerptStartMs: null,
          excerptEndMs: null,
          audiusPreviewAvailable: false,
          lyrics: null,
          available: true,
        },
        {
          spTrackId: "9876543210",
          videoId: "zzzzzzzzzzz",
          title: "Segunda canción",
          artist: "Artista dos",
          message: null,
          durationMs: 180_000,
          coverUrl: null,
          excerptStartMs: null,
          excerptEndMs: null,
          audiusPreviewAvailable: false,
          lyrics: null,
          available: true,
        },
      ],
    };
    vi.stubGlobal("fetch", vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { action?: string };
      const payload = body.action === "lyrics" ? { ok: true, lyrics: null } : openResult;
      return new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } });
    }));

    type PlayerEvents = {
      onReady: () => void;
      onError: () => void;
      onStateChange: (event: { data: number }) => void;
    };
    type PlayerHandle = {
      getCurrentTime: ReturnType<typeof vi.fn>;
      getDuration: ReturnType<typeof vi.fn>;
      playVideo: ReturnType<typeof vi.fn>;
      pauseVideo: ReturnType<typeof vi.fn>;
      seekTo: ReturnType<typeof vi.fn>;
      destroy: ReturnType<typeof vi.fn>;
    };
    const players: Array<{
      playVideo: ReturnType<typeof vi.fn>;
      seekTo: ReturnType<typeof vi.fn>;
      onStateChange: PlayerEvents["onStateChange"];
      attachedToConnectedIframe: boolean;
    }> = [];
    const Player = vi.fn(function PlayerMock(
      this: PlayerHandle,
      iframe: HTMLIFrameElement,
      options: { events: PlayerEvents },
    ) {
      const handle: PlayerHandle = {
        getCurrentTime: vi.fn(() => 0),
        getDuration: vi.fn(() => 180),
        playVideo: vi.fn(),
        pauseVideo: vi.fn(),
        seekTo: vi.fn(),
        destroy: vi.fn(() => iframe.remove()),
      };
      Object.assign(this, handle);
      players.push({
        playVideo: handle.playVideo,
        seekTo: handle.seekTo,
        onStateChange: options.events.onStateChange,
        attachedToConnectedIframe: iframe.isConnected,
      });
      queueMicrotask(options.events.onReady);
    });
    vi.stubGlobal("YT", {
      Player,
      PlayerState: { PLAYING: 1, PAUSED: 2, BUFFERING: 3, ENDED: 0, CUED: 5 },
    });

    await act(async () => {
      root.render(<BuzonPlayer code="ABC123" />);
      await flushPromises();
    });
    expect(players).toHaveLength(1);
    expect(players[0].attachedToConnectedIframe).toBe(true);

    await act(async () => {
      players[0].onStateChange({ data: 1 });
      await flushPromises();
    });
    const findTrackButton = (title: string) => [...container.querySelectorAll("button")].find((button) => button.textContent?.includes(title));
    await act(async () => {
      findTrackButton("Segunda canción")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await flushPromises();
    });
    expect(players).toHaveLength(2);
    expect(players[1].attachedToConnectedIframe).toBe(true);
    expect(players[1].playVideo).toHaveBeenCalledTimes(1);
    expect(new URL(container.querySelector<HTMLIFrameElement>('iframe[title="Reproductor de YouTube"]')!.src).searchParams.get("autoplay")).toBe("1");

    await act(async () => {
      players[1].onStateChange({ data: 1 });
      await flushPromises();
    });
    await act(async () => {
      findTrackButton("Primera canción")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await flushPromises();
    });
    expect(players).toHaveLength(3);
    expect(players[2].attachedToConnectedIframe).toBe(true);
    expect(players[2].playVideo).toHaveBeenCalledTimes(1);
    expect(container.querySelector<HTMLIFrameElement>('iframe[title="Reproductor de YouTube"]')?.src).toContain("abcdefghijk");

    await act(async () => {
      players[2].onStateChange({ data: 0 });
      await flushPromises();
    });
    await act(async () => {
      findTrackButton("Primera canción")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await flushPromises();
    });
    expect(players[2].seekTo).toHaveBeenCalledWith(0, true);
    expect(players[2].playVideo).toHaveBeenCalledTimes(2);
  });

  it("permite reintentar una pista cuando la búsqueda temporal no encuentra fuente", async () => {
    const trackLyrics = { synced: true, lines: [{ startMs: 0, words: "Primera línea" }] };
    const openResult = {
      ok: true,
      audioMode: "youtube",
      videoId: "abcdefghijk",
      audiusPreviewAvailable: false,
      message: null,
      excerpt: null,
      lyrics: trackLyrics,
      collectionTitle: "Mixtape",
      activeTrackIndex: 0,
      tracks: [
        {
          spTrackId: "0123456789",
          videoId: "abcdefghijk",
          title: "Primera canción",
          artist: "Artista uno",
          message: null,
          durationMs: 180_000,
          coverUrl: null,
          excerptStartMs: null,
          excerptEndMs: null,
          audiusPreviewAvailable: false,
          lyrics: trackLyrics,
          available: true,
        },
        {
          spTrackId: "9876543210",
          videoId: null,
          title: "Segunda canción",
          artist: "Artista dos",
          message: null,
          durationMs: 180_000,
          coverUrl: null,
          excerptStartMs: null,
          excerptEndMs: null,
          audiusPreviewAvailable: false,
          lyrics: null,
          available: true,
        },
      ],
    };
    let mediaAttempts = 0;
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { action?: string };
      let payload: unknown = openResult;
      if (body.action === "resolve-track") {
        mediaAttempts += 1;
        payload = {
          ok: true,
          track: {
            ...openResult.tracks[1],
            videoId: mediaAttempts === 1 ? null : "zzzzzzzzzzz",
            lyrics: null,
            available: true,
          },
        };
      } else if (body.action === "lyrics") {
        payload = { ok: true, lyrics: null };
      }
      return new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    vi.stubGlobal("fetch", fetchMock);

    await act(async () => {
      root.render(<BuzonPlayer code="ABC123" />);
      await flushPromises();
    });
    const findSecondButton = () => [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Segunda canción"));
    await act(async () => {
      findSecondButton()?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await flushPromises();
    });
    expect(findSecondButton()?.textContent).toContain("Reintentar");
    expect(container.querySelector<HTMLIFrameElement>('iframe[title="Reproductor de YouTube"]')).toBeNull();

    await act(async () => {
      findSecondButton()?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await flushPromises();
    });
    expect(mediaAttempts).toBe(2);
    expect(JSON.parse(String(fetchMock.mock.calls[3][1]?.body))).toMatchObject({
      action: "resolve-track",
      code: "ABC123",
      trackIndex: 1,
      retry: true,
    });
    expect(container.querySelector<HTMLIFrameElement>('iframe[title="Reproductor de YouTube"]')?.src).toContain("zzzzzzzzzzz");
  });

  it("pasa al audio del servidor si el iframe de YouTube rechaza una canción", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      ok: true,
      audioMode: "youtube",
      videoId: "abcdefghijk",
      audiusPreviewAvailable: false,
      message: null,
      excerpt: null,
      lyrics: null,
    }), { status: 200, headers: { "Content-Type": "application/json" } })));

    let reportPlayerError: (() => void) | null = null;
    const youtubePlayer = {
      getCurrentTime: vi.fn(() => 0),
      getDuration: vi.fn(() => 180),
      destroy: vi.fn(),
    };
    const Player = vi.fn(function PlayerMock(
      this: typeof youtubePlayer,
      _iframe: HTMLIFrameElement,
      options: { events: { onReady: () => void; onStateChange: (event: { data: number }) => void; onError: () => void } },
    ) {
      Object.assign(this, youtubePlayer);
      reportPlayerError = options.events.onError;
      queueMicrotask(options.events.onReady);
    });
    vi.stubGlobal("YT", {
      Player,
      PlayerState: { PLAYING: 1, PAUSED: 2, BUFFERING: 3, ENDED: 0, CUED: 5 },
    });

    await act(async () => {
      root.render(<BuzonPlayer code="ABC123" />);
      await flushPromises();
    });
    expect(container.querySelector('iframe[title="Reproductor de YouTube"]')).not.toBeNull();

    await act(async () => {
      reportPlayerError?.();
      await flushPromises();
    });

    expect(container.querySelector('iframe[title="Reproductor de YouTube"]')).toBeNull();
    expect(container.querySelector("audio")?.getAttribute("src")).toBe("/api/mail/audio?code=ABC123&retry=1");
    expect(audioPlayMock).toHaveBeenCalledTimes(1);
  });

  it("sincroniza las letras con el reloj del iframe visible de YouTube", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      ok: true,
      audioMode: "youtube",
      videoId: "abcdefghijk",
      audiusPreviewAvailable: false,
      message: null,
      excerpt: null,
      lyrics: {
        synced: true,
        lines: [
          { startMs: 0, words: "Primera línea" },
          { startMs: 10_000, words: "Segunda línea" },
        ],
      },
    }), { status: 200, headers: { "Content-Type": "application/json" } })));

    let currentTime = 0;
    const clockPolls: Array<() => void> = [];
    vi.spyOn(window, "setInterval").mockImplementation((handler) => {
      clockPolls.push(() => handler());
      return 999_999 as unknown as ReturnType<typeof window.setInterval>;
    });
    const youtubePlayer = {
      getCurrentTime: vi.fn(() => currentTime),
      getDuration: vi.fn(() => 180),
      destroy: vi.fn(),
    };
    const Player = vi.fn(function PlayerMock(
      this: typeof youtubePlayer,
      _iframe: HTMLIFrameElement,
      options: {
        events: {
          onReady: () => void;
          onStateChange: (event: { data: number }) => void;
        };
      },
    ) {
      Object.assign(this, youtubePlayer);
      queueMicrotask(options.events.onReady);
    });
    vi.stubGlobal("YT", {
      Player,
      PlayerState: { PLAYING: 1, PAUSED: 2, BUFFERING: 3, ENDED: 0, CUED: 5 },
    });

    await act(async () => {
      root.render(<BuzonPlayer code="ABC123" />);
      await flushPromises();
    });

    expect(Player).toHaveBeenCalledTimes(1);
    const iframe = container.querySelector<HTMLIFrameElement>('iframe[title="Reproductor de YouTube"]');
    expect(new URL(iframe!.src).searchParams.get("enablejsapi")).toBe("1");
    const lyricsStage = container.querySelector<HTMLElement>(".buzon-lyrics-stage");
    expect(lyricsStage?.dataset.activeLyricIndex).toBe("0");
    expect(container.querySelector('[aria-label="Letra sincronizada con la canción"]')).toBeNull();
    const firstLine = [...container.querySelectorAll("p")].find((line) => line.textContent === "Primera línea");
    expect(firstLine?.className).toContain("text-white/[0.18]");
    expect(firstLine?.className).toContain("buzon-lyric-line");
    expect(clockPolls.length).toBeGreaterThan(0);

    await act(async () => {
      currentTime = 12;
      clockPolls.forEach((poll) => poll());
      await flushPromises();
    });

    expect(lyricsStage?.dataset.activeLyricIndex).toBe("1");
    const updatedFirstLine = [...container.querySelectorAll("p")].find((line) => line.textContent === "Primera línea");
    const secondLine = [...container.querySelectorAll("p")].find((line) => line.textContent === "Segunda línea");
    expect(updatedFirstLine?.className).toContain("text-white/[0.075]");
    expect(secondLine?.className).toContain("text-white/[0.18]");
    expect(updatedFirstLine).not.toBe(firstLine);
  });

  it("detiene el video exactamente al final del fragmento y vuelve a iniciar desde el comienzo del recorte", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      ok: true,
      audioMode: "youtube",
      videoId: "abcdefghijk",
      audiusPreviewAvailable: false,
      message: null,
      excerpt: { startMs: 15_000, endMs: 25_000 },
      lyrics: null,
    }), { status: 200, headers: { "Content-Type": "application/json" } })));

    let currentTime = 0;
    let onStateChange: ((event: { data: number }) => void) | null = null;
    const clockPolls: Array<() => void> = [];
    vi.spyOn(window, "setInterval").mockImplementation((handler) => {
      clockPolls.push(() => handler());
      return 999_999 as unknown as ReturnType<typeof window.setInterval>;
    });
    const seekTo = vi.fn((seconds: number) => { currentTime = seconds; });
    const pauseVideo = vi.fn();
    const youtubePlayer = {
      getCurrentTime: vi.fn(() => currentTime),
      getDuration: vi.fn(() => 180),
      seekTo,
      pauseVideo,
      destroy: vi.fn(),
    };
    const Player = vi.fn(function PlayerMock(
      this: typeof youtubePlayer,
      _iframe: HTMLIFrameElement,
      options: { events: { onReady: () => void; onStateChange: (event: { data: number }) => void } },
    ) {
      Object.assign(this, youtubePlayer);
      onStateChange = options.events.onStateChange;
      queueMicrotask(options.events.onReady);
    });
    vi.stubGlobal("YT", {
      Player,
      PlayerState: { PLAYING: 1, PAUSED: 2, BUFFERING: 3, ENDED: 0, CUED: 5 },
    });

    await act(async () => {
      root.render(<BuzonPlayer code="ABC123" />);
      await flushPromises();
    });

    const iframe = container.querySelector<HTMLIFrameElement>('iframe[title="Reproductor de YouTube"]');
    const iframeUrl = new URL(iframe!.src);
    expect(iframeUrl.searchParams.get("start")).toBe("15");
    expect(iframeUrl.searchParams.has("end")).toBe(false);
    expect(seekTo).toHaveBeenCalledWith(15, true);

    await act(async () => {
      onStateChange?.({ data: 1 });
      currentTime = 24.95;
      clockPolls.forEach((poll) => poll());
      await flushPromises();
    });
    expect(pauseVideo).toHaveBeenCalled();
    expect(seekTo).toHaveBeenCalledWith(25, false);

    await act(async () => {
      onStateChange?.({ data: 1 });
      await flushPromises();
    });
    expect(seekTo).toHaveBeenLastCalledWith(15, true);
  });

  it("reproduce la nota de voz adjunta y usa la portada del tema", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      ok: true,
      audioMode: "youtube",
      videoId: "abcdefghijk",
      audiusPreviewAvailable: false,
      message: null,
      excerpt: null,
      lyrics: null,
      coverUrl: "https://i.scdn.co/image/0123456789abcdef",
      voiceNoteAvailable: true,
      voiceNoteDurationMs: 12_000,
    }), { status: 200, headers: { "Content-Type": "application/json" } })));

    await act(async () => {
      root.render(<BuzonPlayer code="ABC123" />);
      await flushPromises();
    });

    const voiceNote = container.querySelector<HTMLAudioElement>('audio[aria-label="Nota de voz de la dedicatoria"]');
    expect(voiceNote?.controls).toBe(true);
    expect(voiceNote?.src).toContain("/api/mail/voice-note?code=ABC123");
    expect(container.textContent).toContain("Una nota de voz para ti");
    expect(container.querySelector('img[src="https://i.scdn.co/image/0123456789abcdef"]')).not.toBeNull();
  });

  it("presenta controles nativos para una dedicatoria con audio propio", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      ok: true,
      audioMode: "upload",
      videoId: null,
      audiusPreviewAvailable: false,
      message: "Para ti",
      excerpt: null,
      lyrics: null,
    }), { status: 200, headers: { "Content-Type": "application/json" } })));

    await act(async () => {
      root.render(<BuzonPlayer code="ABC123" />);
      await flushPromises();
    });

    const audio = container.querySelector<HTMLAudioElement>('audio[aria-label="Reproductor de audio"]');
    expect(audio?.controls).toBe(true);
    expect(audio?.getAttribute("src")).toBe(DIRECT_AUDIO_URL);
    expect(container.querySelector("iframe")).toBeNull();
    expect(container.textContent).toContain("Escucha el audio que te compartieron.");
  });

  it("abandona un play() pendiente cuando Audius no entrega audio", async () => {
    audioPlayMock.mockImplementationOnce(() => new Promise<void>(() => undefined));
    await act(async () => {
      root.render(<BuzonPlayer code="ABC123" />);
      await flushPromises();
    });

    vi.useFakeTimers();
    const playButton = container.querySelector<HTMLButtonElement>('button[aria-label="Reproducir"]');
    await act(async () => {
      playButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await flushPromises();
    });
    expect(container.querySelector("audio")?.getAttribute("src")).toContain("/api/mail/preview?code=ABC123");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(PREVIEW_WATCHDOG_MS);
      await flushPromises();
    });

    expect(container.querySelector("audio")?.getAttribute("src")).toBe(DIRECT_AUDIO_URL);
    expect(audioPlayMock).toHaveBeenCalledTimes(2);
  });
});
