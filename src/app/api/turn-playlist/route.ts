import { NextRequest, NextResponse } from "next/server";
import { hasSameOrigin } from "@/lib/request-security";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";
import {
  addTurnPlaylistSong,
  createTurnPlaylist,
  endTurnPlaylist,
  getTurnPlaylistState,
  isTurnPlaylistAvailable,
  joinTurnPlaylist,
  leaveTurnPlaylist,
} from "@/lib/turn-playlist-store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function json(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
}


function statusFor(reason?: string): number {
  switch (reason) {
    case "not_found":
    case "expired":
      return 404;
    case "ended":
      return 410;
    case "unknown_participant":
    case "not_host":
      return 403;
    case "not_your_turn":
    case "waiting_for_players":
    case "duplicate_track":
    case "room_full":
    case "playlist_full":
      return 409;
    default:
      return 400;
  }
}

export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return json({ ok: false, reason: "origin_rejected" }, 403);
  const decision = await checkRateLimit(request, { name: "turn-playlist", limit: 180, windowSeconds: 60 });
  if (!decision.allowed) return rateLimitResponse(decision, { ok: false, reason: "rate_limited" });
  if (!isTurnPlaylistAvailable()) {
    return json(
      { ok: false, reason: "database_required", message: "Las playlists compartidas necesitan una base de datos configurada." },
      503,
    );
  }

  const body = (await request.json().catch(() => ({}))) as {
    action?: string;
    code?: string;
    token?: string;
    name?: string;
    title?: string;
    track?: unknown;
  };

  try {
    switch (body.action) {
      case "create": {
        const result = await createTurnPlaylist(body.title ?? "", body.name ?? "");
        return json(result, result.ok ? 201 : statusFor(result.reason));
      }
      case "join": {
        if (!body.code) return json({ ok: false, reason: "not_found" }, 404);
        const result = await joinTurnPlaylist(body.code, body.name ?? "");
        return json(result, result.ok ? 200 : statusFor(result.reason));
      }
      case "state": {
        if (!body.code || !body.token) return json({ ok: false, reason: "unknown_participant" }, 400);
        const result = await getTurnPlaylistState(body.code, body.token);
        return json(result, result.ok ? 200 : statusFor(result.reason));
      }
      case "add": {
        if (!body.code || !body.token) return json({ ok: false, reason: "unknown_participant" }, 400);
        const result = await addTurnPlaylistSong(body.code, body.token, body.track);
        return json(result, result.ok ? 200 : statusFor(result.reason));
      }
      case "leave": {
        if (!body.code || !body.token) return json({ ok: false, reason: "unknown_participant" }, 400);
        const result = await leaveTurnPlaylist(body.code, body.token);
        return json(result, result.ok ? 200 : statusFor(result.reason));
      }
      case "end": {
        if (!body.code || !body.token) return json({ ok: false, reason: "not_host" }, 400);
        const result = await endTurnPlaylist(body.code, body.token);
        return json(result, result.ok ? 200 : statusFor(result.reason));
      }
      default:
        return json({ ok: false, reason: "bad_action" }, 400);
    }
  } catch (error) {
    console.error("[turn-playlist] request failed", error);
    return json({ ok: false, reason: "store_error" }, 500);
  }
}
