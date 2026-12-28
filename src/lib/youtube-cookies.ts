import { createHash } from "node:crypto";

/**
 * Sesión de YouTube del servidor (solo servidor). La IP de Vercel está marcada: sin sesión, YouTube
 * responde «confirma que no eres un bot» a casi todo. La sesión llega en la variable de entorno
 * YOUTUBE_COOKIES, como cookies.txt (formato Netscape), como JSON de una extensión o como
 * cabecera «a=b; c=d».
 *
 * Equivale a una contraseña: nunca se registra, ni va en errores, diagnósticos o respuestas.
 */

export interface YoutubeAuth {
  cookie: string;
  sapisid: string | null;
  firstParty: string | null;
  thirdParty: string | null;
}

const YOUTUBE_DOMAIN = /(^|\.)youtube\.com$/i;

/** Cookies de youtube.com a partir de cookies.txt o de una cabecera Cookie. Ignora las caducadas. */
export function parseYoutubeCookies(raw: string | undefined | null, nowSeconds = Math.floor(Date.now() / 1000)): Map<string, string> {
  const cookies = new Map<string, string>();
  const text = (raw ?? "").replace(/\\n/g, "\n").trim();
  if (!text) return cookies;
  // JSON de extensiones como Cookie-Editor: [{ domain, name, value, expirationDate }, …].
  if (text.startsWith("[") || text.startsWith("{")) {
    try {
      const parsed = JSON.parse(text) as unknown;
      const list = Array.isArray(parsed) ? parsed : (parsed as { cookies?: unknown }).cookies;
      if (Array.isArray(list)) {
        for (const item of list as Array<Record<string, unknown>>) {
          const domain = typeof item.domain === "string" ? item.domain.replace(/^\./, "") : "";
          const name = typeof item.name === "string" ? item.name.trim() : "";
          if (!name || !YOUTUBE_DOMAIN.test(domain) || typeof item.value !== "string") continue;
          const expiry = Number(item.expirationDate ?? item.expires ?? 0);
          if (expiry > 0 && expiry < nowSeconds) continue;
          cookies.set(name, item.value.trim());
        }
      }
    } catch { /* no es JSON válido: no hay sesión */ }
    return cookies;
  }
  const lines = text.split(/\r?\n/);
  const netscape = lines.some((line) => line.split("\t").length >= 7);
  if (netscape) {
    for (const line of lines) {
      // «#HttpOnly_» marca cookies HttpOnly; el resto de líneas con # son comentarios.
      const clean = line.startsWith("#HttpOnly_") ? line.slice("#HttpOnly_".length) : line;
      if (!clean || clean.startsWith("#")) continue;
      const parts = clean.split("\t");
      if (parts.length < 7) continue;
      const [domain, , , , expires, name, ...value] = parts;
      if (!YOUTUBE_DOMAIN.test(domain.replace(/^\./, ""))) continue;
      const expiry = Number(expires);
      if (expiry > 0 && expiry < nowSeconds) continue;
      if (name) cookies.set(name.trim(), value.join("\t").trim());
    }
    return cookies;
  }
  for (const pair of text.replace(/^cookie:\s*/i, "").split(";")) {
    const at = pair.indexOf("=");
    if (at <= 0) continue;
    cookies.set(pair.slice(0, at).trim(), pair.slice(at + 1).trim());
  }
  return cookies;
}

export function youtubeAuthFrom(raw: string | undefined | null, nowSeconds?: number): YoutubeAuth | null {
  const cookies = parseYoutubeCookies(raw, nowSeconds);
  if (!cookies.size) return null;
  const sapisid = cookies.get("SAPISID") ?? cookies.get("__Secure-3PAPISID") ?? null;
  // Sin SAPISID no hay forma de firmar: la sesión no sirve para las peticiones al player.
  if (!sapisid) return null;
  return {
    cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join("; "),
    sapisid,
    firstParty: cookies.get("__Secure-1PAPISID") ?? null,
    thirdParty: cookies.get("__Secure-3PAPISID") ?? null,
  };
}

function hashFor(kind: string, secret: string, origin: string, nowSeconds: number): string {
  const digest = createHash("sha1").update(`${nowSeconds} ${secret} ${origin}`).digest("hex");
  return `${kind} ${nowSeconds}_${digest}`;
}

/** Cabeceras de una petición con sesión, como las que envía youtube.com. */
export function youtubeAuthHeaders(auth: YoutubeAuth, origin: string, nowSeconds = Math.floor(Date.now() / 1000)): Record<string, string> {
  const parts = [hashFor("SAPISIDHASH", auth.sapisid!, origin, nowSeconds)];
  if (auth.firstParty) parts.push(hashFor("SAPISID1PHASH", auth.firstParty, origin, nowSeconds));
  if (auth.thirdParty) parts.push(hashFor("SAPISID3PHASH", auth.thirdParty, origin, nowSeconds));
  return {
    Cookie: auth.cookie,
    Authorization: parts.join(" "),
    "X-Goog-AuthUser": "0",
    "X-Origin": origin,
    Origin: origin,
  };
}

let cached: { raw: string; auth: YoutubeAuth | null } | null = null;

/** La sesión configurada en el servidor, o null si no hay (o no sirve). */
export function serverYoutubeAuth(): YoutubeAuth | null {
  const raw = process.env.YOUTUBE_COOKIES ?? "";
  if (cached?.raw !== raw) cached = { raw, auth: youtubeAuthFrom(raw) };
  return cached.auth;
}

/** Por qué no hay sesión, sin mostrar ningún valor: solo cuenta lo que se leyó. */
export function serverYoutubeAuthStatus(): string {
  const raw = process.env.YOUTUBE_COOKIES ?? "";
  if (!raw.trim()) return "sin YOUTUBE_COOKIES";
  if (serverYoutubeAuth()) return "configurada";
  const read = parseYoutubeCookies(raw).size;
  return read ? `YOUTUBE_COOKIES sin SAPISID (${read} cookies de youtube.com leídas)` : `YOUTUBE_COOKIES ilegible (${raw.length} caracteres, ninguna cookie de youtube.com)`;
}
