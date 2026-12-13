// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@/lib/types";

const playerMock = vi.hoisted(() => ({
  value: {
    volume: 0.8,
    setVolume: vi.fn(),
    paused: false,
    buffering: false,
    current: null as Track | null,
    contextId: null as string | null,
    queueIndex: 0,
  },
}));
const liviMock = vi.hoisted(() => ({
  getSavedVoiceOn: vi.fn(() => true),
  registerLiviDuck: vi.fn(),
  speakLiviSpanish: vi.fn().mockResolvedValue("native"),
  stopLiviSpeech: vi.fn(),
}));

vi.mock("@/hooks/player", () => ({ usePlayer: () => playerMock.value }));
vi.mock("@/components/DjLivi", () => liviMock);

import { LiviAnnouncer } from "@/components/LiviAnnouncer";

function track(key: string, title: string): Track {
  return {
    key,
    spotifyId: key,
    uri: `spotify:track:${key}`,
    title,
    artists: [{ id: "artist", name: "Artista" }],
    album: { id: "album", name: "Álbum" },
    image: null,
    durationMs: 180_000,
    explicit: false,
  };
}

describe("LiviAnnouncer", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    playerMock.value.volume = 0.8;
    playerMock.value.setVolume = vi.fn();
    playerMock.value.paused = false;
    playerMock.value.buffering = false;
    playerMock.value.current = track("one", "Primera");
    playerMock.value.contextId = "djlivi:session";
    playerMock.value.queueIndex = 0;
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    await act(async () => root.render(<LiviAnnouncer />));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.useRealTimers();
  });

  it("espera al fin del buffering antes de anunciar la pista siguiente", async () => {
    playerMock.value.current = track("four", "Cuarta");
    playerMock.value.queueIndex = 3;
    playerMock.value.buffering = true;
    await act(async () => root.render(<LiviAnnouncer />));
    expect(liviMock.speakLiviSpanish).not.toHaveBeenCalled();

    playerMock.value.buffering = false;
    await act(async () => root.render(<LiviAnnouncer />));
    await act(async () => { vi.advanceTimersByTime(450); });

    expect(liviMock.speakLiviSpanish).toHaveBeenCalledOnce();
    expect(liviMock.speakLiviSpanish).toHaveBeenCalledWith(
      expect.stringContaining("Cuarta"),
      true,
    );
  });

  it("descarta la cuña si otra pista toma su lugar durante la espera", async () => {
    playerMock.value.current = track("four", "Cuarta");
    playerMock.value.queueIndex = 3;
    await act(async () => root.render(<LiviAnnouncer />));

    playerMock.value.current = track("five", "Quinta");
    playerMock.value.queueIndex = 4;
    await act(async () => root.render(<LiviAnnouncer />));
    await act(async () => { vi.advanceTimersByTime(450); });

    expect(liviMock.speakLiviSpanish).not.toHaveBeenCalled();
  });

  it("detiene la voz de una pista cuando comienza la siguiente", async () => {
    playerMock.value.current = track("four", "Cuarta");
    playerMock.value.queueIndex = 3;
    await act(async () => root.render(<LiviAnnouncer />));
    await act(async () => { vi.advanceTimersByTime(450); });
    expect(liviMock.speakLiviSpanish).toHaveBeenCalledOnce();

    liviMock.stopLiviSpeech.mockClear();
    playerMock.value.current = track("five", "Quinta");
    playerMock.value.queueIndex = 4;
    await act(async () => root.render(<LiviAnnouncer />));

    expect(liviMock.stopLiviSpeech).toHaveBeenCalledOnce();
  });

  it("corta la cuña si el mismo tema se repite como otra entrada de la cola", async () => {
    playerMock.value.current = track("four", "Cuarta");
    playerMock.value.queueIndex = 3;
    await act(async () => root.render(<LiviAnnouncer />));
    await act(async () => { vi.advanceTimersByTime(450); });
    liviMock.stopLiviSpeech.mockClear();

    playerMock.value.current = track("four", "Cuarta");
    playerMock.value.queueIndex = 4;
    await act(async () => root.render(<LiviAnnouncer />));

    expect(liviMock.stopLiviSpeech).toHaveBeenCalledOnce();
  });
});
