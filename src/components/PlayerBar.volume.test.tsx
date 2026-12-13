import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { playerMock } = vi.hoisted(() => ({
  playerMock: {
    current: {
      key: "track-1",
      title: "Una canción",
      artists: [{ id: "artist-1", name: "Artista" }],
      image: null,
      isRecommended: false,
      themeTag: null,
      recommendBadge: null,
    },
    paused: false,
    durationMs: 180_000,
    contextId: null as string | null,
    volume: 0.65,
    buffering: false,
    restoredSession: null as null,
    playbackError: null as string | null,
    engineNow: "native",
    crossfadeSec: 0,
    crossfading: false,
    mixing: false,
    repeatMode: 0,
    shuffleMode: "off",
    shuffleBusy: false,
    setVolume: vi.fn(),
    seek: vi.fn(),
    next: vi.fn(),
    previous: vi.fn(),
    toggle: vi.fn(),
    cycleRepeat: vi.fn(),
    retryCurrent: vi.fn(),
    resumeRestored: vi.fn(),
    setCrossfade: vi.fn(),
    setShuffleMode: vi.fn(),
  },
}));

vi.mock("@/hooks/player", () => ({ usePlayer: () => playerMock, usePlayerClock: () => 60_000 }));
vi.mock("@/hooks/useLikes", () => ({ canLike: () => false, useLikes: () => ({ likedOf: () => false, toggle: vi.fn() }) }));
vi.mock("@/lib/offline", () => ({ useOfflineIndex: () => [], useOnline: () => true }));
vi.mock("@/lib/native", () => ({ isAndroid: () => false, Onda: { control: vi.fn().mockResolvedValue(undefined) } }));
vi.mock("@/components/Equalizer", () => ({ EqualizerPopover: () => <button type="button">Equalizer</button> }));
vi.mock("@/components/ui", () => ({
  AddToPlaylistBtn: () => <button type="button">Add to playlist</button>,
  Cover: () => <span aria-hidden="true" />,
  EqBars: () => <span aria-hidden="true" />,
  HeartBtn: () => <button type="button">Like</button>,
  SleepButton: () => <button type="button">Sleep</button>,
}));

import PlayerBar from "./PlayerBar";

const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

describe("PlayerBar master volume", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
    playerMock.volume = 0.65;
    playerMock.setVolume.mockClear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = false;
  });

  it("exposes an accessible master slider on desktop and a compact control on mobile", async () => {
    await act(async () => root.render(<PlayerBar showNp={false} onToggleNp={vi.fn()} />));
    const sliders = container.querySelectorAll<HTMLInputElement>('input[type="range"][aria-label="Volumen maestro"]');
    expect(sliders).toHaveLength(1);
    expect(sliders[0].value).toBe("0.65");

    const mobileToggle = container.querySelector<HTMLButtonElement>('button[aria-label="Controlar volumen maestro"]');
    expect(mobileToggle?.getAttribute("aria-expanded")).toBe("false");
    await act(async () => mobileToggle?.click());
    expect(mobileToggle?.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector("#mobile-master-volume input[type='range']")).not.toBeNull();
  });

  it("sends the selected master level to the player", async () => {
    await act(async () => root.render(<PlayerBar showNp={false} onToggleNp={vi.fn()} />));
    const mobileToggle = container.querySelector<HTMLButtonElement>('button[aria-label="Controlar volumen maestro"]');
    await act(async () => mobileToggle?.click());
    const slider = container.querySelector<HTMLInputElement>("#mobile-master-volume input[type='range']")!;

    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setValue.call(slider, "0.42");
      slider.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(playerMock.setVolume).toHaveBeenCalledWith(0.42);
  });
});
