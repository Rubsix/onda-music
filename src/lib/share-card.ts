"use client";

/**
 * Tarjetas para compartir (historias de Instagram, WhatsApp…), en formato vertical
 * 1080×1920. Canción: portada grande sobre su propia imagen difuminada. Letra: un
 * bloque del color de la portada con el fragmento elegido, como las tarjetas de letra
 * de las apps de música. Las portadas se piden a 640 px para que no se vean borrosas.
 */

import { coverUrl } from "@/lib/cover-url";
import { canvasToPng, sharePngImage, savePngImage, shareResultMessage } from "@/lib/share-image";
import { toast } from "@/lib/toast";
import { artistLine, type Track } from "@/lib/types";

export const CARD_W = 1080;
export const CARD_H = 1920;
export const MAX_LYRIC_LINES = 4;

/** Parte un texto en líneas que caben en `maxWidth` (medida inyectable para probarla). */
export function wrapText(text: string, maxWidth: number, measure: (s: string) => number, maxLines = 3): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (measure(next) <= maxWidth || !line) line = next;
    else { lines.push(line); line = word; }
    if (lines.length === maxLines) break;
  }
  if (lines.length < maxLines && line) lines.push(line);
  if (lines.length === maxLines && words.join(" ").length > lines.join(" ").length) {
    let last = lines[maxLines - 1];
    while (last.length > 1 && measure(`${last}…`) > maxWidth) last = last.slice(0, -1);
    lines[maxLines - 1] = `${last.trimEnd()}…`;
  }
  return lines;
}

/** Fragmento de letra para compartir: la línea activa y las siguientes, sin vacías ni repetidas seguidas. */
export function lyricExcerpt(lines: readonly { words: string }[], start: number, count = MAX_LYRIC_LINES): string[] {
  const out: string[] = [];
  for (let i = Math.max(0, start); i < lines.length && out.length < count; i++) {
    const words = lines[i].words.replace(/♪/g, "").trim();
    if (!words || out[out.length - 1] === words) continue;
    out.push(words);
  }
  return out;
}

/* ------------------------------ Color ------------------------------ */

export type Rgb = [number, number, number];

function rgbToHsl([r, g, b]: Rgb): [number, number, number] {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === rn ? (gn - bn) / d + (gn < bn ? 6 : 0) : max === gn ? (bn - rn) / d + 2 : (rn - gn) / d + 4;
  return [h / 6, s, l];
}

function hslToRgb(h: number, s: number, l: number): Rgb {
  if (s === 0) return [l * 255, l * 255, l * 255];
  const hue = (p: number, q: number, t: number) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [hue(p, q, h + 1 / 3) * 255, hue(p, q, h) * 255, hue(p, q, h - 1 / 3) * 255];
}

/**
 * Color protagonista de una portada (no el promedio, que suele quedar marrón): agrupa
 * los píxeles por tono y elige el grupo con más presencia y saturación. Luego lo deja
 * lo bastante oscuro para que el texto blanco se lea encima.
 */
export function vividColor(pixels: ArrayLike<number>): Rgb {
  const buckets = new Map<number, { weight: number; r: number; g: number; b: number }>();
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue;
    const rgb: Rgb = [pixels[i], pixels[i + 1], pixels[i + 2]];
    const [h, s, l] = rgbToHsl(rgb);
    if (l < 0.08 || l > 0.94) continue;
    const weight = 0.15 + s * s * (1 - Math.abs(l - 0.5));
    const key = s < 0.12 ? -1 : Math.floor(h * 12);
    const bucket = buckets.get(key) ?? { weight: 0, r: 0, g: 0, b: 0 };
    bucket.weight += weight;
    bucket.r += rgb[0] * weight;
    bucket.g += rgb[1] * weight;
    bucket.b += rgb[2] * weight;
    buckets.set(key, bucket);
  }
  let best: { weight: number; r: number; g: number; b: number } | null = null;
  for (const bucket of buckets.values()) if (!best || bucket.weight > best.weight) best = bucket;
  if (!best || best.weight === 0) return [52, 52, 64];
  const [h, s, l] = rgbToHsl([best.r / best.weight, best.g / best.weight, best.b / best.weight]);
  return hslToRgb(h, Math.min(0.85, s * 1.15), Math.max(0.2, Math.min(0.36, l)));
}

const css = ([r, g, b]: Rgb, alpha = 1) => `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${alpha})`;
const shade = ([r, g, b]: Rgb, k: number): Rgb => [r * k, g * k, b * k];

/* ------------------------------ Dibujo ------------------------------ */

/**
 * Carga la portada en alta resolución con CORS (Spotify, YouTube y Google lo permiten),
 * para poder exportar el canvas. Si la grande falla, prueba la original.
 */
export async function loadCover(src: string | null | undefined): Promise<HTMLImageElement | null> {
  const load = (url: string) => new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
  if (!src) return null;
  const big = coverUrl(src, 640);
  return (big && big !== src ? await load(big) : null) ?? load(src);
}

function samplePixels(img: HTMLImageElement): ArrayLike<number> | null {
  try {
    const c = document.createElement("canvas");
    c.width = 24; c.height = 24;
    const ctx = c.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, 24, 24);
    return ctx.getImageData(0, 0, 24, 24).data;
  } catch {
    return null;
  }
}

export function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/** Dibuja la imagen recortada al cuadro (como object-fit: cover). */
function drawCover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number) {
  const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const sw = w / scale, sh = h / scale;
  ctx.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, x, y, w, h);
}

/** Fuente de la interfaz (Inter), para que la imagen se parezca a la app. */
export async function cardFont(): Promise<string> {
  try { await document.fonts?.ready; } catch { /* sin API de fuentes */ }
  const family = typeof document !== "undefined" ? getComputedStyle(document.body).fontFamily : "";
  return family || "Inter, 'Segoe UI', system-ui, sans-serif";
}

/** Fondo: la portada ampliada y difuminada, teñida con su color y oscurecida hacia abajo. */
export function drawBackdrop(ctx: CanvasRenderingContext2D, cover: HTMLImageElement | null, color: Rgb, w = CARD_W, h = CARD_H) {
  ctx.fillStyle = css(shade(color, 0.55));
  ctx.fillRect(0, 0, w, h);
  if (cover) {
    ctx.save();
    ctx.filter = "blur(70px) saturate(1.3)";
    ctx.globalAlpha = 0.85;
    drawCover(ctx, cover, -200, -200, w + 400, h + 400);
    ctx.restore();
    ctx.filter = "none";
  }
  const veil = ctx.createLinearGradient(0, 0, 0, h);
  veil.addColorStop(0, css(shade(color, 0.6), 0.35));
  veil.addColorStop(0.5, css(shade(color, 0.35), 0.6));
  veil.addColorStop(1, "rgba(8, 8, 10, 0.92)");
  ctx.fillStyle = veil;
  ctx.fillRect(0, 0, w, h);
}

/** Marca de ONDA: tres barras de onda y el nombre. */
export function drawBrand(ctx: CanvasRenderingContext2D, font: string, x: number, y: number, align: "left" | "center" = "left", scale = 1) {
  const bars = [0.45, 1, 0.7];
  const barW = 9 * scale, gap = 7 * scale, barH = 40 * scale;
  ctx.font = `900 ${Math.round(40 * scale)}px ${font}`;
  const textW = ctx.measureText("ONDA").width;
  const total = bars.length * barW + (bars.length - 1) * gap + 16 * scale + textW;
  let cursor = align === "center" ? x - total / 2 : x;
  ctx.fillStyle = "#1ed760";
  for (const k of bars) {
    roundedRect(ctx, cursor, y - barH / 2 - (barH * k) / 2 + barH / 2, barW, barH * k, barW / 2);
    ctx.fill();
    cursor += barW + gap;
  }
  ctx.fillStyle = "#ffffff";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText("ONDA", cursor - gap + 16 * scale, y + 2 * scale);
  ctx.textBaseline = "alphabetic";
}

function drawShadowedCover(ctx: CanvasRenderingContext2D, cover: HTMLImageElement | null, color: Rgb, x: number, y: number, size: number, radius: number) {
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.55)";
  ctx.shadowBlur = 80;
  ctx.shadowOffsetY = 30;
  roundedRect(ctx, x, y, size, size, radius);
  ctx.fillStyle = css(shade(color, 0.5));
  ctx.fill();
  ctx.restore();
  if (!cover) return;
  ctx.save();
  roundedRect(ctx, x, y, size, size, radius);
  ctx.clip();
  drawCover(ctx, cover, x, y, size, size);
  ctx.restore();
}

export interface ShareCardOptions {
  /** Frase opcional que acompaña la canción. */
  phrase?: string;
}

export async function renderShareCard(track: Track, lyrics: string[] = [], options: ShareCardOptions = {}): Promise<HTMLCanvasElement> {
  const canvas = document.createElement("canvas");
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Este dispositivo no pudo crear la imagen.");
  const [cover, font] = await Promise.all([loadCover(track.image), cardFont()]);
  const pixels = cover ? samplePixels(cover) : null;
  const color = pixels ? vividColor(pixels) : ([52, 52, 64] as Rgb);
  const measure = (s: string) => ctx.measureText(s).width;
  const artists = artistLine(track);

  drawBackdrop(ctx, cover, color);

  if (lyrics.length > 0) {
    // Tarjeta de letra: bloque del color de la portada, centrado en la historia.
    const cardX = 80, cardW = CARD_W - 160, pad = 72;
    ctx.font = `800 70px ${font}`;
    // Cada verso en su bloque; entre versos queda más aire que entre líneas del mismo.
    const verses = lyrics.slice(0, MAX_LYRIC_LINES).map((line) => wrapText(line, cardW - pad * 2, measure, 3));
    const lineH = 86, verseGap = 30;
    const textH = verses.reduce((sum, verse) => sum + verse.length * lineH, 0) + Math.max(0, verses.length - 1) * verseGap;
    const headerH = 150;
    const cardH = pad + headerH + 56 + textH + 40 + 80;
    const cardY = Math.max(150, (CARD_H - cardH) / 2 - 30);

    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.45)";
    ctx.shadowBlur = 90;
    ctx.shadowOffsetY = 34;
    roundedRect(ctx, cardX, cardY, cardW, cardH, 48);
    const fill = ctx.createLinearGradient(0, cardY, 0, cardY + cardH);
    fill.addColorStop(0, css(color));
    fill.addColorStop(1, css(shade(color, 0.78)));
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.restore();

    const headY = cardY + pad;
    drawShadowedCover(ctx, cover, color, cardX + pad, headY, 120, 16);
    ctx.textAlign = "left";
    ctx.fillStyle = "#ffffff";
    ctx.font = `800 42px ${font}`;
    ctx.fillText(wrapText(track.title, cardW - pad * 2 - 150, measure, 1)[0] ?? track.title, cardX + pad + 150, headY + 52);
    ctx.font = `500 34px ${font}`;
    ctx.fillStyle = "rgba(255,255,255,0.72)";
    ctx.fillText(wrapText(artists, cardW - pad * 2 - 150, measure, 1)[0] ?? artists, cardX + pad + 150, headY + 102);

    let cursor = headY + headerH + 56 + 62;
    ctx.fillStyle = "#ffffff";
    ctx.font = `800 70px ${font}`;
    for (const verse of verses) {
      for (const line of verse) {
        ctx.fillText(line, cardX + pad, cursor);
        cursor += lineH;
      }
      cursor += verseGap;
    }
    drawBrand(ctx, font, cardX + pad, cardY + cardH - pad + 8, "left", 0.8);
  } else {
    // Tarjeta de canción: portada grande, título y artista, y la frase si la hay.
    const size = 860;
    const x = (CARD_W - size) / 2;
    const y = 250;
    drawShadowedCover(ctx, cover, color, x, y, size, 36);

    let cursor = y + size + 130;
    ctx.textAlign = "left";
    ctx.fillStyle = "#ffffff";
    ctx.font = `900 80px ${font}`;
    for (const part of wrapText(track.title, size, measure, 2)) {
      ctx.fillText(part, x, cursor);
      cursor += 94;
    }
    ctx.font = `500 46px ${font}`;
    ctx.fillStyle = "rgba(255,255,255,0.75)";
    ctx.fillText(wrapText(artists, size, measure, 1)[0] ?? artists, x, cursor - 14);
    cursor += 60;

    // Barra de reproducción decorativa, como en un reproductor.
    ctx.fillStyle = "rgba(255,255,255,0.22)";
    roundedRect(ctx, x, cursor, size, 10, 5); ctx.fill();
    ctx.fillStyle = "#ffffff";
    roundedRect(ctx, x, cursor, size * 0.38, 10, 5); ctx.fill();
    ctx.beginPath(); ctx.arc(x + size * 0.38, cursor + 5, 15, 0, Math.PI * 2); ctx.fill();
    cursor += 90;

    const phrase = options.phrase?.trim();
    if (phrase) {
      ctx.font = `italic 600 44px ${font}`;
      ctx.fillStyle = "rgba(255,255,255,0.92)";
      for (const part of wrapText(`“${phrase}”`, size, measure, 2)) {
        ctx.fillText(part, x, cursor);
        cursor += 58;
      }
    }
  }

  if (lyrics.length === 0) drawBrand(ctx, font, CARD_W / 2, CARD_H - 120, "center");
  ctx.textAlign = "center";
  ctx.font = `600 30px ${font}`;
  ctx.fillStyle = "rgba(255,255,255,0.6)";
  ctx.fillText(lyrics.length > 0 ? "Letra compartida desde ONDA" : "Escúchala en ONDA", CARD_W / 2, CARD_H - 60);
  return canvas;
}

export function cardFileName(track: Track, lyrics = false): string {
  const slug = track.title.toLocaleLowerCase("es-CO").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
  return `onda-${lyrics ? "letra" : "cancion"}-${slug || "cancion"}.png`;
}

function shareText(track: Track): string {
  return `${track.title} — ${artistLine(track)}${track.spotifyId ? `\nhttps://open.spotify.com/track/${track.spotifyId}` : ""}`;
}

/** Genera la tarjeta y abre el menú de compartir (o la descarga en navegadores sin él). */
export async function shareTrackCard(track: Track, lyrics: string[] = [], options: ShareCardOptions = {}): Promise<void> {
  try {
    const blob = await canvasToPng(await renderShareCard(track, lyrics, options));
    const result = await sharePngImage(blob, { fileName: cardFileName(track, lyrics.length > 0), title: track.title, text: shareText(track) });
    const message = shareResultMessage(result, "La tarjeta");
    if (message) toast(message);
  } catch (error) {
    toast(error instanceof Error && error.name !== "SecurityError" && error.message ? error.message : "No se pudo crear la tarjeta de esta canción.");
  }
}

/** Genera la tarjeta y la guarda en la galería (o la descarga en la web). */
export async function saveTrackCard(track: Track, lyrics: string[] = [], options: ShareCardOptions = {}): Promise<void> {
  try {
    const blob = await canvasToPng(await renderShareCard(track, lyrics, options));
    const result = await savePngImage(blob, { fileName: cardFileName(track, lyrics.length > 0), title: track.title, text: shareText(track) });
    const message = shareResultMessage(result, "La tarjeta");
    if (message) toast(message);
  } catch (error) {
    toast(error instanceof Error && error.name !== "SecurityError" && error.message ? error.message : "No se pudo guardar la tarjeta.");
  }
}

/** Guarda la portada de la canción en la mayor resolución disponible (640 px en Spotify). */
export async function saveCoverImage(track: Track): Promise<void> {
  try {
    const cover = await loadCover(track.image);
    if (!cover) throw new Error("Esta canción no tiene portada disponible.");
    const canvas = document.createElement("canvas");
    canvas.width = cover.naturalWidth;
    canvas.height = cover.naturalHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Este dispositivo no pudo procesar la portada.");
    ctx.drawImage(cover, 0, 0);
    const blob = await canvasToPng(canvas);
    const result = await savePngImage(blob, { fileName: cardFileName(track).replace("onda-cancion-", "onda-portada-"), title: `Portada · ${track.title}` });
    const message = shareResultMessage(result, "La portada");
    if (message) toast(message);
  } catch (error) {
    toast(error instanceof Error && error.name !== "SecurityError" && error.message ? error.message : "No se pudo guardar la portada.");
  }
}
