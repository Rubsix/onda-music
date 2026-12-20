import { NextRequest, NextResponse } from "next/server";
import { radioFor, videoRadioFor } from "@/lib/youtube-server";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/** GET /api/yt/radio?v=<videoId>[&kind=videos] → { tracks } */
export async function GET(req: NextRequest) {
  const v = req.nextUrl.searchParams.get("v") ?? "";
  if (!/^[\w-]{11}$/.test(v)) return NextResponse.json({ error: "bad_id" }, { status: 400 });
  const decision = await checkRateLimit(req, { name: "youtube-radio", limit: 30, windowSeconds: 60 });
  if (!decision.allowed) return rateLimitResponse(decision);
  try {
    // kind=videos: radio de videos similares (sección Videos), no la radio musical.
    const tracks = req.nextUrl.searchParams.get("kind") === "videos" ? await videoRadioFor(v) : await radioFor(v);
    return NextResponse.json(
      { tracks },
      {
        headers: {
          // Vacía suele ser un fallo de YouTube: guardarla dejaría a todos sin radio una hora.
          "cache-control": tracks.length > 0
            ? "public, s-maxage=3600, stale-while-revalidate=86400"
            : "no-store",
        },
      },
    );
  } catch {
    return NextResponse.json({ error: "upstream_error" }, { status: 502 });
  }
}
