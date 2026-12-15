import type { ListeningEntry } from "@/lib/listening-history";

/**
 * Artista gemelo: compara tu gusto con el de un amigo sin servidor. Tu perfil
 * (tus 15 artistas con su peso) viaja dentro del enlace que tú decides compartir.
 */
export interface TasteProfile { name: string; artists: { name: string; weight: number }[] }
export interface TasteMatch {
  percent: number;
  label: string;
  shared: string[];
  twinArtist: string | null;
}

const MAX_ARTISTS = 15;
const normalize = (name: string) => name.trim().toLocaleLowerCase("es").normalize("NFD").replace(/[̀-ͯ]/g, "");

export function tasteProfile(entries: readonly ListeningEntry[], name: string, since = Date.now() - 180 * 86_400_000): TasteProfile {
  const counts = new Map<string, { name: string; plays: number }>();
  for (const entry of entries) {
    if (entry.playedAt < since) continue;
    for (const artist of entry.track.artists.slice(0, 2)) {
      const key = normalize(artist.name);
      if (!key) continue;
      const current = counts.get(key);
      counts.set(key, { name: current?.name ?? artist.name, plays: (current?.plays ?? 0) + 1 });
    }
  }
  const top = [...counts.values()].sort((a, b) => b.plays - a.plays).slice(0, MAX_ARTISTS);
  const max = top[0]?.plays ?? 1;
  return { name: name.trim().slice(0, 30) || "Tu amigo", artists: top.map((item) => ({ name: item.name.slice(0, 60), weight: Math.max(1, Math.round((item.plays / max) * 100)) })) };
}

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function fromBase64Url(code: string): string {
  const padded = code.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((code.length + 3) % 4);
  const binary = atob(padded);
  return new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
}

export function encodeTaste(profile: TasteProfile): string {
  return toBase64Url(JSON.stringify({ v: 1, n: profile.name, a: profile.artists.map((artist) => [artist.name, artist.weight]) }));
}

export function decodeTaste(code: string): TasteProfile | null {
  try {
    if (!/^[A-Za-z0-9_-]{8,4000}$/.test(code)) return null;
    const raw = JSON.parse(fromBase64Url(code)) as { v?: number; n?: unknown; a?: unknown };
    if (raw.v !== 1 || !Array.isArray(raw.a)) return null;
    const artists = raw.a.slice(0, MAX_ARTISTS).flatMap((item) => Array.isArray(item) && typeof item[0] === "string" && typeof item[1] === "number"
      ? [{ name: item[0].slice(0, 60), weight: Math.max(1, Math.min(100, Math.round(item[1]))) }] : []);
    if (artists.length === 0) return null;
    return { name: typeof raw.n === "string" && raw.n.trim() ? raw.n.trim().slice(0, 30) : "Tu amigo", artists };
  } catch {
    return null;
  }
}

/** Lee el código desde un enlace completo (…?gemelo=CODIGO) o el código suelto. */
export function tasteCodeFromInput(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    return url.searchParams.get("gemelo");
  } catch {
    return /^[A-Za-z0-9_-]+$/.test(trimmed) ? trimmed : null;
  }
}

export function tasteMatch(mine: TasteProfile, theirs: TasteProfile): TasteMatch {
  const a = new Map(mine.artists.map((artist) => [normalize(artist.name), artist]));
  const b = new Map(theirs.artists.map((artist) => [normalize(artist.name), artist]));
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const artist of a.values()) normA += artist.weight ** 2;
  for (const artist of b.values()) normB += artist.weight ** 2;
  const shared: { name: string; score: number }[] = [];
  for (const [key, artist] of a) {
    const other = b.get(key);
    if (!other) continue;
    dot += artist.weight * other.weight;
    shared.push({ name: artist.name, score: artist.weight * other.weight });
  }
  const cosine = normA && normB ? dot / Math.sqrt(normA * normB) : 0;
  // Coincidir en pocos artistas ya dice mucho: se suaviza la curva para que sea legible.
  const percent = Math.round(Math.min(1, Math.sqrt(cosine) * 1.05 + Math.min(shared.length, 5) * 0.01) * 100);
  shared.sort((x, y) => y.score - x.score);
  const label = percent >= 85 ? "Gemelos musicales" : percent >= 65 ? "Almas sintonizadas" : percent >= 40 ? "Buena química" : percent >= 15 ? "Mundos que se cruzan" : "Polos opuestos";
  return { percent, label, shared: shared.slice(0, 6).map((item) => item.name), twinArtist: shared[0]?.name ?? null };
}
