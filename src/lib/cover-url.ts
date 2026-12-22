/**
 * Portadas en la resolución que hace falta. Spotify, sus mosaicos y Google/YouTube Music
 * publican la misma imagen en varios tamaños con solo cambiar una parte de la URL:
 * las listas suelen traer la de 60-64 px y las canciones la de 300 px, que en pantallas
 * de móvil (2,5-3 píxeles por punto) se ven borrosas a partir de ~120 puntos.
 */

export type CoverSize = 300 | 640;

/** Códigos de tamaño de i.scdn.co: álbumes (ab67616d) y artistas (ab676161). */
const SPOTIFY_SIZES: Record<string, Record<string, number>> = {
  ab67616d: { "00004851": 64, "00001e02": 300, "0000b273": 640 },
  ab676161: { "0000f178": 160, "00005174": 320, "0000e5eb": 640 },
};
const SPOTIFY_TARGET: Record<string, Record<CoverSize, string>> = {
  ab67616d: { 300: "00001e02", 640: "0000b273" },
  ab676161: { 300: "00005174", 640: "0000e5eb" },
};

/** La misma portada en `size` px (o más). Una URL que no se reconoce queda igual. */
export function coverUrl(url: string | null | undefined, size: CoverSize = 300): string | null {
  if (!url) return null;
  let parsed: URL;
  try { parsed = new URL(url); } catch { return url; }
  const host = parsed.hostname;

  if (host === "i.scdn.co") {
    const match = /^\/image\/(ab6761(?:6d|61))([0-9a-f]{8})([0-9a-f]+)$/.exec(parsed.pathname);
    if (!match) return url;
    const [, kind, code, rest] = match;
    const current = SPOTIFY_SIZES[kind]?.[code];
    if (!current || current >= size) return url;
    return `https://i.scdn.co/image/${kind}${SPOTIFY_TARGET[kind][size]}${rest}`;
  }

  if (host === "mosaic.scdn.co") {
    const match = /^\/(\d+)\/(.+)$/.exec(parsed.pathname);
    if (!match || Number(match[1]) >= size) return url;
    return `https://mosaic.scdn.co/${size}/${match[2]}`;
  }

  if (/(^|\.)googleusercontent\.com$/.test(host) || host === "yt3.ggpht.com") {
    // …=w120-h120-l90-rj → …=w640-h640-l90-rj (solo si la pedida es más pequeña).
    return url.replace(/=w(\d+)-h(\d+)/, (all, w: string, h: string) =>
      Math.max(Number(w), Number(h)) >= size ? all : `=w${size}-h${size}`,
    ).replace(/=s(\d+)(?=-|$)/, (all, s: string) => (Number(s) >= size ? all : `=s${size}`));
  }

  if (host === "i.ytimg.com" || host === "img.youtube.com") {
    // default (120 px) y mqdefault (320 px) → hqdefault (480 px), que siempre existe.
    return url.replace(/\/(default|mqdefault)(\.jpg|\.webp)/, "/hqdefault$2");
  }
  return url;
}
