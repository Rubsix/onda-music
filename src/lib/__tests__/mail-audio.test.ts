// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type MockPlayerResponse = {
  pick: { status: string; audio: { kind: string; url: string; mime: string } | null };
};
type MockPlayerRequest = (
  videoId: string,
  client: { name: string },
  timeoutMs: number,
  asTextPlain: boolean,
  sts: string | null,
) => Promise<MockPlayerResponse>;

const {
  getLiveInstancesMock,
  pickPipedAudioMock,
  playerRequestMock,
  pickAudioMock,
  playerStsMock,
  playerJsUrlMock,
  decipherCipherMock,
} = vi.hoisted(() => ({
  getLiveInstancesMock: vi.fn(() => [] as string[]),
  pickPipedAudioMock: vi.fn((data: { audioStreams?: Array<{ url: string; mimeType: string; bitrate: number }> } | null) => {
    const candidate = data?.audioStreams?.[0];
    return candidate ? { url: candidate.url, mime: candidate.mimeType, bitrate: candidate.bitrate } : null;
  }),
  playerRequestMock: vi.fn<MockPlayerRequest>(async () => ({
    pick: { status: "OK", audio: { kind: "url", url: "https://rr1---sn-a5mekn6k.googlevideo.com/videoplayback", mime: "audio/mp4" } },
  })),
  pickAudioMock: vi.fn((data: { pick: { status: string; audio: { kind: string; url: string; mime: string } | null } }) => data.pick),
  playerStsMock: vi.fn(async () => null as string | null),
  playerJsUrlMock: vi.fn(() => null as string | null),
  decipherCipherMock: vi.fn(async () => "https://rr1---sn-a5mekn6k.googlevideo.com/videoplayback"),
}));

vi.mock("@/lib/piped", () => ({
  liveInstancesFast: getLiveInstancesMock,
  pickPipedAudio: pickPipedAudioMock,
}));
vi.mock("@/lib/innertube", () => ({
  androidClient: () => ({ name: "android" }),
  embeddedClient: () => ({ name: "embedded" }),
  pickAudio: pickAudioMock,
  playerRequest: playerRequestMock,
  remixClient: () => ({ name: "remix" }),
  tvClient: () => ({ name: "tv" }),
  tvdClient: () => ({ name: "tvd" }),
  visClient: () => ({ name: "vis" }),
  webClient: (version: string) => ({ name: `web-${version}` }),
}));
vi.mock("@/lib/innertube-visitor", () => ({ visitorDataFor: async () => null }));
vi.mock("@/lib/sigdecipher", () => ({
  decipherCipher: decipherCipherMock,
  playerJsUrl: playerJsUrlMock,
  playerSts: playerStsMock,
}));

import { streamMailAudio } from "@/lib/mail-audio";

const audioJson = (url: string) => ({
  audioStreams: [{ url, mimeType: "audio/mp4", bitrate: 128_000 }],
});

beforeEach(() => {
  getLiveInstancesMock.mockReset();
  getLiveInstancesMock.mockReturnValue([]);
  pickPipedAudioMock.mockClear();
  playerRequestMock.mockReset();
  playerRequestMock.mockImplementation(async () => ({
    pick: {
      status: "OK",
      audio: {
        kind: "url",
        url: "https://rr1---sn-a5mekn6k.googlevideo.com/videoplayback",
        mime: "audio/mp4",
      },
    },
  }));
  pickAudioMock.mockClear();
  playerStsMock.mockReset();
  playerStsMock.mockResolvedValue(null);
  playerJsUrlMock.mockReset();
  playerJsUrlMock.mockReturnValue(null);
  decipherCipherMock.mockReset();
  decipherCipherMock.mockResolvedValue("https://rr1---sn-a5mekn6k.googlevideo.com/videoplayback");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("streamMailAudio", () => {
  it("resuelve y pide el audio firmado desde el mismo servidor, reenviando Range", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      if (url.pathname === "/embed/dQw4w9WgXcQ") {
        return new Response('"INNERTUBE_CLIENT_VERSION":"9.20261001.00.00"');
      }
      if (url.hostname.endsWith("googlevideo.com")) {
        expect(new Headers(init?.headers).get("range")).toBe("bytes=0-1023");
        expect(new Headers(init?.headers).get("user-agent")).toContain("Chrome");
        return new Response("audio bytes", {
          status: 206,
          headers: {
            "Content-Type": "video/mp4",
            "Accept-Ranges": "bytes",
            "Content-Range": "bytes 0-10/11",
          },
        });
      }
      throw new Error(`Unexpected outgoing request: ${url.href}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const response = await streamMailAudio("abcdefghijk", "bytes=0-1023");

    expect(response?.status).toBe(206);
    expect(response?.headers.get("content-type")).toBe("audio/mp4");
    await expect(response?.text()).resolves.toBe("audio bytes");
    expect(playerRequestMock).toHaveBeenCalled();
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes("googlevideo.com/videoplayback"))).toBe(true);
  });

  it("cae a Piped cuando Innertube no devuelve una pista reproducible", async () => {
    getLiveInstancesMock.mockReturnValue(["https://piped.example"]);
    playerRequestMock.mockImplementation(async () => ({
      pick: { status: "UNPLAYABLE", audio: null },
    }));
    const pipedUrl = "https://rr2---sn-new.googlevideo.com/videoplayback";
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      if (url.pathname === "/embed/dQw4w9WgXcQ") return new Response("");
      if (url.pathname === "/streams/abcdefghijk") return Response.json(audioJson(pipedUrl));
      if (url.hostname.endsWith("googlevideo.com")) {
        return new Response("piped audio", { status: 200, headers: { "Content-Type": "audio/mp4" } });
      }
      throw new Error(`Unexpected outgoing request: ${url.href}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const response = await streamMailAudio("abcdefghijk", null);

    expect(response?.status).toBe(200);
    await expect(response?.text()).resolves.toBe("piped audio");
  });

  it("no hace una petición a hosts no permitidos", async () => {
    getLiveInstancesMock.mockReturnValue([]);
    playerRequestMock.mockImplementation(async () => ({
      pick: {
        status: "OK",
        audio: { kind: "url", url: "https://attacker.example/file.mp3", mime: "audio/mp4" },
      },
    }));
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      if (url.pathname === "/embed/dQw4w9WgXcQ") return new Response("");
      throw new Error(`Unsafe outgoing request: ${url.href}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const response = await streamMailAudio("abcdefghijk", null);

    expect(response).toBeNull();
    expect(fetchMock.mock.calls.every(([input]) => String(input).includes("youtube.com/embed/"))).toBe(true);
  });

  it("rota el orden de Innertube al reintentar", async () => {
    getLiveInstancesMock.mockReturnValue([]);
    playerRequestMock.mockImplementation(async () => ({ pick: { status: "UNPLAYABLE", audio: null } }));
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      if (url.pathname === "/embed/dQw4w9WgXcQ") {
        return new Response('"INNERTUBE_CLIENT_VERSION":"9.20261001.00.00"');
      }
      throw new Error(`Unexpected outgoing request: ${url.href}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    await streamMailAudio("abcdefghijk", null, true);

    expect(playerRequestMock.mock.calls[0]?.[1]).toMatchObject({ name: "web-9.20261001.00.00" });
  });
});
