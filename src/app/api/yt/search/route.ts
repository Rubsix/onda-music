import { NextRequest, NextResponse } from "next/server";
import { searchYouTubeTracks, searchYouTubeVideos } from "@/lib/youtube-server";

export const dynamic = "force-dynamic";

/** GET /api/yt/search?q=<búsqueda>[&kind=songs|videos] → { tracks, videos } */
export async function GET(req: NextRequest) {
  const query = (req.nextUrl.searchParams.get("q") ?? "").trim();
  const requestedKind = req.nextUrl.searchParams.get("kind");
  // Typeahead only needs songs. Do not make the user wait for the separate,
  // heavier video catalog search before returning song suggestions.
  const kind = requestedKind === "songs" || requestedKind === "videos" ? requestedKind : "all";
  if (query.length < 2) return NextResponse.json({ tracks: [], videos: [] });
  if (query.length > 160) return NextResponse.json({ error: "query_too_long" }, { status: 400 });

  try {
    const [tracks, videos] = await Promise.all([
      kind !== "videos" ? searchYouTubeTracks(query) : Promise.resolve([]),
      kind !== "songs" ? searchYouTubeVideos(query) : Promise.resolve([]),
    ]);
    return NextResponse.json(
      { tracks, videos },
      {
        headers: {
          "cache-control": tracks.length > 0 || videos.length > 0
            ? "public, max-age=30, s-maxage=180, stale-while-revalidate=600"
            : "no-store",
        },
      },
    );
  } catch {
    return NextResponse.json({ error: "upstream_error" }, { status: 502 });
  }
}
