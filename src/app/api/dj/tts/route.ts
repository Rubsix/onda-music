import { NextRequest, NextResponse } from "next/server";
import {
  LIVI_VOICE_PRESETS,
  LiviTtsError,
  synthesizeLiviSpeech,
} from "@/lib/dj-tts";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";

// Necesita Node: `msedge-tts` habla por un WebSocket real (`ws`).
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export type { LiviVoicePreset } from "@/lib/dj-tts";
export { LIVI_VOICE_PRESETS };

function audioResponse(buf: Buffer, cacheControl: string): NextResponse {
  return new NextResponse(new Uint8Array(buf), {
    status: 200,
    headers: {
      "Content-Type": "audio/mpeg",
      "Content-Length": String(buf.length),
      "Cache-Control": cacheControl,
    },
  });
}

function ttsError(error: unknown): NextResponse {
  const retryable = !(error instanceof LiviTtsError) || error.retryable;
  return NextResponse.json(
    { error: (error as Error)?.message || "tts_error", fallback: "browser-tts" },
    {
      status: retryable ? 502 : 400,
      headers: { "Cache-Control": "no-store" },
    },
  );
}

async function limited(req: NextRequest): Promise<NextResponse | null> {
  const decision = await checkRateLimit(req, { name: "dj-tts", limit: 20, windowSeconds: 60 });
  return decision.allowed ? null : rateLimitResponse(decision);
}

export async function GET(req: NextRequest) {
  const limitedResponse = await limited(req);
  if (limitedResponse) return limitedResponse;
  try {
    const text = req.nextUrl.searchParams.get("text") ?? "";
    const voice = req.nextUrl.searchParams.get("voice") ?? undefined;
    return audioResponse(await synthesizeLiviSpeech(text, voice), "public, max-age=3600, s-maxage=86400");
  } catch (error) {
    return ttsError(error);
  }
}

export async function POST(req: NextRequest) {
  const limitedResponse = await limited(req);
  if (limitedResponse) return limitedResponse;
  try {
    const body = (await req.json().catch(() => ({}))) as { text?: string; voice?: string };
    return audioResponse(await synthesizeLiviSpeech(body.text ?? "", body.voice ?? null), "no-store");
  } catch (error) {
    return ttsError(error);
  }
}
