/**
 * Novedades de cada versión de la app Android.
 *
 * El CI publica como notas el mensaje del cambio: primera línea = resumen y
 * líneas «- …» = novedades (pueden continuar en la línea siguiente). Antes de
 * actualizar se guardan aquí; al abrir la versión nueva por primera vez se
 * muestran una sola vez en «Novedades de esta versión».
 */

export interface ReleaseNotes {
  title: string;
  items: string[];
}

export interface PendingReleaseNotes {
  versionCode: number;
  versionName: string;
  notes: string;
}

const PENDING_KEY = "onda.update.whatsNew.pending";
const SEEN_KEY = "onda.update.whatsNew.seen";

/** Convierte el texto de las notas en un título y una lista de novedades. */
export function parseReleaseNotes(raw: string): ReleaseNotes {
  const lines = raw
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => !/^co-authored-by:/i.test(line.trim()));
  let title = "";
  const items: string[] = [];
  let current: string | null = null;
  const flush = () => {
    if (current) items.push(current.replace(/\s+/g, " ").trim());
    current = null;
  };
  for (const line of lines) {
    const text = line.trim();
    if (!text) { flush(); continue; }
    const bullet = /^[-*•]\s+(.*)$/.exec(text);
    if (bullet) { flush(); current = bullet[1]; continue; }
    if (current !== null) { current += ` ${text}`; continue; }
    if (!title) { title = text.replace(/\s*\[apk\]/gi, "").trim(); continue; }
    items.push(text);
  }
  flush();
  return { title, items: items.filter(Boolean).slice(0, 12) };
}

/** Guarda las notas de la versión que se está por instalar. */
export function rememberPendingReleaseNotes(pending: PendingReleaseNotes): void {
  try {
    localStorage.setItem(PENDING_KEY, JSON.stringify(pending));
  } catch { /* sin almacenamiento: simplemente no se muestran */ }
}

/**
 * Notas a mostrar al abrir la versión `currentVersionCode`, una sola vez.
 * Devuelve null si no hay notas guardadas para esta versión o ya se vieron.
 */
export function takeReleaseNotesFor(currentVersionCode: number): PendingReleaseNotes | null {
  try {
    const raw = localStorage.getItem(PENDING_KEY);
    if (!raw) return null;
    const pending = JSON.parse(raw) as Partial<PendingReleaseNotes>;
    if (!Number.isSafeInteger(pending.versionCode) || typeof pending.notes !== "string" || typeof pending.versionName !== "string") {
      localStorage.removeItem(PENDING_KEY);
      return null;
    }
    // Aún no se instaló esa versión: se conserva para cuando se abra.
    if (pending.versionCode! > currentVersionCode) return null;
    localStorage.removeItem(PENDING_KEY);
    if (pending.versionCode !== currentVersionCode) return null;
    if (Number(localStorage.getItem(SEEN_KEY) || 0) >= currentVersionCode) return null;
    localStorage.setItem(SEEN_KEY, String(currentVersionCode));
    if (!pending.notes.trim()) return null;
    return pending as PendingReleaseNotes;
  } catch {
    return null;
  }
}
