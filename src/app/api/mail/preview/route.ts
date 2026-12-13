import { NextRequest, NextResponse } from "next/server";
import { isAllowedAudiusStreamUrl, resolveAudiusPreviewUrl } from "@/lib/audius-preview";
import { getMailPreviewLookup } from "@/lib/mail-store";

export const dynamic = "force-dynamic";

const UPSTREAM_TIMEOUT_MS = 60_000;
const MAX_REDIRECTS = 4;
const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
};

/**
 * Server-side preview proxy. Neither the track metadata nor Audius' signed
 * media URL is sent to the browser; only the audio bytes are streamed through.
 */
export async function HEAD(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code") ?? "";
  const trackIndex = Number(req.nextUrl.searchParams.get("track") ?? "0");
  const lookup = await getMailPreviewLookup(code, trackIndex);
  if (!lookup || lookup.audioMode !== "youtube") return failure(404);

  const streamUrl = await resolveAudiusPreviewUrl(lookup.title, lookup.artist, lookup.durationMs);
  if (!streamUrl) return failure(404);

  return new Response(null, {
    status: 200,
    headers: { ...NO_STORE_HEADERS, "Content-Type": "audio/mpeg", "Accept-Ranges": "bytes" },
  });
}

export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code") ?? "";
  const trackIndex = Number(req.nextUrl.searchParams.get("track") ?? "0");
  const lookup = await getMailPreviewLookup(code, trackIndex);
  if (!lookup || lookup.audioMode !== "youtube") return failure(404);

  const streamUrl = await resolveAudiusPreviewUrl(lookup.title, lookup.artist, lookup.durationMs);
  if (!streamUrl) return failure(404);

  const upstream = await fetchAudio(streamUrl, req.headers.get("range"));
  if (!upstream) return failure(502);
  if (upstream.status !== 200 && upstream.status !== 206) {
    await upstream.body?.cancel().catch(() => undefined);
    return failure(502);
  }

  const headers = new Headers(NO_STORE_HEADERS);
  headers.set("Content-Type", upstream.headers.get("content-type") ?? "audio/mpeg");
  headers.set("Accept-Ranges", upstream.headers.get("accept-ranges") ?? "bytes");
  for (const name of ["content-length", "content-range"]) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }

  return new Response(upstream.body, { status: upstream.status, headers });
}

function failure(status: 404 | 502) {
  return NextResponse.json(
    { ok: false, reason: status === 404 ? "preview_unavailable" : "preview_provider_error" },
    { status, headers: NO_STORE_HEADERS },
  );
}

async function fetchAudio(url: string, range: string | null): Promise<Response | null> {
  let target = url;
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    if (!isAllowedAudiusStreamUrl(target)) return null;

    let response: Response;
    try {
      response = await fetch(target, {
        headers: range ? { Range: range } : undefined,
        cache: "no-store",
        redirect: "manual",
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
    } catch {
      return null;
    }

    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    const location = response.headers.get("location");
    await response.body?.cancel().catch(() => undefined);
    if (!location || redirects === MAX_REDIRECTS) return null;

    try {
      target = new URL(location, target).toString();
    } catch {
      return null;
    }
  }
  return null;
}
