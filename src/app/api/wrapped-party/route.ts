import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { hasSameOrigin } from "@/lib/request-security";
import { JamStorageError } from "@/lib/jam-persistence";
import { answerParty, createParty, getParty } from "@/lib/wrapped-party-store";

export const dynamic = "force-dynamic";

/** Wrapped Party: lectura pública del quiz (sin respuestas) y su tabla. */
export async function GET(req: NextRequest) {
  const code = new URL(req.url).searchParams.get("code") ?? "";
  try {
    const party = await getParty(code);
    return party ? NextResponse.json({ ok: true, party }) : NextResponse.json({ ok: false, reason: "not_found" }, { status: 404 });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof JamStorageError ? error.message : "No se pudo abrir la fiesta." }, { status: 503 });
  }
}

export async function POST(req: NextRequest) {
  // La app Android y su servicio de fondo envían siempre el origen de ONDA.
  if (!hasSameOrigin(req)) {
    return NextResponse.json({ ok: false, reason: "forbidden_origin", error: "Solicitud de otro origen rechazada." }, { status: 403 });
  }
  const decision = await checkRateLimit(req, { name: "wrapped-party", limit: 40, windowSeconds: 60 });
  if (!decision.allowed) return rateLimitResponse(decision, { ok: false, reason: "rate_limited" });
  try {
    const raw = await req.text();
    if (raw.length > 32 * 1024) return NextResponse.json({ ok: false, reason: "too_large" }, { status: 413 });
    const body = JSON.parse(raw || "{}") as { action?: string; code?: string; hostName?: string; periodLabel?: string; questions?: unknown; playerId?: string; name?: string; answers?: unknown };
    if (body.action === "create") {
      const result = await createParty(body.hostName, body.periodLabel, body.questions);
      return NextResponse.json(result, { status: result.ok ? 200 : 400 });
    }
    if (body.action === "answer") {
      const result = await answerParty(body.code ?? "", body.playerId, body.name, body.answers);
      return NextResponse.json(result, { status: result.ok ? 200 : result.reason === "not_found" ? 404 : 400 });
    }
    return NextResponse.json({ ok: false, reason: "bad_action" }, { status: 400 });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof JamStorageError ? error.message : "No se pudo guardar la jugada." }, { status: 503 });
  }
}
