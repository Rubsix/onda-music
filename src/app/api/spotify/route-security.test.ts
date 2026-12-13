import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

const spotifyMocks = vi.hoisted(() => ({ resolveSpotuiSession: vi.fn() }));

vi.mock("@/lib/spotui-engine", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/spotui-engine")>();
  return { ...actual, resolveSpotuiSession: spotifyMocks.resolveSpotuiSession };
});

import { POST } from "./[...path]/route";

function post(origin: string) {
  return new NextRequest("https://onda.example/api/spotify/me/playlists", {
    method: "POST",
    headers: { "Content-Type": "application/json", origin },
    body: JSON.stringify({ name: "Playlist" }),
  });
}

describe("proxy de Spotify: protección CSRF", () => {
  it("rechaza un POST cross-origin antes de resolver la sesión", async () => {
    const response = await POST(post("https://attacker.example"), {
      params: Promise.resolve({ path: ["me", "playlists"] }),
    });

    expect(response.status).toBe(403);
    expect(spotifyMocks.resolveSpotuiSession).not.toHaveBeenCalled();
  });
});
