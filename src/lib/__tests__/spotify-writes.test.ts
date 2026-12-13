import { beforeEach, describe, expect, it, vi } from "vitest";

const { gqlQuery } = vi.hoisted(() => ({ gqlQuery: vi.fn() }));
vi.mock("@/lib/spotui-engine", () => ({ gqlQuery }));

import { createSpotifyPlaylist } from "@/lib/spotify-writes";

const PLAYLIST_URI = "spotify:playlist:0123456789ABCDEFGHIJKL";
const PLAYLIST_ID = "0123456789ABCDEFGHIJKL";

type PlaylistRequest = {
  ops: { updateListAttributes?: { newAttributes: { values: Record<string, unknown> } } }[];
};

beforeEach(() => {
  vi.restoreAllMocks();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes("permission-grant")) {
        return new Response(JSON.stringify({ token: "invite-token" }), { status: 200 });
      }
      return new Response(PLAYLIST_URI, { status: 200 });
    }),
  );
  gqlQuery.mockRejectedValue(new Error("profile lookup unavailable"));
});

describe("creación de playlists en Spotify", () => {
  it("crea la playlist y genera un enlace de invitación de colaborador", async () => {
    const result = await createSpotifyPlaylist("token", "Pasa el control", "Turno por canción", { collaborative: true });
    expect(result).toEqual({
      id: PLAYLIST_ID,
      uri: PLAYLIST_URI,
      inviteUrl: `https://open.spotify.com/playlist/${PLAYLIST_ID}?pi=invite-token`,
    });

    const fetchMock = vi.mocked(fetch);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [createUrl, createInit] = fetchMock.mock.calls[0];
    expect(String(createUrl)).toBe("https://spclient.wg.spotify.com/playlist/v2/playlist");
    const payload = JSON.parse(String(createInit?.body)) as PlaylistRequest;
    const values = payload.ops[0].updateListAttributes?.newAttributes.values;
    expect(values).toMatchObject({ name: "Pasa el control", description: "Turno por canción" });
    // El reproductor actual usa permisos de invitación, no estos atributos.
    expect(values).not.toHaveProperty("collaborative");
    expect(values).not.toHaveProperty("public");

    const [inviteUrl, inviteInit] = fetchMock.mock.calls[1];
    expect(String(inviteUrl)).toBe(
      `https://spclient.wg.spotify.com/playlist-permission/v1/playlist/${PLAYLIST_ID}/permission-grant`,
    );
    expect(JSON.parse(String(inviteInit?.body))).toEqual({
      permission: { permissionLevel: "CONTRIBUTOR" },
      ttlMs: 7 * 24 * 60 * 60 * 1000,
    });
  });

  it("acepta la respuesta protobuf del endpoint de invitaciones", async () => {
    const protoToken = "0123456789abcdef0123456789abcdef";
    let inviteAttempts = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (!String(input).includes("permission-grant")) {
          return new Response(PLAYLIST_URI, { status: 200 });
        }
        inviteAttempts++;
        if (inviteAttempts === 1) return new Response("{}", { status: 200 });
        return new Response(Uint8Array.from(Buffer.concat([Buffer.from([0x0a, protoToken.length]), Buffer.from(protoToken)])), { status: 200 });
      }),
    );

    const result = await createSpotifyPlaylist("token", "Pasa el control", "", { collaborative: true });
    expect(result.inviteUrl).toBe(`https://open.spotify.com/playlist/${PLAYLIST_ID}?pi=${protoToken}`);
    expect(inviteAttempts).toBe(2);
    const protoRequest = vi.mocked(fetch).mock.calls[2][1];
    expect(protoRequest?.headers).toMatchObject({ "Content-Type": "application/x-protobuf" });
    expect(Array.from(protoRequest?.body as Uint8Array)).toEqual([
      0x0a, 0x02, 0x10, 0x03, 0x10, 0x80, 0x88, 0xb2, 0xa0, 0x02,
    ]);
  });

  it("no genera una invitación para una playlist personal", async () => {
    const result = await createSpotifyPlaylist("token", "Solo mía");
    expect(result).toEqual({ id: PLAYLIST_ID, uri: PLAYLIST_URI });
    expect(fetch).toHaveBeenCalledTimes(1);

    const request = vi.mocked(fetch).mock.calls[0][1];
    const payload = JSON.parse(String(request?.body)) as PlaylistRequest;
    const values = payload.ops[0].updateListAttributes?.newAttributes.values;
    expect(values).not.toHaveProperty("collaborative");
    expect(values).not.toHaveProperty("public");
  });
});
