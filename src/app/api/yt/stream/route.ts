import { NextRequest, NextResponse } from "next/server";
import { getLiveInstances, pickPipedAudio } from "@/lib/piped";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/**
 * GET /api/yt/stream?videoId=<id> → { url, mime, bitrate }
 * Audio directo vía Piped (instancias vivas dinámicas) para el motor <audio>
 * nativo, que sí reproduce en fondo en móvil. Las URLs de googlevideo caducan
 * (~6h): caché CDN + cliente con TTL corto y re-resolución.
 */
const CDN_HEADERS = {
  "cache-control": "public, s-maxage=14400, stale-while-revalidate=86400",
};
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";

interface Cached {
  url: string;
  mime: string;
  bitrate: number;
  at: number;
}

const cache = new Map<string, Cached>();
const CACHE_TTL_MS = 4 * 3600_000;

async function tryInstance(base: string, id: string): Promise<Cached> {
  const res = await fetch(`${base}/streams/${id}`, {
    signal: AbortSignal.timeout(4500),
    cache: "no-store",
    headers: { "User-Agent": UA },
  });
  if (!res.ok) throw new Error(`piped ${res.status}`);
  const best = pickPipedAudio(await res.json());
  if (!best) throw new Error("no audio");
  return { ...best, at: Date.now() };
}

export async function GET(req: NextRequest) {
  const id = (req.nextUrl.searchParams.get("videoId") ?? "").trim();
  if (!/^[\w-]{11}$/.test(id)) return NextResponse.json({ error: "bad_id" }, { status: 400 });
  const decision = await checkRateLimit(req, { name: "youtube-stream", limit: 90, windowSeconds: 60 });
  if (!decision.allowed) return rateLimitResponse(decision);
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
    return NextResponse.json(
      { url: hit.url, mime: hit.mime, bitrate: hit.bitrate },
      { headers: CDN_HEADERS },
    );
  }
  const bases = await getLiveInstances();
  // Carrera con 3; si todas fallan, el resto en serie.
  const raced = await Promise.allSettled(bases.slice(0, 3).map((b) => tryInstance(b, id)));
  for (const r of raced) {
    if (r.status === "fulfilled") {
      if (cache.size > 2000) cache.clear();
      cache.set(id, r.value);
      return NextResponse.json(
        { url: r.value.url, mime: r.value.mime, bitrate: r.value.bitrate },
        { headers: CDN_HEADERS },
      );
    }
  }
  for (const base of bases.slice(3)) {
    try {
      const s = await tryInstance(base, id);
      if (cache.size > 2000) cache.clear();
      cache.set(id, s);
      return NextResponse.json(
        { url: s.url, mime: s.mime, bitrate: s.bitrate },
        { headers: CDN_HEADERS },
      );
    } catch {
      /* siguiente instancia */
    }
  }
  return NextResponse.json({ error: "no_stream" }, { status: 502 });
}
