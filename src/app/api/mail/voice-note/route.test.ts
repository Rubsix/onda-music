import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { getMailVoiceNoteAssetMock } = vi.hoisted(() => ({ getMailVoiceNoteAssetMock: vi.fn() }));
vi.mock("@/lib/mail-store", () => ({ getMailVoiceNoteAsset: getMailVoiceNoteAssetMock }));

import { GET } from "./route";

beforeEach(() => {
  getMailVoiceNoteAssetMock.mockReset();
});

describe("mail voice-note route", () => {
  it("streams the private voice-note bytes with Range support", async () => {
    getMailVoiceNoteAssetMock.mockResolvedValue({
      audioData: new Uint8Array([10, 20, 30, 40, 50]),
      contentType: "audio/webm",
      durationMs: 12_000,
    });
    const response = await GET(new NextRequest("https://onda.example/api/mail/voice-note?code=ABC123", {
      headers: { Range: "bytes=1-3" },
    }));

    expect(response.status).toBe(206);
    expect(response.headers.get("content-type")).toBe("audio/webm");
    expect(response.headers.get("content-range")).toBe("bytes 1-3/5");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(Array.from(new Uint8Array(await response.arrayBuffer()))).toEqual([20, 30, 40]);
  });

  it("hides missing voice notes as not_found", async () => {
    getMailVoiceNoteAssetMock.mockResolvedValue(null);
    const response = await GET(new NextRequest("https://onda.example/api/mail/voice-note?code=ABC123"));
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ ok: false, reason: "not_found" });
  });
});
