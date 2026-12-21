import { NextRequest, NextResponse } from "next/server";
import { AudioLinkCache, audioLinkHeaders, parseAudioLinkRequest } from "@/lib/audio-link-cache";
import type { DownloadQuality } from "@/lib/download-quality";
import { getLiveInstances, pickPipedAudio, type PipedPick } from "@/lib/piped";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/**
 * GET /api/yt/stream?videoId=<id>[&fresh=1][&quality=low|standard|high] → { url, mime, bitrate }
 * Audio directo vía Piped (instancias vivas dinámicas) para el motor <audio>
 * nativo, que sí reproduce en fondo en móvil. Las URLs de googlevideo caducan
 * (~6h): `audio-link-cache` no las reparte si les queda menos de lo que la web las guarda.
 */
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";

const cache = new AudioLinkCache<PipedPick>();

async function tryInstance(base: string, id: string, quality?: DownloadQuality): Promise<PipedPick> {
  const res = await fetch(`${base}/streams/${id}`, {
    signal: AbortSignal.timeout(4500),
    cache: "no-store",
    headers: { "User-Agent": UA },
  });
  if (!res.ok) throw new Error(`piped ${res.status}`);
  const best = pickPipedAudio(await res.json(), quality);
  if (!best) throw new Error("no audio");
  return best;
}

export async function GET(req: NextRequest) {
  const id = (req.nextUrl.searchParams.get("videoId") ?? "").trim();
  if (!/^[\w-]{11}$/.test(id)) return NextResponse.json({ error: "bad_id" }, { status: 400 });
  const decision = await checkRateLimit(req, { name: "youtube-stream", limit: 90, windowSeconds: 60 });
  if (!decision.allowed) return rateLimitResponse(decision);
  const request = parseAudioLinkRequest(req.nextUrl.searchParams, id);
  const hit = cache.get(request);
  if (hit) return NextResponse.json(hit.value, { headers: audioLinkHeaders(request, hit.until) });

  const store = (link: PipedPick) =>
    NextResponse.json(link, { headers: audioLinkHeaders(request, cache.set(request, link)) });
  const bases = await getLiveInstances();
  // Carrera con 3; si todas fallan, el resto en serie.
  const raced = await Promise.allSettled(bases.slice(0, 3).map((b) => tryInstance(b, id, request.quality)));
  for (const r of raced) {
    if (r.status === "fulfilled") return store(r.value);
  }
  for (const base of bases.slice(3)) {
    try {
      return store(await tryInstance(base, id, request.quality));
    } catch {
      /* siguiente instancia */
    }
  }
  return NextResponse.json({ error: "no_stream" }, { status: 502 });
}
