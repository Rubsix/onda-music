import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDedicate, DedicateHost, openDedicate } from "./DedicateModal";
import type { Track } from "@/lib/types";

const flushPromises = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

const seedTrack: Track = {
  key: "spotify:track:seed-track",
  spotifyId: "seedtrack00000000000000",
  uri: "spotify:track:seedtrack00000000000000",
  title: "Primera canción",
  artists: [{ id: "seed-artist", name: "Artista inicial" }],
  album: null,
  image: null,
  durationMs: 180_000,
  explicit: false,
};

function searchTrack(id: string, title: string, artist: string) {
  return {
    id,
    uri: `spotify:track:${id}`,
    name: title,
    duration_ms: 180_000,
    artists: [{ id: `${id}-artist`, name: artist }],
    album: null,
  };
}

describe("DedicateModal mini-mixtape composer", () => {
  let container: HTMLDivElement;
  let root: Root;
  const actEnvironment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

  beforeEach(() => {
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      if (input.startsWith("/api/spotify/search")) {
        return new Response(JSON.stringify({
          tracks: {
            items: [
              searchTrack("secondtrack000000000000", "Segunda canción", "Artista dos"),
              searchTrack("thirdtrack0000000000000", "Tercera canción", "Artista tres"),
            ],
          },
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({ ok: true, code: "ABC123", managementToken: "token" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }));
    openDedicate(seedTrack);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    closeDedicate();
    container.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = false;
  });

  it("adds multiple search results to the gift and sends every selected track", async () => {
    await act(async () => {
      root.render(<DedicateHost />);
      await flushPromises();
    });

    const miniMixToggle = document.body.querySelector<HTMLInputElement>("input[type=checkbox]");
    expect(miniMixToggle).not.toBeNull();
    await act(async () => miniMixToggle?.click());

    const searchInput = document.body.querySelector<HTMLInputElement>("#dedicate-mix-search");
    expect(searchInput).not.toBeNull();
    const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    valueSetter?.call(searchInput, "canciones para ti");
    await act(async () => {
      searchInput?.dispatchEvent(new Event("input", { bubbles: true }));
      await vi.advanceTimersByTimeAsync(300);
      await flushPromises();
    });

    const secondButton = [...document.body.querySelectorAll("button")].find((button) => button.textContent?.includes("Segunda canción"));
    expect(secondButton).not.toBeNull();
    await act(async () => secondButton?.click());
    expect(document.body.textContent).toContain("2/5 canciones");

    const thirdButton = [...document.body.querySelectorAll("button")].find((button) => button.textContent?.includes("Tercera canción"));
    expect(thirdButton).not.toBeNull();
    await act(async () => thirdButton?.click());
    expect(document.body.textContent).toContain("3/5 canciones");

    const createButton = [...document.body.querySelectorAll("button")].find((button) => button.textContent?.includes("Crear mini-mixtape"));
    await act(async () => {
      createButton?.click();
      await flushPromises();
    });

    const fetchMock = vi.mocked(fetch);
    const createCall = fetchMock.mock.calls.find(([input]) => input === "/api/mail");
    expect(createCall).toBeDefined();
    const body = JSON.parse(String(createCall?.[1]?.body)) as { tracks: string };
    const tracks = JSON.parse(body.tracks) as { title: string }[];
    expect(tracks.map((track) => track.title)).toEqual([
      "Primera canción",
      "Segunda canción",
      "Tercera canción",
    ]);
    expect(document.body.textContent).toContain("3 canciones");
  });
});
