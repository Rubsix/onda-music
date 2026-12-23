import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { hasSameOrigin } from "@/lib/request-security";
import { cleanLinesForTranslation, parseGoogleTranslation } from "@/lib/lab/translate";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const noStore = { "Cache-Control": "no-store" };
/** Traducciones recientes en memoria: la misma canción no se traduce dos veces seguidas. */
const memory = new Map<string, { lines: string[]; source: string }>();

/**
 * POST /api/lab/translate { lines: string[] } → { lines, source }: la letra en español,
 * línea a línea (Laboratorio). Solo recibe el texto de la letra; no guarda nada del usuario.
 */
export async function POST(req: NextRequest) {
  if (!hasSameOrigin(req)) return NextResponse.json({ ok: false, reason: "forbidden_origin" }, { status: 403, headers: noStore });
  const limit = await checkRateLimit(req, { name: "lab-translate", limit: 30, windowSeconds: 60 });
  if (!limit.allowed) return rateLimitResponse(limit, { ok: false, reason: "rate_limited" });
  let lines: string[] | null = null;
  try {
    const raw = await req.text();
    if (raw.length > 32 * 1024) return NextResponse.json({ ok: false, reason: "too_large" }, { status: 413, headers: noStore });
    lines = cleanLinesForTranslation((JSON.parse(raw || "{}") as { lines?: unknown }).lines);
  } catch { /* cuerpo inválido */ }
  if (!lines) return NextResponse.json({ ok: false, reason: "bad_lines" }, { status: 400, headers: noStore });

  const joined = lines.join("\n");
  const cached = memory.get(joined);
  if (cached) return NextResponse.json({ ok: true, ...cached }, { headers: noStore });
  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=es&dt=t&q=${encodeURIComponent(joined)}`;
    const response = await fetch(url, { signal: AbortSignal.timeout(8_000), cache: "no-store" });
    if (!response.ok) throw new Error(String(response.status));
    const parsed = parseGoogleTranslation(await response.json(), lines.length);
    if (!parsed) throw new Error("shape");
    if (memory.size > 200) memory.delete(memory.keys().next().value as string);
    memory.set(joined, parsed);
    return NextResponse.json({ ok: true, ...parsed }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, reason: "translate_unavailable" }, { status: 502, headers: noStore });
  }
}
