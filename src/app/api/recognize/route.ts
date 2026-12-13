import { NextRequest, NextResponse } from "next/server";
import { parseAudDResult } from "@/lib/audio-recognition";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const MAX_AUDIO_BYTES = 8 * 1024 * 1024;
const AUDD_TIMEOUT_MS = 12_000;

function json(data: Record<string, unknown>, status = 200) {
  return NextResponse.json(data, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function GET() {
  return json({ ok: true, enabled: Boolean(process.env.AUDD_API_TOKEN?.trim()) });
}

export async function POST(req: NextRequest) {
  const token = process.env.AUDD_API_TOKEN?.trim();
  if (!token) {
    return json({ ok: false, reason: "not_configured" }, 503);
  }

  const contentLength = Number(req.headers.get("content-length") ?? 0);
  if (contentLength > MAX_AUDIO_BYTES + 256_000) {
    return json({ ok: false, reason: "file_too_large" }, 413);
  }

  const decision = await checkRateLimit(req, { name: "audio-recognition", limit: 12, windowSeconds: 60 });
  if (!decision.allowed) {
    return rateLimitResponse(decision, { ok: false, reason: "rate_limited" });
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return json({ ok: false, reason: "bad_audio" }, 400);
  }

  const audio = form.get("file");
  if (!(audio instanceof Blob) || audio.size === 0) {
    return json({ ok: false, reason: "bad_audio" }, 400);
  }
  if (audio.size > MAX_AUDIO_BYTES) {
    return json({ ok: false, reason: "file_too_large" }, 413);
  }
  if (!audio.type.toLowerCase().startsWith("audio/")) {
    return json({ ok: false, reason: "unsupported_audio" }, 415);
  }

  const upstream = new FormData();
  upstream.set("api_token", token);
  upstream.set("return", "spotify");
  upstream.set(
    "file",
    audio,
    audio instanceof File && audio.name ? audio.name.slice(0, 120) : "onda-audio-sample.webm",
  );

  let response: Response;
  try {
    response = await fetch("https://api.audd.io/", {
      method: "POST",
      body: upstream,
      cache: "no-store",
      signal: AbortSignal.timeout(AUDD_TIMEOUT_MS),
    });
  } catch {
    return json({ ok: false, reason: "provider_unavailable" }, 502);
  }
  if (!response.ok) return json({ ok: false, reason: "provider_unavailable" }, 502);

  const payload = (await response.json().catch(() => null)) as
    | { status?: unknown; result?: unknown }
    | null;
  if (!payload || payload.status !== "success") {
    return json({ ok: false, reason: "provider_error" }, 502);
  }

  const song = parseAudDResult(payload);
  if (!song) return json({ ok: false, reason: "not_found" }, 404);
  return json({ ok: true, song });
}
