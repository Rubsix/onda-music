"use client";

/**
 * Origen web público de ONDA: el dominio principal de Vercel, que recibe cada
 * despliegue. (Antes era el alias de una rama que dejó de actualizarse, por eso
 * las dedicatorias abrían una versión vieja.)
 *
 * Dentro del shell Android el origen visible es `https://onda.local` (el
 * bundle local): cualquier enlace construido con `window.location.origin`
 * sería inservible para quien lo recibe. Los enlaces compartidos hacia fuera
 * (regalos del Buzón, invitaciones) deben usar SIEMPRE este dominio, que es
 * además el que publica `/.well-known/assetlinks.json` con la huella del APK.
 */
export const PUBLIC_WEB_ORIGIN = "https://spotv3.vercel.app";

export function publicWebUrl(path: `/${string}`): string {
  return `${PUBLIC_WEB_ORIGIN}${path}`;
}

/** Enlace público para abrir una dedicatoria (experiencia del receptor, en la web). */
export function giftLink(code: string): string {
  return publicWebUrl(`/buzon/${encodeURIComponent(code)}`);
}

export interface SharedTrackLink {
  spotifyId: string | null;
  videoId: string | null;
  title: string;
  artist: string;
}

/** Crea un App Link verificado que abre ONDA y conserva una pista concreta. */
export function trackShareLink(track: {
  spotifyId: string | null;
  videoId?: string;
  title: string;
  artists: { name: string }[];
}): string {
  const spotifyId = track.spotifyId?.trim() ?? "";
  const videoId = track.videoId?.trim() ?? "";
  const validSpotifyId = /^[A-Za-z0-9]{22}$/.test(spotifyId);
  const validVideoId = /^[A-Za-z0-9_-]{11}$/.test(videoId);
  if (!validSpotifyId && !validVideoId) return "";

  const url = new URL("/", PUBLIC_WEB_ORIGIN);
  if (validSpotifyId) url.searchParams.set("track", spotifyId);
  else url.searchParams.set("yt", videoId);
  const title = track.title.trim().slice(0, 160);
  const artist = track.artists.map((entry) => entry.name.trim()).filter(Boolean).join(", ").slice(0, 160);
  if (title) url.searchParams.set("title", title);
  if (artist) url.searchParams.set("artist", artist);
  return url.toString();
}

/** Valida un enlace compartido propio antes de entregarlo al reproductor. */
export function sharedTrackFromUrl(raw: string): SharedTrackLink | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.pathname !== "/") return null;
    const previewHost = new URL(PUBLIC_WEB_ORIGIN).hostname;
    if (url.hostname !== previewHost && url.hostname !== LEGACY_GIFT_HOST) return null;
    const spotifyId = url.searchParams.get("track") ?? "";
    const videoId = url.searchParams.get("yt") ?? "";
    if (Boolean(spotifyId) === Boolean(videoId)) return null;
    if (spotifyId && !/^[A-Za-z0-9]{22}$/.test(spotifyId)) return null;
    if (videoId && !/^[A-Za-z0-9_-]{11}$/.test(videoId)) return null;
    return {
      spotifyId: spotifyId || null,
      videoId: videoId || null,
      title: (url.searchParams.get("title") ?? "").trim().slice(0, 160),
      artist: (url.searchParams.get("artist") ?? "").trim().slice(0, 160),
    };
  } catch {
    return null;
  }
}

/** Dominio raíz histórico (web de master): también se acepta al abrir regalos viejos. */
const LEGACY_GIFT_HOST = "spotv3.vercel.app";

/**
 * Código de una Wrapped Party entrante: `https://HOST/party/CODIGO` (App Link) u
 * `onda://party?code=CODIGO` (salto desde el navegador). "" si no es una fiesta nuestra.
 */
export function partyCodeFromAndroidUrl(raw: string): string {
  try {
    const url = new URL(raw);
    let code = "";
    if (url.protocol === "onda:" && url.hostname === "party") code = url.searchParams.get("code") ?? "";
    else if (url.protocol === "https:") {
      const previewHost = new URL(PUBLIC_WEB_ORIGIN).hostname;
      if (url.hostname !== previewHost && url.hostname !== LEGACY_GIFT_HOST) return "";
      code = url.pathname.match(/^\/party\/([A-Za-z0-9]{6})\/?$/)?.[1] ?? "";
    }
    code = code.toUpperCase();
    return /^[A-Z0-9]{6}$/.test(code) ? code : "";
  } catch {
    return "";
  }
}

/**
 * Extrae el código de un enlace de regalo entrante (`https://HOST/buzon/CODIGO`)
 * recibido por Android App Link. Devuelve "" si no es un regalo nuestro.
 */
export function giftCodeFromAndroidUrl(raw: string): string {
  try {
    const url = new URL(raw);
    if (url.protocol === "onda:" && url.hostname === "gift") {
      return url.searchParams.get("code") ?? "";
    }
    if (url.protocol !== "https:") return "";
    const previewHost = new URL(PUBLIC_WEB_ORIGIN).hostname;
    if (url.hostname !== previewHost && url.hostname !== LEGACY_GIFT_HOST) return "";
    const match = url.pathname.match(/^\/buzon\/([A-Za-z0-9_-]{3,64})\/?$/);
    return match?.[1] ?? "";
  } catch {
    return "";
  }
}
