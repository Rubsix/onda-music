import { NextRequest, NextResponse } from "next/server";
import { createMail, getMailManagement, getMailTrackLyrics, openMail, resolveMailTrackForRecipient, revokeMail } from "@/lib/mail-store";
import { MAIL_AUDIO_MAX_BYTES, MAIL_MANAGEMENT_BATCH_LIMIT, MAIL_VOICE_NOTE_MAX_BYTES, type MailTrack } from "@/lib/mail-repo";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function inferAudioMime(fileName: string): string | null {
  const extension = fileName.toLowerCase().split(".").pop();
  const types: Record<string, string> = {
    mp3: "audio/mpeg",
    m4a: "audio/mp4",
    mp4: "audio/mp4",
    aac: "audio/aac",
    wav: "audio/wav",
    ogg: "audio/ogg",
    opus: "audio/opus",
    flac: "audio/flac",
    webm: "audio/webm",
  };
  return extension ? types[extension] ?? null : null;
}

function parseTracks(value: unknown): MailTrack[] | null {
  if (Array.isArray(value)) return value as MailTrack[];
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed as MailTrack[] : null;
  } catch {
    return null;
  }
}

export async function POST(req: NextRequest) {
  const requestLimit = await checkRateLimit(req, { name: "mail-api", limit: 120, windowSeconds: 60 });
  if (!requestLimit.allowed) {
    return rateLimitResponse(requestLimit, { ok: false, reason: "rate_limited" });
  }

  const contentLength = Number(req.headers.get("content-length") ?? 0);
  const maxBodyBytes = MAIL_AUDIO_MAX_BYTES + MAIL_VOICE_NOTE_MAX_BYTES + 256_000;
  if (contentLength > maxBodyBytes) {
    return NextResponse.json({ ok: false, reason: "request_too_large" }, { status: 413 });
  }

  let body: Record<string, unknown>;
  let audioFile: File | null = null;
  let voiceNoteFile: File | null = null;
  try {
    if ((req.headers.get("content-type") ?? "").includes("multipart/form-data")) {
      const form = await req.formData();
      body = {};
      for (const [key, value] of form.entries()) {
        if (key === "audioFile" && typeof value !== "string") audioFile = value;
        else if (key === "voiceNoteFile" && typeof value !== "string") voiceNoteFile = value;
        else if (typeof value === "string") body[key] = value;
      }
    } else {
      body = (await req.json()) as Record<string, unknown>;
    }
  } catch {
    return NextResponse.json({ ok: false, reason: "bad_body" }, { status: 400 });
  }

  const action = typeof body.action === "string" ? body.action : "";
  if (action === "create") {
    const creationLimit = await checkRateLimit(req, { name: "mail-create", limit: 20, windowSeconds: 60 * 60 });
    if (!creationLimit.allowed) {
      return rateLimitResponse(creationLimit, { ok: false, reason: "rate_limited" });
    }

    if (audioFile && audioFile.size > MAIL_AUDIO_MAX_BYTES) {
      return NextResponse.json({ ok: false, reason: "audio_too_large" }, { status: 413 });
    }
    if (voiceNoteFile && voiceNoteFile.size > MAIL_VOICE_NOTE_MAX_BYTES) {
      return NextResponse.json({ ok: false, reason: "voice_note_too_large" }, { status: 413 });
    }
    const str = (value: unknown) => (typeof value === "string" ? value : null);
    const num = (value: unknown) => {
      if (value == null || value === "") return null;
      const parsed = typeof value === "number" ? value : Number(value);
      return Number.isFinite(parsed) ? parsed : null;
    };
    const tracks = body.tracks == null || body.tracks === "" ? null : parseTracks(body.tracks);
    if (body.tracks != null && body.tracks !== "" && !tracks) {
      return NextResponse.json({ ok: false, reason: "bad_mixtape" }, { status: 400 });
    }
    const rawAudioMode = str(body.audioMode);
    if (rawAudioMode && rawAudioMode !== "youtube" && rawAudioMode !== "upload" && rawAudioMode !== "url") {
      return NextResponse.json({ ok: false, reason: "bad_audio_source" }, { status: 400 });
    }
    const audioMode = rawAudioMode == null ? undefined : rawAudioMode as "youtube" | "upload" | "url";
    const audioData = audioFile ? new Uint8Array(await audioFile.arrayBuffer()) : null;
    const audioContentType = audioFile
      ? audioFile.type.toLowerCase().startsWith("audio/")
        ? audioFile.type
        : inferAudioMime(audioFile.name) ?? audioFile.type
      : null;
    const voiceNoteData = voiceNoteFile ? new Uint8Array(await voiceNoteFile.arrayBuffer()) : null;
    const voiceNoteContentType = voiceNoteFile
      ? voiceNoteFile.type.toLowerCase().startsWith("audio/")
        ? voiceNoteFile.type
        : inferAudioMime(voiceNoteFile.name) ?? voiceNoteFile.type
      : null;
    const r = await createMail({
      title: str(body.title) ?? "",
      artist: str(body.artist) ?? "",
      spTrackId: str(body.spTrackId),
      videoId: str(body.videoId),
      durationMs: num(body.durationMs),
      message: str(body.message),
      tracks,
      collectionTitle: str(body.collectionTitle),
      theme: str(body.theme),
      scheduledAt: num(body.scheduledAt),
      guessClue: str(body.guessClue),
      excerptStartMs: num(body.excerptStartMs),
      excerptEndMs: num(body.excerptEndMs),
      audioMode,
      audioUrl: str(body.audioUrl),
      audioData,
      audioContentType,
      audioFileName: audioFile?.name ?? null,
      coverUrl: str(body.coverUrl),
      voiceNoteData,
      voiceNoteContentType,
      voiceNoteFileName: voiceNoteFile?.name ?? null,
      voiceNoteDurationMs: num(body.voiceNoteDurationMs),
    });
    if (!r.ok) {
      return NextResponse.json({ ok: false, reason: r.reason }, { status: 400 });
    }
    return NextResponse.json({
      ok: true,
      code: r.code,
      managementToken: r.managementToken,
      createdAt: r.createdAt,
      expiresAt: r.expiresAt,
    });
  }

  if (action === "resolve-track") {
    const code = typeof body.code === "string" ? body.code : "";
    const trackIndex = typeof body.trackIndex === "number" ? body.trackIndex : Number(body.trackIndex);
    if (!Number.isInteger(trackIndex)) {
      return NextResponse.json({ ok: false, reason: "bad_track" }, { status: 400 });
    }
    const track = await resolveMailTrackForRecipient(code, trackIndex, body.retry === true);
    return track
      ? NextResponse.json({ ok: true, track })
      : NextResponse.json({ ok: false, reason: "not_found" }, { status: 404 });
  }

  if (action === "lyrics") {
    const code = typeof body.code === "string" ? body.code : "";
    const trackIndex = typeof body.trackIndex === "number" ? body.trackIndex : Number(body.trackIndex);
    if (!Number.isInteger(trackIndex)) {
      return NextResponse.json({ ok: false, reason: "bad_track" }, { status: 400 });
    }
    const result = await getMailTrackLyrics(code, trackIndex);
    return result
      ? NextResponse.json({ ok: true, lyrics: result.lyrics })
      : NextResponse.json({ ok: false, reason: "not_found" }, { status: 404 });
  }

  if (action === "open") {
    const code = typeof body.code === "string" ? body.code : "";
    const r = await openMail(code, {
      guess: typeof body.guess === "string" ? body.guess : undefined,
      skipGuess: body.skipGuess === true,
    });
    if (!r.ok) {
      const status = r.reason === "resolve_failed" ? 502
        : r.reason === "scheduled" ? 423
          : r.reason === "wrong_guess" ? 403
            : 404;
      return NextResponse.json({
        ok: false,
        reason: r.reason,
        ...(r.reason === "scheduled" ? { availableAt: r.availableAt, theme: r.theme } : {}),
      }, { status });
    }
    if ("gate" in r) {
      return NextResponse.json({ ok: true, gate: r.gate, clue: r.clue, theme: r.theme });
    }
    return NextResponse.json({
      ok: true,
      audioMode: r.audioMode,
      videoId: r.videoId,
      audiusPreviewAvailable: r.audiusPreviewAvailable,
      message: r.message,
      excerpt: r.excerpt,
      lyrics: r.lyrics,
      ...(r.coverUrl ? { coverUrl: r.coverUrl } : {}),
      ...(r.voiceNoteAvailable ? { voiceNoteAvailable: true, voiceNoteDurationMs: r.voiceNoteDurationMs } : {}),
      ...(r.theme ? { theme: r.theme } : {}),
      ...(r.tracks ? { tracks: r.tracks, collectionTitle: r.collectionTitle, activeTrackIndex: r.activeTrackIndex } : {}),
    });
  }

  if (action === "manage") {
    const code = typeof body.code === "string" ? body.code : "";
    const token = typeof body.managementToken === "string" ? body.managementToken : "";
    const snapshot = await getMailManagement(code, token);
    return snapshot
      ? NextResponse.json({ ok: true, ...snapshot })
      : NextResponse.json({ ok: false, reason: "not_found" }, { status: 404 });
  }

  if (action === "manage-list") {
    const rawLinks = Array.isArray(body.links) ? body.links.slice(0, MAIL_MANAGEMENT_BATCH_LIMIT) : [];
    const validLinks = rawLinks.flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const record = item as Record<string, unknown>;
      if (typeof record.code !== "string" || typeof record.managementToken !== "string") return [];
      return [{ code: record.code, managementToken: record.managementToken }];
    });
    const snapshots: Array<Awaited<ReturnType<typeof getMailManagement>>> = [];
    for (let i = 0; i < validLinks.length; i += 5) {
      const batch = await Promise.all(validLinks.slice(i, i + 5).map((link) =>
        getMailManagement(link.code, link.managementToken),
      ));
      snapshots.push(...batch);
    }
    return NextResponse.json({ ok: true, items: snapshots.filter((item) => item !== null) });
  }

  if (action === "revoke") {
    const code = typeof body.code === "string" ? body.code : "";
    const token = typeof body.managementToken === "string" ? body.managementToken : "";
    const snapshot = await revokeMail(code, token);
    return snapshot
      ? NextResponse.json({ ok: true, ...snapshot })
      : NextResponse.json({ ok: false, reason: "not_found" }, { status: 404 });
  }

  return NextResponse.json({ ok: false, reason: "bad_action" }, { status: 400 });
}
