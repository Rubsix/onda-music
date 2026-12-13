"use client";

/**
 * Tarjetas para compartir (historias de Instagram, WhatsApp…): portada grande,
 * título y artista sobre el color de la portada, o un fragmento de la letra.
 * Formato vertical 1080×1920 (historias).
 */

import { isAndroid, Onda } from "@/lib/native";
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

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    // Las portadas de Spotify/YouTube permiten CORS: así el canvas se puede exportar.
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function averageColor(img: HTMLImageElement): [number, number, number] {
  try {
    const c = document.createElement("canvas");
    c.width = 16; c.height = 16;
    const ctx = c.getContext("2d")!;
    ctx.drawImage(img, 0, 0, 16, 16);
    const data = ctx.getImageData(0, 0, 16, 16).data;
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < data.length; i += 4) { r += data[i]; g += data[i + 1]; b += data[i + 2]; }
    const n = data.length / 4;
    return [r / n, g / n, b / n];
  } catch {
    return [40, 40, 48];
  }
}

function roundedClip(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export async function renderShareCard(track: Track, lyrics: string[] = []): Promise<HTMLCanvasElement> {
  const canvas = document.createElement("canvas");
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Este dispositivo no pudo crear la imagen.");
  const cover = track.image ? await loadImage(track.image) : null;
  const [r, g, b] = cover ? averageColor(cover) : [40, 40, 48];
  const dark = (k: number) => `rgb(${Math.round(r * k)}, ${Math.round(g * k)}, ${Math.round(b * k)})`;

  const bg = ctx.createLinearGradient(0, 0, 0, CARD_H);
  bg.addColorStop(0, dark(1));
  bg.addColorStop(0.55, dark(0.55));
  bg.addColorStop(1, dark(0.18));
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, CARD_W, CARD_H);

  const font = "'Circular', 'Inter', 'Segoe UI', system-ui, sans-serif";
  const lyricMode = lyrics.length > 0;
  const size = lyricMode ? 300 : 760;
  const x = (CARD_W - size) / 2;
  const y = lyricMode ? 260 : 330;

  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.5)";
  ctx.shadowBlur = 60;
  ctx.shadowOffsetY = 24;
  roundedClip(ctx, x, y, size, size, lyricMode ? 18 : 28);
  ctx.fillStyle = dark(0.4);
  ctx.fill();
  ctx.restore();
  if (cover) {
    ctx.save();
    roundedClip(ctx, x, y, size, size, lyricMode ? 18 : 28);
    ctx.clip();
    ctx.drawImage(cover, x, y, size, size);
    ctx.restore();
  }

  ctx.fillStyle = "#ffffff";
  ctx.textAlign = "center";
  const measure = (s: string) => ctx.measureText(s).width;
  let cursor = y + size + (lyricMode ? 90 : 120);

  if (lyricMode) {
    ctx.font = `800 38px ${font}`;
    ctx.fillText(track.title, CARD_W / 2, cursor, 900);
    cursor += 54;
    ctx.font = `500 32px ${font}`;
    ctx.fillStyle = "rgba(255,255,255,0.75)";
    ctx.fillText(artistLine(track), CARD_W / 2, cursor, 900);
    cursor += 130;
    ctx.fillStyle = "#ffffff";
    ctx.font = `800 64px ${font}`;
    ctx.textAlign = "left";
    for (const line of lyrics.slice(0, MAX_LYRIC_LINES)) {
      for (const part of wrapText(line, 900, measure, 2)) {
        ctx.fillText(part, 90, cursor);
        cursor += 84;
      }
      cursor += 18;
    }
  } else {
    ctx.font = `800 72px ${font}`;
    for (const part of wrapText(track.title, 920, measure, 2)) {
      ctx.fillText(part, CARD_W / 2, cursor);
      cursor += 88;
    }
    ctx.font = `500 44px ${font}`;
    ctx.fillStyle = "rgba(255,255,255,0.78)";
    ctx.fillText(artistLine(track), CARD_W / 2, cursor + 6, 920);
  }

  ctx.textAlign = "center";
  ctx.fillStyle = "rgba(255,255,255,0.9)";
  ctx.font = `900 44px ${font}`;
  ctx.fillText("ONDA", CARD_W / 2, CARD_H - 120);
  return canvas;
}

/** Genera la tarjeta y abre el menú de compartir (o la descarga en navegadores sin él). */
export async function shareTrackCard(track: Track, lyrics: string[] = []): Promise<void> {
  try {
    const canvas = await renderShareCard(track, lyrics);
    const text = `${track.title} — ${artistLine(track)}${track.spotifyId ? `\nhttps://open.spotify.com/track/${track.spotifyId}` : ""}`;
    if (isAndroid()) {
      const base64 = canvas.toDataURL("image/png").split(",")[1] ?? "";
      await Onda.shareImage({ base64, text, title: track.title });
      return;
    }
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("No se pudo crear la imagen.");
    const file = new File([blob], `onda-${track.title.replace(/[^\w-]+/g, "_").slice(0, 40)}.png`, { type: "image/png" });
    if (typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], text }).catch(() => undefined);
      return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5_000);
    toast("Tarjeta descargada");
  } catch (error) {
    toast(error instanceof Error && error.name !== "SecurityError" ? error.message : "No se pudo crear la tarjeta de esta canción.");
  }
}
