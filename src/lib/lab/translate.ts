/**
 * Letras traducidas (Laboratorio). El servidor traduce todas las líneas de una vez con el
 * traductor público de Google (sin clave) y la app guarda el resultado por canción.
 */

export const TRANSLATE_MAX_LINES = 150;
export const TRANSLATE_MAX_CHARS = 4_500;

/** Limpia lo que manda la app: solo texto, sin saltos dentro de una línea, con topes. */
export function cleanLinesForTranslation(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > TRANSLATE_MAX_LINES) return null;
  const lines = raw.map((line) => (typeof line === "string" ? line.replace(/[\r\n\t]+/g, " ").trim().slice(0, 300) : ""));
  if (lines.join("\n").length > TRANSLATE_MAX_CHARS) return null;
  return lines;
}

/**
 * Respuesta de translate_a/single?dt=t: [[["traducción","original",…],…], …, "idioma"].
 * Cada segmento va a la línea donde empieza su original y se avanza una línea por cada salto
 * del original: aunque el traductor junte dos líneas en una frase, el resto no se descuadra.
 */
export function parseGoogleTranslation(data: unknown, expected: number): { lines: string[]; source: string } | null {
  if (!Array.isArray(data) || !Array.isArray(data[0]) || expected < 1) return null;
  const lines = Array.from({ length: expected }, () => "");
  let line = 0;
  let any = false;
  for (const segment of data[0] as unknown[]) {
    if (!Array.isArray(segment) || typeof segment[0] !== "string") continue;
    const translated = segment[0].replace(/\n/g, " ").trim();
    const original = typeof segment[1] === "string" ? segment[1] : "";
    if (line < expected && translated) {
      lines[line] = lines[line] ? `${lines[line]} ${translated}` : translated;
      any = true;
    }
    line += (original.match(/\n/g) ?? []).length;
  }
  if (!any) return null;
  return { lines, source: typeof data[2] === "string" ? data[2] : "" };
}

/** Línea que suena ahora (la última que ya empezó), o -1. */
export function activeLyricLine(lines: readonly { startMs: number }[], positionMs: number): number {
  let active = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startMs <= positionMs) active = i;
    else break;
  }
  return active;
}

const CACHE_KEY = "onda.lab.translations.v1";

type Cached = Record<string, { lines: string[]; source: string }>;
function readCache(): Cached {
  try { return JSON.parse(localStorage.getItem(CACHE_KEY) || "{}") as Cached; } catch { return {}; }
}

/**
 * Traduce las líneas al español. En Android lo pide el teléfono (el traductor rechaza las IP de
 * servidores); en el navegador, la ruta /api/lab/translate. Guarda las últimas 60 canciones.
 */
export async function translateLyricLines(
  key: string,
  lines: readonly string[],
  deps: {
    android: boolean;
    native: (lines: string[]) => Promise<{ lines: string[]; source: string }>;
    server: (lines: readonly string[]) => Promise<{ lines: string[]; source: string } | null>;
  },
): Promise<{ lines: string[]; source: string } | null> {
  const cached = readCache()[key];
  if (cached && cached.lines.length === lines.length) return cached;
  let result: { lines: string[]; source: string } | null = null;
  if (deps.android) {
    // El teléfono parte la letra y traduce línea a línea: sin tope de largo. Sus errores
    // (red bloqueada, sin conexión) llegan tal cual a la pantalla.
    const native = await deps.native([...lines]);
    if (Array.isArray(native?.lines) && native.lines.length === lines.length) result = { lines: native.lines, source: native.source ?? "" };
  } else {
    const clean = cleanLinesForTranslation([...lines]);
    if (!clean) throw new Error("Esta letra es demasiado larga para traducirla aquí.");
    result = await deps.server(clean).catch(() => null);
  }
  if (!result) return null;
  try {
    const entries = Object.entries(readCache()).filter(([k]) => k !== key).slice(-59);
    localStorage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries([...entries, [key, result]])));
  } catch { /* sin almacenamiento */ }
  return result;
}
