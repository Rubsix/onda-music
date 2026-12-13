import { beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Buzón de canciones (dedicatorias secretas): fuerza el repo en memoria
 * borrando DATABASE_URL ANTES de importar el store (src/db lee env a
 * nivel de módulo) y mockea la resolución de YouTube.
 */
const resolveVideoMock = vi.fn<(title: string, artist: string, durMs: number, retry?: boolean, excludeVideoId?: string | null) => Promise<string | null>>(
  async () => "abcdefghijk",
);
const lookupMailLyricsMock = vi.fn(async (
  _title: string,
  _artist: string,
  _durationMs?: number | null,
) => null as { synced: boolean; lines: { startMs: number | null; words: string }[] } | null);
vi.mock("@/lib/youtube-server", () => ({
  resolveVideo: (t: string, a: string, d: number, retry?: boolean, excludeVideoId?: string | null) => {
    if (retry === undefined) return resolveVideoMock(t, a, d);
    if (excludeVideoId === undefined) return resolveVideoMock(t, a, d, retry);
    return resolveVideoMock(t, a, d, retry, excludeVideoId);
  },
}));
vi.mock("@/lib/mail-lyrics", () => ({
  lookupMailLyrics: (title: string, artist: string, durationMs?: number | null) =>
    lookupMailLyricsMock(title, artist, durationMs),
}));
const resolveAudiusPreviewMock = vi.fn(
  async (_title: string, _artist: string, _durationMs?: number | null) => null as string | null,
);
vi.mock("@/lib/audius-preview", () => ({
  resolveAudiusPreviewUrl: (title: string, artist: string, durationMs?: number | null) =>
    resolveAudiusPreviewMock(title, artist, durationMs),
}));

let mail: typeof import("@/lib/mail-store");

beforeAll(async () => {
  delete process.env.DATABASE_URL;
  delete process.env.POSTGRES_URL_NON_POOLING;
  delete process.env.POSTGRES_URL;
  mail = await import("@/lib/mail-store");
});

describe("buzón de canciones", () => {
  it("crea una dedicatoria y devuelve un código de 6 sin ambigüedades", async () => {
    const r = await mail.createMail({
      title: "Canción Secreta",
      artist: "Artista X",
      spTrackId: "0123456789",
      message: "Para ti",
    });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.code).toMatch(/^[A-HJ-KM-NP-Z2-9]{6}$/);
  });

  it("persiste archivos subidos y permite audio HTTPS sin depender de una canción de Spotify", async () => {
    const uploadedBytes = new Uint8Array([0, 12, 34, 255]);
    const uploaded = await mail.createMail({
      audioMode: "upload",
      title: "",
      artist: "",
      audioData: uploadedBytes,
      audioContentType: "audio/mpeg",
      audioFileName: "muestra.mp3",
      message: "Escucha esto",
    });
    expect(uploaded.ok).toBe(true);
    if (!uploaded.ok) return;

    const asset = await mail.getMailAudioAsset(uploaded.code);
    expect(asset).toMatchObject({ audioMode: "upload", audioContentType: "audio/mpeg" });
    expect(Array.from(asset?.audioData ?? [])).toEqual(Array.from(uploadedBytes));
    expect(await mail.openMail(uploaded.code)).toEqual({
      ok: true,
      videoId: null,
      audioMode: "upload",
      audiusPreviewAvailable: false,
      message: "Escucha esto",
      excerpt: null,
      lyrics: null,
    });

    const linked = await mail.createMail({
      audioMode: "url",
      title: "",
      artist: "",
      audioUrl: "https://cdn.example.com/shared/song.mp3?token=abc",
    });
    expect(linked.ok).toBe(true);
    if (!linked.ok) return;
    expect(await mail.getMailAudioAsset(linked.code)).toMatchObject({
      audioMode: "url",
      audioUrl: "https://cdn.example.com/shared/song.mp3?token=abc",
    });
    expect(await mail.openMail(linked.code)).toMatchObject({ ok: true, audioMode: "url", videoId: null });
    expect(await mail.createMail({ audioMode: "url", title: "", artist: "", audioUrl: "http://cdn.example.com/song.mp3" }))
      .toEqual({ ok: false, reason: "bad_audio_url" });
  });

  it("rechaza canciones sin ID de Spotify ni video de YouTube", async () => {
    const r = await mail.createMail({ title: "Sin referencia", artist: "Alguien" });
    expect(r).toEqual({ ok: false, reason: "bad_track" });
    const r2 = await mail.createMail({ title: "", artist: "Alguien", spTrackId: "0123456789" });
    expect(r2).toEqual({ ok: false, reason: "bad_track" });
  });

  it("abrir devuelve el video de YouTube y la dedicatoria, sin campos de canción propios", async () => {
    const c = await mail.createMail({
      title: "Tema Oculto",
      artist: "Artista Y",
      videoId: "zzzzzzzzzzz",
      message: "escúchala hoy",
    });
    expect(c.ok).toBe(true);
    if (!c.ok) return;
    const o = await mail.openMail(c.code);
    expect(o).toEqual({
      ok: true,
      videoId: "zzzzzzzzzzz",
      audioMode: "youtube",
      audiusPreviewAvailable: false,
      message: "escúchala hoy",
      excerpt: null,
      lyrics: null,
    });
  });

  it("no consulta Audius cuando ya existe un video para el iframe visible", async () => {
    resolveAudiusPreviewMock.mockClear();
    const created = await mail.createMail({
      title: "Video listo",
      artist: "Artista",
      videoId: "abcdefghijk",
    });
    if (!created.ok) return;
    const opened = await mail.openMail(created.code);
    expect(opened).toMatchObject({ ok: true, videoId: "abcdefghijk", audioMode: "youtube" });
    expect(resolveAudiusPreviewMock).not.toHaveBeenCalled();
  });

  it("resuelve el video por título/artista una sola vez (y lo cachea)", async () => {
    resolveVideoMock.mockClear();
    const c = await mail.createMail({
      title: "Tema Por Resolver",
      artist: "Artista Z",
      spTrackId: "9876543210",
    });
    expect(c.ok).toBe(true);
    if (!c.ok) return;

    const o1 = await mail.openMail(c.code);
    expect(o1).toEqual({ ok: true, videoId: "abcdefghijk", audioMode: "youtube", audiusPreviewAvailable: false, message: null, excerpt: null, lyrics: null });
    expect(resolveVideoMock).toHaveBeenCalledTimes(1);
    expect(resolveVideoMock).toHaveBeenCalledWith("Tema Por Resolver", "Artista Z", 0);

    // Segunda apertura: usa el videoId guardado, no vuelve a buscar.
    const o2 = await mail.openMail(c.code);
    expect(o2).toEqual({ ok: true, videoId: "abcdefghijk", audioMode: "youtube", audiusPreviewAvailable: false, message: null, excerpt: null, lyrics: null });
    expect(resolveVideoMock).toHaveBeenCalledTimes(1);
  });

  it("guarda el fragmento seleccionado y solo lo reproduce en ese rango", async () => {
    const created = await mail.createMail({
      title: "Fragmento",
      artist: "Artista",
      videoId: "abcdefghijk",
      durationMs: 180_000,
      excerptStartMs: 35_000,
      excerptEndMs: 70_000,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(await mail.openMail(created.code)).toEqual({
      ok: true,
      videoId: "abcdefghijk",
      audioMode: "youtube",
      audiusPreviewAvailable: false,
      message: null,
      excerpt: { startMs: 35_000, endMs: 70_000 },
      lyrics: null,
    });
  });

  it("valida que el fragmento dure entre 5 segundos y 2 minutos y quepa en la canción", async () => {
    const base = { title: "Fragmento inválido", artist: "Artista", videoId: "abcdefghijk", durationMs: 60_000 };
    expect(await mail.createMail({ ...base, excerptStartMs: 0, excerptEndMs: 4_000 })).toEqual({ ok: false, reason: "bad_excerpt" });
    expect(await mail.createMail({ ...base, excerptStartMs: 0, excerptEndMs: 60_001 })).toEqual({ ok: false, reason: "bad_excerpt" });
    expect(await mail.createMail({ ...base, excerptStartMs: 0, excerptEndMs: 180_000 })).toEqual({ ok: false, reason: "bad_excerpt" });
  });

  it("si la resolución de YouTube falla pero hay preview, abre sin enviar el título", async () => {
    resolveVideoMock.mockResolvedValueOnce(null);
    resolveAudiusPreviewMock.mockResolvedValueOnce("https://audius-content-1.figment.io/preview");
    const c = await mail.createMail({
      title: "Canción secreta de prueba",
      artist: "Artista secreto",
      spTrackId: "1111222233",
      durationMs: 180_000,
    });
    if (!c.ok) return;
    const o = await mail.openMail(c.code);
    expect(o).toMatchObject({
      ok: true,
      videoId: null,
      audioMode: "youtube",
      audiusPreviewAvailable: true,
      message: null,
      excerpt: null,
      lyrics: null,
    });
    expect(JSON.stringify(o)).not.toContain("Canción secreta de prueba");
    expect(JSON.stringify(o)).not.toContain("Artista secreto");
    resolveVideoMock.mockResolvedValue("abcdefghijk");
  });

  it("si no hay video ni preview, avisa con resolve_failed", async () => {
    resolveVideoMock.mockResolvedValueOnce(null);
    const c = await mail.createMail({ title: "Inencontrable", artist: "Nadie", spTrackId: "2222333344" });
    if (!c.ok) return;
    const o = await mail.openMail(c.code);
    expect(o).toEqual({ ok: false, reason: "resolve_failed" });
    resolveVideoMock.mockResolvedValue("abcdefghijk");
  });

  it("consulta la canción de una preview sin contarla como otra apertura", async () => {
    const c = await mail.createMail({
      title: "Datos privados",
      artist: "Artista",
      videoId: "preview1234",
      durationMs: 150_000,
    });
    if (!c.ok) return;
    const { memoryMailRepo } = await import("@/lib/mail-repo-memory");
    const before = await memoryMailRepo.read(c.code);
    const lookup = await mail.getMailPreviewLookup(c.code.toLowerCase());
    const after = await memoryMailRepo.read(c.code);
    expect(lookup).toEqual({ title: "Datos privados", artist: "Artista", durationMs: 150_000, videoId: "preview1234", audioMode: "youtube" });
    expect(after?.openCount).toBe(before?.openCount);
  });

  it("adjunta una nota de voz, muestra su portada y permite consultar o revocar con una clave privada", async () => {
    const voiceBytes = new Uint8Array([8, 16, 32, 64]);
    const created = await mail.createMail({
      title: "Dedicatoria con voz",
      artist: "Artista",
      videoId: "abcdefghijk",
      coverUrl: "https://i.scdn.co/image/0123456789abcdef",
      voiceNoteData: voiceBytes,
      voiceNoteContentType: "audio/webm;codecs=opus",
      voiceNoteFileName: "nota.webm",
      voiceNoteDurationMs: 18_500,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    expect(created.managementToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await mail.getMailManagement(created.code, "incorrecta")).toBeNull();
    expect(await mail.getMailManagement(created.code, created.managementToken)).toMatchObject({
      code: created.code,
      createdAt: created.createdAt,
      expiresAt: created.expiresAt,
      openCount: 0,
      revokedAt: null,
    });
    const voiceAsset = await mail.getMailVoiceNoteAsset(created.code);
    expect(voiceAsset?.contentType).toBe("audio/webm");
    expect(Array.from(voiceAsset?.audioData ?? [])).toEqual(Array.from(voiceBytes));

    const opened = await mail.openMail(created.code);
    expect(opened).toMatchObject({
      ok: true,
      coverUrl: "https://i.scdn.co/image/0123456789abcdef",
      voiceNoteAvailable: true,
      voiceNoteDurationMs: 18_500,
    });
    expect(JSON.stringify(opened)).not.toContain(created.managementToken);
    expect(await mail.getMailManagement(created.code, created.managementToken)).toMatchObject({ openCount: 1 });

    const revoked = await mail.revokeMail(created.code, created.managementToken);
    expect(revoked?.revokedAt).toBeTypeOf("number");
    expect(await mail.openMail(created.code)).toEqual({ ok: false, reason: "not_found" });
    expect(await mail.getMailVoiceNoteAsset(created.code)).toBeNull();
    expect(await mail.getMailManagement(created.code, created.managementToken)).toMatchObject({ revokedAt: revoked?.revokedAt });
  });

  it("valida el tamaño y la fuente de las notas de voz", async () => {
    const base = { title: "Nota", artist: "Artista", videoId: "abcdefghijk" };
    expect(await mail.createMail({
      ...base,
      voiceNoteData: new Uint8Array(512 * 1024 + 1),
      voiceNoteContentType: "audio/webm",
    })).toEqual({ ok: false, reason: "bad_voice_note" });
    expect(await mail.createMail({
      ...base,
      audioMode: "url",
      audioUrl: "https://cdn.example.com/song.mp3",
      voiceNoteData: new Uint8Array([1]),
      voiceNoteContentType: "audio/webm",
    })).toEqual({ ok: false, reason: "bad_voice_note" });
  });

  it("mantiene cerrados los regalos programados y habilita su acceso al llegar la fecha", async () => {
    const baseTime = Date.now();
    vi.useFakeTimers();
    vi.setSystemTime(baseTime);
    try {
      const availableAt = baseTime + 60_000;
      const created = await mail.createMail({
        title: "Todavía secreta",
        artist: "Artista",
        videoId: "abcdefghijk",
        theme: "birthday",
        scheduledAt: availableAt,
      });
      expect(created.ok).toBe(true);
      if (!created.ok) return;

      expect(await mail.openMail(created.code)).toEqual({
        ok: false,
        reason: "scheduled",
        availableAt,
        theme: "birthday",
      });
      expect(await mail.getMailPreviewLookup(created.code)).toBeNull();
      const { memoryMailRepo } = await import("@/lib/mail-repo-memory");
      expect((await memoryMailRepo.read(created.code))?.openCount).toBe(0);

      await vi.advanceTimersByTimeAsync(60_001);
      expect(await mail.openMail(created.code)).toMatchObject({ ok: true, videoId: "abcdefghijk", theme: "birthday" });
      expect((await memoryMailRepo.read(created.code))?.openCount).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("mantiene oculta la canción hasta acertar la pista y bloquea las rutas de audio antes de abrir", async () => {
    const created = await mail.createMail({
      title: "Canción de prueba",
      artist: "Artista secreto",
      videoId: "abcdefghijk",
      guessClue: "La escuchamos en aquel viaje.",
      theme: "love",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    expect(await mail.openMail(created.code)).toEqual({
      ok: true,
      gate: "guess",
      clue: "La escuchamos en aquel viaje.",
      theme: "love",
    });
    expect(await mail.openMail(created.code, { guess: "Incorrecta" })).toEqual({
      ok: false,
      reason: "wrong_guess",
      clue: "La escuchamos en aquel viaje.",
    });
    expect(await mail.getMailPreviewLookup(created.code)).toBeNull();

    const opened = await mail.openMail(created.code, { guess: "cancion de PRUEBA" });
    expect(opened).toMatchObject({ ok: true, videoId: "abcdefghijk", theme: "love" });
    expect(JSON.stringify(opened)).not.toContain("Artista secreto");
    expect(await mail.getMailPreviewLookup(created.code)).toMatchObject({ title: "Canción de prueba", artist: "Artista secreto" });
  });

  it("abre mini-mixtapes con notas por canción y resuelve la pista elegida", async () => {
    const created = await mail.createMail({
      title: "Se reemplaza por la primera pista",
      artist: "También se reemplaza",
      tracks: [
        {
          spTrackId: "0123456789",
          videoId: "abcdefghijk",
          title: "Primera canción",
          artist: "Artista uno",
          message: "Para empezar el viaje.",
          durationMs: 181_000,
          coverUrl: "https://i.scdn.co/image/0123456789abcdef",
          excerptStartMs: null,
          excerptEndMs: null,
        },
        {
          spTrackId: "9876543210",
          videoId: "zzzzzzzzzzz",
          title: "Segunda canción",
          artist: "Artista dos",
          message: "Esta me recuerda a ti.",
          durationMs: 202_000,
          coverUrl: null,
          excerptStartMs: null,
          excerptEndMs: null,
        },
      ],
      collectionTitle: "Rutas compartidas",
      theme: "nostalgia",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const opened = await mail.openMail(created.code);
    expect(opened).toMatchObject({
      ok: true,
      videoId: "abcdefghijk",
      theme: "nostalgia",
      collectionTitle: "Rutas compartidas",
      tracks: [
        { title: "Primera canción", message: "Para empezar el viaje.", videoId: "abcdefghijk", available: true },
        { title: "Segunda canción", message: "Esta me recuerda a ti.", videoId: "zzzzzzzzzzz", available: true },
      ],
    });
    expect(await mail.getMailPreviewLookup(created.code, 1)).toMatchObject({
      title: "Segunda canción",
      artist: "Artista dos",
      videoId: "zzzzzzzzzzz",
    });
    expect(await mail.getMailPreviewLookup(created.code, 5)).toBeNull();
  });

  it("abre rápido una mini-mixtape y deja las pistas restantes para resolución bajo demanda", async () => {
    resolveVideoMock.mockClear();
    resolveAudiusPreviewMock.mockClear();
    const created = await mail.createMail({
      title: "Primera canción",
      artist: "Artista uno",
      tracks: [
        {
          spTrackId: "0123456789",
          videoId: null,
          title: "Primera canción",
          artist: "Artista uno",
          message: null,
          durationMs: 180_000,
          coverUrl: null,
          excerptStartMs: null,
          excerptEndMs: null,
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
        },
      ],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const opened = await mail.openMail(created.code);
    expect(opened).toMatchObject({ ok: true, activeTrackIndex: 0 });
    if (!opened.ok || !("tracks" in opened) || !opened.tracks) return;
    expect(opened.tracks).toMatchObject([
      { title: "Primera canción", videoId: "abcdefghijk", available: true },
      { title: "Segunda canción", videoId: null, available: true },
    ]);
    expect(resolveVideoMock).toHaveBeenCalledTimes(1);
    expect(resolveVideoMock).toHaveBeenCalledWith("Primera canción", "Artista uno", 180_000);
    expect(resolveAudiusPreviewMock).toHaveBeenCalledTimes(1);
    expect(await mail.getMailPreviewLookup(created.code, 1)).toMatchObject({ title: "Segunda canción", videoId: null });
  });

  it("resuelve una pista seleccionada solo después de abrir la sorpresa", async () => {
    resolveVideoMock.mockReset().mockResolvedValue("abcdefghijk");
    resolveAudiusPreviewMock.mockReset().mockResolvedValue(null);
    lookupMailLyricsMock.mockReset().mockResolvedValue(null);
    const created = await mail.createMail({
      title: "Primera canción",
      artist: "Artista uno",
      guessClue: "Una pista especial.",
      tracks: [
        {
          spTrackId: "0123456789",
          videoId: null,
          title: "Primera canción",
          artist: "Artista uno",
          message: null,
          durationMs: 180_000,
          coverUrl: null,
          excerptStartMs: null,
          excerptEndMs: null,
        },
        {
          spTrackId: "9876543210",
          videoId: null,
          title: "Segunda canción",
          artist: "Artista dos",
          message: null,
          durationMs: 200_000,
          coverUrl: null,
          excerptStartMs: null,
          excerptEndMs: null,
        },
      ],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    expect(await mail.resolveMailTrackForRecipient(created.code, 1)).toBeNull();
    const gate = await mail.openMail(created.code);
    expect(gate).toMatchObject({ ok: true, gate: "guess" });
    expect(await mail.resolveMailTrackForRecipient(created.code, 1)).toBeNull();

    const opened = await mail.openMail(created.code, { guess: "Primera canción" });
    expect(opened.ok).toBe(true);
    const lyrics = { synced: true, lines: [{ startMs: 0, words: "Letra de la segunda canción" }] };
    resolveVideoMock.mockReset().mockResolvedValue("zzzzzzzzzzz");
    lookupMailLyricsMock.mockReset().mockResolvedValue(null);
    try {
      expect(await mail.resolveMailTrackForRecipient(created.code, 1)).toMatchObject({
        title: "Segunda canción",
        artist: "Artista dos",
        videoId: "zzzzzzzzzzz",
        lyrics: null,
        available: true,
      });
      expect(resolveVideoMock).toHaveBeenCalledWith("Segunda canción", "Artista dos", 200_000, false);
      expect(lookupMailLyricsMock).not.toHaveBeenCalled();
      lookupMailLyricsMock.mockReset().mockResolvedValue(lyrics);
      expect(await mail.getMailTrackLyrics(created.code, 1)).toEqual({ lyrics });
      expect(lookupMailLyricsMock).toHaveBeenCalledWith("Segunda canción", "Artista dos", 200_000);
      resolveVideoMock.mockReset().mockResolvedValue("yyyyyyyyyyy");
      expect(await mail.resolveMailTrackForRecipient(created.code, 1, true)).toMatchObject({ videoId: "yyyyyyyyyyy" });
      expect(resolveVideoMock).toHaveBeenCalledWith("Segunda canción", "Artista dos", 200_000, true, "zzzzzzzzzzz");
    } finally {
      resolveVideoMock.mockReset().mockResolvedValue("abcdefghijk");
      resolveAudiusPreviewMock.mockReset().mockResolvedValue(null);
      lookupMailLyricsMock.mockReset().mockResolvedValue(null);
    }
  });

  it("mantiene el orden y no espera la resolución de pistas posteriores", async () => {
    resolveVideoMock
      .mockReset()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce("zzzzzzzzzzz");
    resolveAudiusPreviewMock.mockReset().mockResolvedValue(null);
    try {
      const created = await mail.createMail({
        title: "Primera canción",
        artist: "Artista uno",
        tracks: [
          {
            spTrackId: "0123456789",
            videoId: null,
            title: "Primera canción",
            artist: "Artista uno",
            message: null,
            durationMs: null,
            coverUrl: null,
            excerptStartMs: null,
            excerptEndMs: null,
          },
          {
            spTrackId: "9876543210",
            videoId: null,
            title: "Segunda canción",
            artist: "Artista dos",
            message: null,
            durationMs: null,
            coverUrl: null,
            excerptStartMs: null,
            excerptEndMs: null,
          },
        ],
      });
      expect(created.ok).toBe(true);
      if (!created.ok) return;

      const opened = await mail.openMail(created.code);
      expect(opened).toMatchObject({ ok: true, activeTrackIndex: 0, videoId: null });
      if (opened.ok && "tracks" in opened && opened.tracks) {
        expect(opened.tracks[0]).toMatchObject({ available: true, videoId: null });
        expect(opened.tracks[1]).toMatchObject({ available: true, videoId: null });
      }
      expect(resolveVideoMock).toHaveBeenCalledTimes(1);
      expect(resolveVideoMock).toHaveBeenCalledWith("Primera canción", "Artista uno", 0);
    } finally {
      resolveVideoMock.mockReset().mockResolvedValue("abcdefghijk");
      resolveAudiusPreviewMock.mockReset().mockResolvedValue(null);
    }
  });

  it("rechaza una fecha programada fuera del rango y mini-mixtapes inválidas", async () => {
    expect(await mail.createMail({ title: "Tarde", artist: "A", videoId: "abcdefghijk", scheduledAt: Date.now() })).toEqual({ ok: false, reason: "bad_schedule" });
    expect(await mail.createMail({ title: "Una sola", artist: "A", videoId: "abcdefghijk", tracks: [] })).toEqual({ ok: false, reason: "bad_mixtape" });
  });

  it("códigos inexistentes o vacíos → not_found; normaliza el código", async () => {
    expect(await mail.openMail("")).toEqual({ ok: false, reason: "not_found" });
    expect(await mail.openMail("ZZZZZZ")).toEqual({ ok: false, reason: "not_found" });
    // normaliza minúsculas/símbolos
    const c = await mail.createMail({ title: "Caso Normaliza", artist: "A", videoId: "aaaaaaaaaaa" });
    if (!c.ok) return;
    const o = await mail.openMail(`  ${c.code.toLowerCase()}! `);
    expect(o.ok).toBe(true);
  });
});
