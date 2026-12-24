import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { hasSameOrigin } from "@/lib/request-security";
import {
  finishJamDuel, startJamDuel, voteJamDuel,
  addJamQueueTrack, removeJamQueueTrack, setJamQueueMode,
  addJamRequest,
  chatJam,
  createJamSession,
  dismissJamRequest,
  endJam,
  getJamRequest,
  reactJam,
  heartbeatJam,
  joinJam,
  leaveJam,
  previewJam,
  touchJam,
  voteJamRequest,
} from "@/lib/jam-store";

import { JamStorageError } from "@/lib/jam-persistence";

export const dynamic = "force-dynamic";

/** Vista previa pública de un Jam (para mostrar «Jam de X» antes de unirse). */
export async function GET(req: NextRequest) {
  const code = new URL(req.url).searchParams.get("code") ?? "";
  let preview;
  try { preview = await previewJam(code); }
  catch (error) { return NextResponse.json({ ok: false, error: error instanceof JamStorageError ? error.message : "No se pudo consultar el Jam." }, { status: 503 }); }
  if (!preview) {
    return NextResponse.json({ ok: false }, { status: 404 });
  }
  return NextResponse.json({ ok: true, ...preview });
}

export async function POST(req: NextRequest) {
  // La app Android y su servicio de fondo envían siempre el origen de ONDA.
  if (!hasSameOrigin(req)) {
    return NextResponse.json({ ok: false, reason: "forbidden_origin", error: "Solicitud de otro origen rechazada." }, { status: 403 });
  }
  const decision = await checkRateLimit(req, { name: "jam-actions", limit: 180, windowSeconds: 60 });
  if (!decision.allowed) {
    return rateLimitResponse(decision, { ok: false, reason: "rate_limited" });
  }

  try {
    const raw = await req.text();
    if (raw.length > 128 * 1024) return NextResponse.json({ ok: false, reason: "snapshot_too_large" }, { status: 413 });
    const body = (JSON.parse(raw || "{}")) as {
      action?: string;
      code?: string;
      name?: string;
      hostToken?: string;
      guestToken?: string;
      track?: Parameters<typeof createJamSession>[1]["track"];
      requestTrack?: unknown;
      queueMode?: unknown;
      trackKey?: unknown;
      takeOps?: unknown;
      duelA?: unknown;
      duelB?: unknown;
      duelId?: string;
      side?: unknown;
      requestId?: string;
      emoji?: string;
      text?: string;
      positionMs?: number;
      positionAt?: number;
      paused?: boolean;
      queue?: Parameters<typeof createJamSession>[1]["queue"];
      queueIndex?: number;
    };

    switch (body.action) {
      case "create": {
        const session = await createJamSession(body.name ?? "", {
          track: body.track ?? null,
          positionMs: body.positionMs ?? 0,
          paused: body.paused ?? true,
          queue: body.queue ?? [],
          queueIndex: body.queueIndex ?? 0,
        }, body.positionAt);
        return NextResponse.json({ ok: true, code: session.code, hostToken: session.hostToken, serverTime: Date.now() });
      }
      case "heartbeat": {
        if (!body.code || !body.hostToken) return NextResponse.json({ ok: false }, { status: 400 });
        const r = await heartbeatJam(body.code, body.hostToken, {
          track: body.track ?? null,
          positionMs: body.positionMs ?? 0,
          paused: body.paused ?? true,
          queue: body.queue ?? [],
          queueIndex: body.queueIndex ?? 0,
        }, body.positionAt, body.takeOps === true);
        // serverTime: los teléfonos ajustan su reloj al del servidor para sincronizar.
        return NextResponse.json({ ...r, serverTime: Date.now() }, { status: r.ok ? 200 : 404 });
      }
      case "join": {
        if (!body.code) return NextResponse.json({ ok: false, reason: "not_found" }, { status: 404 });
        const r = await joinJam(body.code, body.name ?? "");
        return NextResponse.json({ ...r, serverTime: Date.now() }, { status: r.ok ? 200 : 404 });
      }
      case "touch": {
        if (!body.code || !body.guestToken) {
          return NextResponse.json({ ok: false, reason: "unknown_guest" }, { status: 400 });
        }
        const r = await touchJam(body.code, body.guestToken);
        return NextResponse.json({ ...r, serverTime: Date.now() }, { status: r.ok ? 200 : 410 });
      }
      case "request": {
        if (!body.code || !body.guestToken) return NextResponse.json({ ok: false, reason: "bad_request" }, { status: 400 });
        const result = await addJamRequest(body.code, body.guestToken, body.requestTrack);
        return NextResponse.json(result, { status: result.ok ? 200 : 404 });
      }
      case "voteRequest": {
        if (!body.code || !body.requestId || (!body.guestToken && !body.hostToken)) {
          return NextResponse.json({ ok: false, reason: "bad_request" }, { status: 400 });
        }
        const r = await voteJamRequest(body.code, body.requestId, body.guestToken, body.hostToken);
        return NextResponse.json(r, { status: r.ok ? 200 : 404 });
      }
      case "playRequest": {
        if (!body.code || !body.hostToken || !body.requestId) return NextResponse.json({ ok: false, reason: "bad_request" }, { status: 400 });
        const result = await getJamRequest(body.code, body.hostToken, body.requestId);
        if (result.ok) await dismissJamRequest(body.code, body.hostToken, body.requestId);
        return NextResponse.json(result, { status: result.ok ? 200 : 404 });
      }
      case "dismissRequest": {
        if (!body.code || !body.hostToken || !body.requestId) return NextResponse.json({ ok: false, reason: "bad_request" }, { status: 400 });
        const ok = await dismissJamRequest(body.code, body.hostToken, body.requestId);
        return NextResponse.json({ ok }, { status: ok ? 200 : 404 });
      }
      // Modos de la cola: el anfitrión decide si los invitados añaden o quitan canciones.
      case "queueMode": {
        if (!body.code || !body.hostToken) return NextResponse.json({ ok: false, reason: "bad_request" }, { status: 400 });
        const result = await setJamQueueMode(body.code, body.hostToken, body.queueMode);
        return NextResponse.json(result, { status: result.ok ? 200 : result.reason === "bad_mode" ? 400 : 404 });
      }
      case "queueAdd": {
        if (!body.code || !body.guestToken) return NextResponse.json({ ok: false, reason: "bad_request" }, { status: 400 });
        const result = await addJamQueueTrack(body.code, body.guestToken, body.requestTrack);
        return NextResponse.json(result, { status: result.ok ? 200 : result.reason === "requests_only" ? 403 : result.reason === "bad_track" ? 400 : 404 });
      }
      case "queueRemove": {
        if (!body.code || !body.guestToken) return NextResponse.json({ ok: false, reason: "bad_request" }, { status: 400 });
        const result = await removeJamQueueTrack(body.code, body.guestToken, body.trackKey);
        return NextResponse.json(result, { status: result.ok ? 200 : result.reason === "host_only" ? 403 : 404 });
      }
      // Duelo (Laboratorio): el anfitrión elige dos canciones, todos votan y la ganadora suena.
      case "duelStart": {
        if (!body.code || !body.hostToken) return NextResponse.json({ ok: false, reason: "bad_request" }, { status: 400 });
        const result = await startJamDuel(body.code, body.hostToken, body.duelA, body.duelB);
        return NextResponse.json(result, { status: result.ok ? 200 : result.reason === "bad_track" ? 400 : 404 });
      }
      case "duelVote": {
        if (!body.code || !body.duelId || (!body.guestToken && !body.hostToken)) return NextResponse.json({ ok: false, reason: "bad_request" }, { status: 400 });
        const result = await voteJamDuel(body.code, body.duelId, body.side, body.guestToken, body.hostToken);
        return NextResponse.json(result, { status: result.ok ? 200 : result.reason === "duel_closed" ? 409 : 404 });
      }
      case "duelFinish": {
        if (!body.code || !body.hostToken || !body.duelId) return NextResponse.json({ ok: false, reason: "bad_request" }, { status: 400 });
        const result = await finishJamDuel(body.code, body.hostToken, body.duelId);
        return NextResponse.json(result, { status: result.ok ? 200 : 404 });
      }
      case "react": {
        if (!body.code) return NextResponse.json({ ok: false, reason: "bad_request" }, { status: 400 });
        const result = await reactJam(body.code, body.guestToken, body.hostToken, body.emoji ?? "");
        return NextResponse.json(result, { status: result.ok ? 200 : 404 });
      }
      case "chat": {
        if (!body.code || (!body.guestToken && !body.hostToken)) return NextResponse.json({ ok: false, reason: "bad_request" }, { status: 400 });
        const result = await chatJam(body.code, body.guestToken, body.hostToken, body.text);
        return NextResponse.json(result, { status: result.ok ? 200 : result.reason === "empty" ? 400 : 404 });
      }
      case "leave": {
        if (body.code && body.guestToken) await leaveJam(body.code, body.guestToken);
        return NextResponse.json({ ok: true });
      }
      case "end": {
        if (!body.code || !body.hostToken) return NextResponse.json({ ok: false }, { status: 400 });
        const ok = await endJam(body.code, body.hostToken);
        return NextResponse.json({ ok }, { status: ok ? 200 : 404 });
      }
      default:
        return NextResponse.json({ ok: false, reason: "bad_action" }, { status: 400 });
    }
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: e instanceof JamStorageError ? e.message : "No se pudo sincronizar el Jam.", reason: "jam_error" },
      { status: e instanceof JamStorageError ? 503 : 500 },
    );
  }
}
