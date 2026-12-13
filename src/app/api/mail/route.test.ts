// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { createMailMock, openMailMock, resolveMailTrackMock, getMailTrackLyricsMock, getMailManagementMock, revokeMailMock } = vi.hoisted(() => ({
  createMailMock: vi.fn(),
  resolveMailTrackMock: vi.fn(),
  getMailTrackLyricsMock: vi.fn(),
  getMailManagementMock: vi.fn(),
  revokeMailMock: vi.fn(),
  openMailMock: vi.fn(async () => ({
    ok: true as const,
    videoId: "abcdefghijk",
    audioMode: "youtube" as const,
    audiusPreviewAvailable: true,
    message: "Para ti",
    excerpt: null,
    lyrics: null,
  })),
}));
vi.mock("@/lib/mail-store", () => ({
  createMail: createMailMock,
  resolveMailTrackForRecipient: resolveMailTrackMock,
  getMailTrackLyrics: getMailTrackLyricsMock,
  openMail: openMailMock,
  getMailManagement: getMailManagementMock,
  revokeMail: revokeMailMock,
}));

import { POST } from "./route";

beforeEach(() => {
  createMailMock.mockReset();
  createMailMock.mockResolvedValue({ ok: true, code: "ABC123" });
  resolveMailTrackMock.mockReset();
  resolveMailTrackMock.mockResolvedValue(null);
  getMailTrackLyricsMock.mockReset();
  getMailTrackLyricsMock.mockResolvedValue({ lyrics: null });
  openMailMock.mockReset();
  openMailMock.mockResolvedValue({
    ok: true,
    videoId: "abcdefghijk",
    audioMode: "youtube",
    audiusPreviewAvailable: true,
    message: "Para ti",
    excerpt: null,
    lyrics: null,
  });
  getMailManagementMock.mockReset();
  revokeMailMock.mockReset();
});

describe("mail route", () => {
  it("resolves the selected mixtape track on demand", async () => {
    const track = {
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
      lyrics: { synced: true, lines: [{ startMs: 0, words: "Una frase especial" }] },
      available: true,
    };
    resolveMailTrackMock.mockResolvedValueOnce(track);
    const response = await POST(new NextRequest("https://onda.example/api/mail", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "resolve-track", code: "ABC123", trackIndex: 1 }),
    }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, track });
    expect(resolveMailTrackMock).toHaveBeenCalledWith("ABC123", 1, false);
  });

  it("passes an explicit retry through to the selected-track resolver", async () => {
    resolveMailTrackMock.mockResolvedValueOnce({ videoId: "zzzzzzzzzzz" });
    const response = await POST(new NextRequest("https://onda.example/api/mail", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "resolve-track", code: "ABC123", trackIndex: 1, retry: true }),
    }));

    expect(response.status).toBe(200);
    expect(resolveMailTrackMock).toHaveBeenCalledWith("ABC123", 1, true);
  });

  it("returns selected-track lyrics independently from audio resolution", async () => {
    const lyrics = { synced: true, lines: [{ startMs: 0, words: "Una frase especial" }] };
    getMailTrackLyricsMock.mockResolvedValueOnce({ lyrics });
    const response = await POST(new NextRequest("https://onda.example/api/mail", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "lyrics", code: "ABC123", trackIndex: 1 }),
    }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, lyrics });
    expect(getMailTrackLyricsMock).toHaveBeenCalledWith("ABC123", 1);
  });

  it("returns the videoId for the visible YouTube player, without separate song fields", async () => {
    const response = await POST(new NextRequest("https://onda.example/api/mail", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "open", code: "ABC123" }),
    }));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toEqual({
      ok: true,
      audioMode: "youtube",
      videoId: "abcdefghijk",
      audiusPreviewAvailable: true,
      message: "Para ti",
      excerpt: null,
      lyrics: null,
    });
    expect(body).not.toHaveProperty("title");
    expect(body).not.toHaveProperty("artist");
  });

  it("returns the surprise gate without song metadata", async () => {
    openMailMock.mockImplementationOnce(async () => ({
      ok: true,
      gate: "guess",
      clue: "La escuchamos en un viaje.",
      theme: "love",
    } as never));
    const response = await POST(new NextRequest("https://onda.example/api/mail", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "open", code: "ABC123" }),
    }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      gate: "guess",
      clue: "La escuchamos en un viaje.",
      theme: "love",
    });
  });

  it("returns a scheduled lock and preserves its availableAt timestamp", async () => {
    const availableAt = Date.now() + 60_000;
    openMailMock.mockImplementationOnce(async () => ({
      ok: false,
      reason: "scheduled",
      availableAt,
      theme: "birthday",
    } as never));
    const response = await POST(new NextRequest("https://onda.example/api/mail", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "open", code: "ABC123" }),
    }));

    expect(response.status).toBe(423);
    expect(await response.json()).toEqual({ ok: false, reason: "scheduled", availableAt, theme: "birthday" });
  });

  it("parses mixtape tracks and passes theme, clue and schedule to storage", async () => {
    const scheduledAt = Date.now() + 60_000;
    const tracks = [
      { spTrackId: "0123456789", title: "Una", artist: "A", message: "Una nota." },
      { spTrackId: "9876543210", title: "Dos", artist: "B", message: "Otra nota." },
    ];
    const response = await POST(new NextRequest("https://onda.example/api/mail", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "create",
        title: "Una",
        artist: "A",
        tracks,
        collectionTitle: "Para ti",
        theme: "friendship",
        guessClue: "Una pista.",
        scheduledAt,
      }),
    }));

    expect(response.status).toBe(200);
    expect(createMailMock).toHaveBeenCalledWith(expect.objectContaining({
      tracks,
      collectionTitle: "Para ti",
      theme: "friendship",
      guessClue: "Una pista.",
      scheduledAt,
    }));
  });

  it("accepts multipart files and passes their bytes and MIME type to storage", async () => {
    const bytes = new Uint8Array([1, 2, 3, 254]);
    const form = new FormData();
    form.append("action", "create");
    form.append("audioMode", "upload");
    form.append("title", "Audio personalizado");
    form.append("artist", "");
    form.append("audioFile", new File([bytes], "muestra.mp3", { type: "audio/mpeg" }));

    const response = await POST(new NextRequest("https://onda.example/api/mail", {
      method: "POST",
      body: form,
    }));
    expect(response.status).toBe(200);
    expect(createMailMock).toHaveBeenCalledWith(expect.objectContaining({
      audioMode: "upload",
      audioContentType: "audio/mpeg",
      audioFileName: expect.any(String),
      audioData: expect.any(Uint8Array),
    }));
    const input = createMailMock.mock.calls[0][0];
    expect(Array.from(input.audioData as Uint8Array)).toEqual(Array.from(bytes));
  });

  it("accepts an attached voice note and validates the form metadata", async () => {
    const bytes = new Uint8Array([7, 8, 9]);
    const form = new FormData();
    form.append("action", "create");
    form.append("audioMode", "youtube");
    form.append("title", "Canción");
    form.append("artist", "Artista");
    form.append("videoId", "abcdefghijk");
    form.append("voiceNoteDurationMs", "12000");
    form.append("voiceNoteFile", new File([bytes], "nota.webm", { type: "audio/webm;codecs=opus" }));

    const response = await POST(new NextRequest("https://onda.example/api/mail", { method: "POST", body: form }));
    expect(response.status).toBe(200);
    expect(createMailMock).toHaveBeenCalledWith(expect.objectContaining({
      voiceNoteContentType: "audio/webm;codecs=opus",
      voiceNoteFileName: expect.any(String),
      voiceNoteDurationMs: 12_000,
      voiceNoteData: expect.any(Uint8Array),
    }));
    const input = createMailMock.mock.calls[0][0];
    expect(Array.from(input.voiceNoteData as Uint8Array)).toEqual(Array.from(bytes));
  });

  it("keeps the management token private to authenticated-by-capability actions", async () => {
    const snapshot = { code: "ABC123", createdAt: 1, expiresAt: 2, openCount: 3, lastOpenedAt: 4, revokedAt: null };
    getMailManagementMock.mockResolvedValue(snapshot);
    revokeMailMock.mockResolvedValue({ ...snapshot, revokedAt: 5 });

    const manageResponse = await POST(new NextRequest("https://onda.example/api/mail", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "manage", code: "ABC123", managementToken: "secret" }),
    }));
    expect(await manageResponse.json()).toMatchObject({ ok: true, openCount: 3 });

    const listResponse = await POST(new NextRequest("https://onda.example/api/mail", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "manage-list", links: [{ code: "ABC123", managementToken: "secret" }] }),
    }));
    expect(await listResponse.json()).toMatchObject({ ok: true, items: [snapshot] });

    const revokeResponse = await POST(new NextRequest("https://onda.example/api/mail", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "revoke", code: "ABC123", managementToken: "secret" }),
    }));
    expect(await revokeResponse.json()).toMatchObject({ ok: true, revokedAt: 5 });
    expect(getMailManagementMock).toHaveBeenCalledWith("ABC123", "secret");
    expect(revokeMailMock).toHaveBeenCalledWith("ABC123", "secret");
  });
});
