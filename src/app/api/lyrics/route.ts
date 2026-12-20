import { NextRequest, NextResponse } from "next/server";
import { resolveSpotuiSession, spotuiGetLyrics } from "@/lib/spotui-engine";
import { parseLrc, type LyricsResponse } from "@/lib/lyrics-types";

export const dynamic = "force-dynamic";
export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams;
  const id = params.get("id") || "";
  const title = (params.get("title") || "").trim().slice(0, 200);
  const artist = (params.get("artist") || "").trim().slice(0, 200);
  const album = (params.get("album") || "").trim().slice(0, 200);
  if (!title || !artist) return NextResponse.json({ error: "missing_track" }, { status: 400 });
  const duration = Math.min(86400, Math.max(0, Number(params.get("duration")) || 0));
  // Letra de Spotify sin tiempos: sirve para leer, pero no para seguir la canción.
  let plain: LyricsResponse | null = null;
  if (/^[A-Za-z0-9]{22}$/.test(id)) {
    try {
      const session = await resolveSpotuiSession(req.headers);
      const lyrics = await spotuiGetLyrics(session.token, id);
      if (lyrics.lines.length) {
        const found: LyricsResponse = { ...lyrics, provider: "Spotify" };
        // Sin duración, LRCLIB podría dar los tiempos de otra versión.
        if (lyrics.synced || !duration) return NextResponse.json(found, { headers: { "cache-control": "no-store" } });
        plain = found;
      }
    } catch { /* letra pública de respaldo; no exige una sesión personal */ }
  }
  try {
    const query = new URLSearchParams({ track_name: title, artist_name: artist });
    if (album) query.set("album_name", album);
    if (duration) query.set("duration", String(Math.round(duration)));
    const response = await fetch(`https://lrclib.net/api/get?${query}`, {
      headers: { "User-Agent": "ONDA/1.0 (https://github.com/Rubsix/spotv3)", Accept: "application/json" },
      signal: AbortSignal.timeout(plain ? 4000 : 8000),
    });
    if (!response.ok) throw new Error("not_found");
    const data = await response.json() as { syncedLyrics?: string; plainLyrics?: string; instrumental?: boolean };
    const synced = data.syncedLyrics ? parseLrc(data.syncedLyrics) : [];
    if (plain && !synced.length) return NextResponse.json(plain, { headers: { "cache-control": "no-store" } });
    const lyrics: LyricsResponse = {
      synced: synced.length > 0,
      lines: synced.length ? synced : (data.plainLyrics || "").split(/\r?\n/).filter((words) => words.trim()).map((words) => ({ startMs: 0, words })),
      provider: "LRCLIB", instrumental: data.instrumental,
    };
    return NextResponse.json(lyrics, { headers: { "cache-control": "no-store" } });
  } catch {
    if (plain) return NextResponse.json(plain, { headers: { "cache-control": "no-store" } });
    return NextResponse.json({ synced: false, lines: [] }, { status: 404 });
  }
}
