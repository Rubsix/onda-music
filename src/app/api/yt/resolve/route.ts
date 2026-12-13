import { NextRequest, NextResponse } from "next/server";
import { resolveVideo } from "@/lib/youtube-server";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/** GET /api/yt/resolve?t=<título>&a=<artista>&d=<duración ms> → { videoId } */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const title = (sp.get("t") ?? "").trim();
  const artist = (sp.get("a") ?? "").trim();
  const album = (sp.get("al") ?? "").trim();
  const dur = Number(sp.get("d") ?? 0) || 0;
  const retry = sp.get("retry") === "1";
  const excludeVideoId = (sp.get("exclude") ?? "").trim();
  if (!title) return NextResponse.json({ error: "missing_title" }, { status: 400 });
  if (excludeVideoId && !/^[\w-]{11}$/.test(excludeVideoId)) {
    return NextResponse.json({ error: "bad_exclude_id" }, { status: 400 });
  }
  if (title.length > 200 || artist.length > 120 || album.length > 200) {
    return NextResponse.json({ error: "query_too_long" }, { status: 400 });
  }
  const decision = await checkRateLimit(req, { name: "youtube-resolve", limit: 90, windowSeconds: 60 });
  if (!decision.allowed) return rateLimitResponse(decision);
  const videoId = await resolveVideo(title, artist, dur, retry, excludeVideoId || undefined, album);
  if (!videoId) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json(
    { videoId },
    {
      headers: {
        "cache-control": retry
          ? "no-store"
          : "public, s-maxage=86400, stale-while-revalidate=604800",
      },
    },
  );
}
