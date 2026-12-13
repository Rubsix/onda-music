import { Buffer } from "node:buffer";
import { NextRequest, NextResponse } from "next/server";
import { getMailAudioAsset, getMailPreviewLookup, normalizeMailAudioUrl } from "@/lib/mail-store";
import { MAIL_AUDIO_MAX_BYTES } from "@/lib/mail-repo";
import { streamMailAudio } from "@/lib/mail-audio";
import { resolveVideo } from "@/lib/youtube-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
};

/** Streams the selected audio source; uploads are served with HTTP Range support. */
export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code") ?? "";
  const trackIndex = Number(req.nextUrl.searchParams.get("track") ?? "0");
  const lookup = await getMailPreviewLookup(code, trackIndex);
  if (!lookup) return failure(404, "not_found");

  if (lookup.audioMode === "upload" || lookup.audioMode === "url") {
    const asset = await getMailAudioAsset(code);
    if (!asset) return failure(404, "not_found");
    if (asset.audioMode === "url") {
      const audioUrl = asset.audioUrl ? normalizeMailAudioUrl(asset.audioUrl) : null;
      if (!audioUrl) return failure(502, "audio_unavailable");
      const headers = new Headers(NO_STORE_HEADERS);
      headers.set("Location", audioUrl);
      return new Response(null, { status: 307, headers });
    }
    if (
      asset.audioMode !== "upload" ||
      !asset.audioData ||
      asset.audioData.byteLength === 0 ||
      asset.audioData.byteLength > MAIL_AUDIO_MAX_BYTES ||
      !asset.audioContentType ||
      !/^audio\/[a-z0-9.+-]+$/i.test(asset.audioContentType)
    ) return failure(502, "audio_unavailable");

    return serveUpload(asset.audioData, asset.audioContentType, req.headers.get("range"));
  }

  const retry = req.nextUrl.searchParams.get("retry") === "1";
  let videoId: string | null = lookup.videoId;
  if (retry) {
    // The iframe or first stream may have rejected the cached candidate. Ask
    // YouTube for an alternate before falling back to the stored ID.
    const alternate = lookup.videoId
      ? resolveVideo(lookup.title, lookup.artist, lookup.durationMs ?? 0, true, lookup.videoId)
      : resolveVideo(lookup.title, lookup.artist, lookup.durationMs ?? 0, true);
    videoId = await alternate.catch(() => null) ?? lookup.videoId;
  } else if (!videoId) {
    videoId = await resolveVideo(lookup.title, lookup.artist, lookup.durationMs ?? 0, false).catch(() => null);
    if (!videoId) {
      videoId = await resolveVideo(lookup.title, lookup.artist, lookup.durationMs ?? 0, true).catch(() => null);
    }
  }
  if (!videoId || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
    return failure(502, "audio_unavailable");
  }

  const upstream = await streamMailAudio(videoId, req.headers.get("range"), retry);
  if (!upstream) return failure(502, "audio_unavailable");

  const headers = new Headers(NO_STORE_HEADERS);
  headers.set("Content-Type", upstream.headers.get("content-type") ?? "audio/mp4");
  headers.set("Accept-Ranges", upstream.headers.get("accept-ranges") ?? "bytes");
  for (const name of ["content-length", "content-range"]) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers,
  });
}

type ByteRange = { start: number; end: number };
function parseByteRange(value: string | null, size: number): ByteRange | null | "invalid" {
  if (!value) return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value.trim());
  if (!match || (!match[1] && !match[2])) return "invalid";
  let start: number;
  let end: number;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return "invalid";
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : size - 1;
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || end < start) {
    return "invalid";
  }
  return { start, end: Math.min(end, size - 1) };
}

function serveUpload(data: Uint8Array, contentType: string, rangeHeader: string | null): Response {
  const headers = new Headers(NO_STORE_HEADERS);
  const range = parseByteRange(rangeHeader, data.byteLength);
  headers.set("Content-Type", contentType);
  headers.set("Accept-Ranges", "bytes");

  if (range === "invalid") {
    headers.set("Content-Range", `bytes */${data.byteLength}`);
    headers.set("Content-Length", "0");
    return new Response(null, { status: 416, headers });
  }
  if (!range) {
    headers.set("Content-Length", String(data.byteLength));
    return new Response(Buffer.from(data), { status: 200, headers });
  }
  const chunk = data.subarray(range.start, range.end + 1);
  headers.set("Content-Range", `bytes ${range.start}-${range.end}/${data.byteLength}`);
  headers.set("Content-Length", String(chunk.byteLength));
  return new Response(Buffer.from(chunk), { status: 206, headers });
}

function failure(status: 404 | 502, reason: "not_found" | "audio_unavailable") {
  return NextResponse.json({ ok: false, reason }, { status, headers: NO_STORE_HEADERS });
}
