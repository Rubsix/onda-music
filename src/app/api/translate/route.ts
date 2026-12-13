import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/**
 * Proxy de traducción de texto para letras de canciones (español como
 * destino). El cliente envía un batch de líneas (máx. 30) y cada línea se
 * traduce con un request individual al endpoint público de Google
 * (client=gtx, sin API key) — el formato documentado por la comunidad.
 * Si una línea falla en gtx, se prueba el endpoint alternativo
 * (dict-chrome-ex). Todo con timeouts para que el request nunca se quede
 * colgado: las líneas sin traducir devuelven el original.
 */

const MAX_LINES = 30;
const MAX_LINE_LEN = 500;
const CONCURRENCY = 8;
const LINE_TIMEOUT_MS = 6_000;
const BATCH_DEADLINE_MS = 8_000;
function cleanHtml(s: string): string {
  return s
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

/** Traduce UNA línea con gtx; si falla, dict-chrome-ex. null = sin traducir. */
async function translateLine(text: string, to: string): Promise<string | null> {
  const q = encodeURIComponent(text);
  try {
    const res = await fetch(
      `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(to)}&dt=t&q=${q}`,
      { cache: "no-store", signal: AbortSignal.timeout(LINE_TIMEOUT_MS) },
    );
    if (res.ok) {
      const data = (await res.json()) as unknown[];
      const first = data[0];
      if (Array.isArray(first)) {
        const out = first
          .map((seg) => (Array.isArray(seg) && typeof seg[0] === "string" ? (seg[0] as string) : ""))
          .join("");
        if (out) return out;
      }
    } else {
      console.warn(`[translate] gtx http ${res.status}`);
    }
  } catch (e) {
    console.warn("[translate] gtx fallo:", e instanceof Error ? e.message : String(e));
  }
  try {
    const res2 = await fetch(
      `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=${encodeURIComponent(to)}&q=${q}`,
      { cache: "no-store", signal: AbortSignal.timeout(LINE_TIMEOUT_MS) },
    );
    if (res2.ok) {
      const d = (await res2.json()) as { sentences?: { trans?: string }[] };
      if (Array.isArray(d.sentences)) {
        const out = d.sentences.map((s) => s?.trans ?? "").join("");
        if (out) return out;
      }
    }
  } catch {
    /* sin fallback */
  }
  return null;
}

export async function POST(req: NextRequest) {
  const decision = await checkRateLimit(req, { name: "lyrics-translation", limit: 120, windowSeconds: 60 });
  if (!decision.allowed) {
    return rateLimitResponse(decision, { ok: false, error: "rate_limited" });
  }

  const body = (await req.json().catch(() => ({}))) as { lines?: unknown; to?: unknown };
  const to = typeof body.to === "string" ? body.to.slice(0, 8) : "es";
  const lines = (Array.isArray(body.lines) ? body.lines : [])
    .filter((l): l is string => typeof l === "string" && l.trim().length > 0)
    .slice(0, MAX_LINES)
    .map((l) => l.trim().slice(0, MAX_LINE_LEN));
  if (lines.length === 0) {
    return NextResponse.json({ ok: false, error: "empty" }, { status: 400 });
  }

  const deadline = Date.now() + BATCH_DEADLINE_MS;
  const texts: (string | null)[] = lines.map(() => null);
  let i = 0;
  let translated = 0;

  const worker = async () => {
    while (i < lines.length && Date.now() < deadline) {
      const idx = i++;
      const t = await translateLine(lines[idx], to);
      if (t) {
        texts[idx] = t;
        translated++;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, lines.length) }, worker));

  if (translated === 0) {
    console.warn(`[translate] 0/${lines.length} líneas traducidas (batch falló por completo)`);
    return NextResponse.json({ ok: false, error: "translate_failed" }, { status: 502 });
  }

  // Las líneas sin traducir devuelven el original (el cliente no se rompe).
  const finalTexts = texts.map((t, idx) => t ?? lines[idx]);
  return NextResponse.json({ ok: true, texts: finalTexts, translated });
}
