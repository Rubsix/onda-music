import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { hasSameOrigin } from "@/lib/request-security";
import { SocialStorageError } from "@/lib/social-kv";
import {
  SocialError,
  addFriendByCode,
  authenticate,
  clearTaste,
  editSharedPlaylist,
  getFusion,
  getInbox,
  getSharedPlaylist,
  publishTaste,
  readConversation,
  registerProfile,
  removeFriend,
  renameProfile,
  respondToRequest,
  sendMessage,
} from "@/lib/social-store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const noStore = { "Cache-Control": "no-store" };
const json = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status, headers: noStore });

/** Chat entre amigos: una sola ruta POST con `action`. La clave del perfil viaja en el cuerpo, nunca en la URL. */
export async function POST(req: NextRequest) {
  if (!hasSameOrigin(req)) return json({ ok: false, reason: "forbidden_origin" }, 403);
  const general = await checkRateLimit(req, { name: "social-api", limit: 240, windowSeconds: 60 });
  if (!general.allowed) return rateLimitResponse(general, { ok: false, reason: "rate_limited" });

  let body: Record<string, unknown>;
  try {
    const raw = await req.text();
    // 32 KB: cabe la muestra de gustos de la fusión (50 canciones con portada).
    if (raw.length > 32 * 1024) return json({ ok: false, reason: "too_large" }, 413);
    const parsed: unknown = JSON.parse(raw || "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    body = parsed as Record<string, unknown>;
  } catch {
    return json({ ok: false, reason: "bad_body" }, 400);
  }

  const action = typeof body.action === "string" ? body.action : "";
  try {
    if (action === "register") {
      const limit = await checkRateLimit(req, { name: "social-register", limit: 6, windowSeconds: 3600 });
      if (!limit.allowed) return rateLimitResponse(limit, { ok: false, reason: "rate_limited" });
      return json({ ok: true, ...(await registerProfile(body.name)) });
    }

    const me = await authenticate(body.id, body.token);
    switch (action) {
      case "inbox":
        return json({ ok: true, inbox: await getInbox(me) });
      case "rename":
        return json({ ok: true, me: await renameProfile(me, body.name) });
      case "add": {
        const limit = await checkRateLimit(req, { name: "social-add", limit: 30, windowSeconds: 3600 });
        if (!limit.allowed) return rateLimitResponse(limit, { ok: false, reason: "rate_limited" });
        return json({ ok: true, ...(await addFriendByCode(me, body.code)) });
      }
      case "respond":
        await respondToRequest(me, body.friendId, body.accept === true);
        return json({ ok: true });
      case "remove":
        await removeFriend(me, body.friendId);
        return json({ ok: true });
      case "messages":
        return json({ ok: true, ...(await readConversation(me, body.friendId, body.since)) });
      case "send": {
        const limit = await checkRateLimit(req, { name: "social-send", limit: 40, windowSeconds: 60 });
        if (!limit.allowed) return rateLimitResponse(limit, { ok: false, reason: "rate_limited" });
        return json({ ok: true, message: await sendMessage(me, body.friendId, body) });
      }
      // Playlist en común con un amigo (Laboratorio).
      case "sharedGet":
        return json({ ok: true, items: await getSharedPlaylist(me, body.friendId) });
      case "sharedEdit": {
        const limit = await checkRateLimit(req, { name: "social-shared", limit: 60, windowSeconds: 60 });
        if (!limit.allowed) return rateLimitResponse(limit, { ok: false, reason: "rate_limited" });
        return json({ ok: true, items: await editSharedPlaylist(me, body.friendId, { add: body.add, remove: body.remove }) });
      }
      // Playlist fusión (Laboratorio): cada uno comparte una muestra de sus gustos con sus amigos.
      case "tastePublish": {
        const limit = await checkRateLimit(req, { name: "social-taste", limit: 20, windowSeconds: 3600 });
        if (!limit.allowed) return rateLimitResponse(limit, { ok: false, reason: "rate_limited" });
        const taste = await publishTaste(me, { tracks: body.tracks, artists: body.artists });
        return json({ ok: true, updatedAt: taste.updatedAt, count: taste.tracks.length });
      }
      case "tasteClear":
        await clearTaste(me);
        return json({ ok: true });
      case "fusion":
        return json({ ok: true, ...(await getFusion(me, body.friendId)) });
      default:
        return json({ ok: false, reason: "bad_action" }, 400);
    }
  } catch (error) {
    if (error instanceof SocialError) return json({ ok: false, reason: error.reason }, error.status);
    if (error instanceof SocialStorageError) return json({ ok: false, reason: "storage_unavailable" }, 503);
    return json({ ok: false, reason: "server_error" }, 500);
  }
}
