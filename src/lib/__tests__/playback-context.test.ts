import { describe, expect, it } from "vitest";
import type { Track } from "@/lib/types";
import {
  buildRadioContinuation,
  capturePlaybackCursor,
  getQueueEndPolicy,
  isPlaybackCursorCurrent,
  isUntrackedPlaybackContext,
  isVideoRadioContext,
} from "@/lib/playback-context";

function track(key: string, videoId?: string): Track {
  return {
    key,
    spotifyId: null,
    uri: null,
    title: key,
    artists: [{ id: null, name: "Artista" }],
    album: null,
    image: null,
    durationMs: 180_000,
    explicit: false,
    ...(videoId ? { videoId, source: "youtube" as const } : {}),
  };
}

describe("política al terminar una cola", () => {
  it("las búsquedas de YouTube continúan con radio de YouTube", () => {
    expect(getQueueEndPolicy("youtube-search:cuesta-abajo")).toBe("youtube-radio");
  });

  it("las búsquedas de Spotify conservan su continuación inteligente", () => {
    expect(getQueueEndPolicy("search:morat")).toBe("spotify-continuation");
  });

  it("las colas del Wrapped son finitas y no añaden recomendaciones al TOP 30", () => {
    expect(getQueueEndPolicy("wrapped:2026-09:top30")).toBe("finite-list");
    expect(getQueueEndPolicy("wrapped:annual:2026:ranking")).toBe("finite-list");
  });

  it("la lista de canciones de un artista es finita y no activa autoplay", () => {
    expect(getQueueEndPolicy("artist:morat-id")).toBe("finite-list");
  });

  it("mantiene autoplay para los demás contextos", () => {
    expect(getQueueEndPolicy("playlist:onda-local")).toBe("autoplay");
    expect(getQueueEndPolicy(null)).toBe("autoplay");
  });

  it("la radio de videos similares sigue encadenando más videos al agotarse", () => {
    expect(getQueueEndPolicy("videoradio:yt:abc123")).toBe("youtube-radio");
  });
});

describe("contextos efímeros del Wrapped", () => {
  it("no registra como escuchas nuevas la banda sonora ni la cola del Wrapped anual", () => {
    expect(isUntrackedPlaybackContext("wrapped:annual:2026")).toBe(true);
    expect(isUntrackedPlaybackContext("wrapped:annual:2026:tops")).toBe(true);
    expect(isUntrackedPlaybackContext("playlist:annual-tops")).toBe(false);
  });
});

describe("detección de contextos de videos", () => {
  it("reconoce la pestaña Videos y la radio de videos, pero no las canciones", () => {
    expect(isVideoRadioContext("youtube-search:feel it:videos")).toBe(true);
    expect(isVideoRadioContext("videoradio:yt:abc123")).toBe(true);
    expect(isVideoRadioContext("youtube-search:feel it")).toBe(false);
    expect(isVideoRadioContext("radio:yt:abc123")).toBe(false);
    expect(isVideoRadioContext("playlist:local")).toBe(false);
    expect(isVideoRadioContext(null)).toBe(false);
  });
});

describe("cancelación de recomendaciones obsoletas", () => {
  it("detecta si cambió la pista, el índice o el contexto mientras esperaba una respuesta", () => {
    const snapshot = capturePlaybackCursor({
      contextId: "youtube-search:morat",
      queueIndex: 0,
      current: { key: "yt:seed" },
    });

    expect(isPlaybackCursorCurrent({
      contextId: "youtube-search:morat",
      queueIndex: 0,
      current: { key: "yt:seed" },
    }, snapshot)).toBe(true);
    expect(isPlaybackCursorCurrent({
      contextId: "artist:morat",
      queueIndex: 0,
      current: { key: "yt:seed" },
    }, snapshot)).toBe(false);
    expect(isPlaybackCursorCurrent({
      contextId: "youtube-search:morat",
      queueIndex: 0,
      current: { key: "yt:another" },
    }, snapshot)).toBe(false);
    expect(isPlaybackCursorCurrent({
      contextId: "youtube-search:morat",
      queueIndex: 1,
      current: { key: "yt:seed" },
    }, snapshot)).toBe(false);
  });
});

describe("cola para una radio después de una búsqueda de YouTube", () => {
  it("conserva la canción elegida, elimina resultados de búsqueda restantes y empieza la radio", () => {
    const earlier = track("anterior", "video-before");
    const seed = track("semilla", "video-seed");
    const staleSearchResult = track("resultado-no-elegido", "video-stale");
    const radioOne = track("radio-1", "video-radio-1");
    const radioTwo = track("radio-2", "video-radio-2");

    const plan = buildRadioContinuation(
      [earlier, seed, staleSearchResult],
      1,
      [seed, radioOne, radioTwo],
      seed.key,
    );

    expect(plan).toEqual({
      queue: [earlier, seed, radioOne, radioTwo],
      queueIndex: 2,
      contextId: "radio:semilla",
    });
  });

  it("marca la continuación con contexto de videos cuando la radio es de videos similares", () => {
    const seed = track("video-actual", "video-seed");
    const similar = track("video-similar", "video-similar-id");

    const plan = buildRadioContinuation([seed], 0, [similar], seed.key, "videoradio");

    expect(plan).toEqual({
      queue: [seed, similar],
      queueIndex: 1,
      contextId: "videoradio:video-actual",
    });
  });

  it("no crea una cola vacía si no hay recomendaciones nuevas", () => {
    expect(buildRadioContinuation([track("semilla")], 0, [], "semilla")).toBeNull();
    expect(
      buildRadioContinuation(
        [track("semilla", "video-seed")],
        0,
        [track("duplicado", "video-seed")],
        "semilla",
      ),
    ).toBeNull();
  });
});
