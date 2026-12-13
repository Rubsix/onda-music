import { NextRequest, NextResponse } from "next/server";
import { streamMailAudio } from "@/lib/mail-audio";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { resolveVideo } from "@/lib/youtube-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_CANDIDATES = 3;
const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
};

/**
 * Wrapped-only server-side audio fallback. It resolves several YouTube
 * candidates and proxies the media bytes so the device does not have to fetch
 * a short-lived GoogleVideo/Piped URL from a different network/IP.
 *
 * GET /api/wrapped/audio?t=...&a=...&al=...&d=...&videoId=...&retry=1
 */
export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams;
  const title = (params.get("t") ?? "").trim();
  const artist = (params.get("a") ?? "").trim();
  const album = (params.get("al") ?? "").trim();
  const durationMs = Number(params.get("d") ?? 0);
  const suppliedVideoId = (params.get("videoId") ?? "").trim();
  const retry = params.get("retry") === "1";
  const excludedIds = [...new Set((params.get("exclude") ?? "").split(",").map((id) => id.trim()).filter(Boolean))];

  if (!title) return failure(400, "missing_title");
  if (title.length > 200 || artist.length > 120 || album.length > 200) return failure(400, "query_too_long");
  if (!Number.isFinite(durationMs) || durationMs < 0 || durationMs > 24 * 60 * 60_000) return failure(400, "bad_duration");
  if (suppliedVideoId && !/^[\w-]{11}$/.test(suppliedVideoId)) return failure(400, "bad_video_id");
  if (excludedIds.length > 6 || excludedIds.some((id) => !/^[\w-]{11}$/.test(id))) return failure(400, "bad_exclude_id");

  const decision = await checkRateLimit(req, { name: "wrapped-audio", limit: 30, windowSeconds: 60 });
  if (!decision.allowed) return rateLimitResponse(decision);

  const excluded = new Set(excludedIds);
  let videoId: string | null = null;
  let attemptedAudio = false;

  for (let attempt = 0; attempt < MAX_CANDIDATES; attempt++) {
    if (attempt === 0 && !retry && suppliedVideoId && !excluded.has(suppliedVideoId)) {
      videoId = suppliedVideoId;
    } else {
      videoId = await resolveVideo(
        title,
        artist,
        durationMs,
        retry || attempt > 0,
        [...excluded],
        album,
      ).catch(() => null);
    }
    if (!videoId || !/^[\w-]{11}$/.test(videoId) || excluded.has(videoId)) break;

    attemptedAudio = true;
    const upstream = await streamMailAudio(videoId, req.headers.get("range"), retry || attempt > 0).catch(() => null);
    if (upstream && (upstream.status === 200 || upstream.status === 206)) {
      return proxyAudio(upstream);
    }
    await upstream?.body?.cancel().catch(() => undefined);
    excluded.add(videoId);
    videoId = null;
  }

  return attemptedAudio ? failure(502, "audio_unavailable") : failure(404, "not_found");
}

function proxyAudio(upstream: Response): Response {
  const headers = new Headers(NO_STORE_HEADERS);
  headers.set("Content-Type", upstream.headers.get("content-type") ?? "audio/mp4");
  headers.set("Accept-Ranges", upstream.headers.get("accept-ranges") ?? "bytes");
  for (const name of ["content-length", "content-range"]) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }
  return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers });
}

function failure(status: 400 | 404 | 502, reason: string) {
  return NextResponse.json({ ok: false, reason }, { status, headers: NO_STORE_HEADERS });
}
