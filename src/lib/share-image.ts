"use client";

import { Capacitor } from "@capacitor/core";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
import { isAndroid, Onda } from "@/lib/native";

export type PngShareResult = "shared" | "downloaded" | "saved" | "cancelled";

function safeFileName(fileName: string): string {
  const clean = fileName
    .trim()
    .replace(/[^a-z0-9._-]+/gi, "-")
    .replace(/^-+|-+$/g, "");
  return `${clean.replace(/\.png$/i, "") || "onda-card"}.png`;
}

function isCancelled(error: unknown): boolean {
  const value = error as { name?: string; message?: string } | null;
  return value?.name === "AbortError" || /cancel(?:led|ed)?/i.test(value?.message ?? "");
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("No se pudo preparar la imagen para compartir."));
    reader.onload = () => {
      const dataUrl = typeof reader.result === "string" ? reader.result : "";
      const comma = dataUrl.indexOf(",");
      if (comma < 0) {
        reject(new Error("No se pudo preparar la imagen para compartir."));
        return;
      }
      resolve(dataUrl.slice(comma + 1));
    };
    reader.readAsDataURL(blob);
  });
}

function downloadPng(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/**
 * Shares a generated PNG through the native Android/iOS share sheet when ONDA
 * is installed, through Web Share on supported browsers, and otherwise saves
 * the PNG so it can still be shared manually.
 */
export async function sharePngImage(
  blob: Blob,
  options: { fileName: string; title: string; text: string },
): Promise<PngShareResult> {
  const fileName = safeFileName(options.fileName);

  if (isAndroid()) {
    // El selector nativo de ONDA (FileProvider propio); el WebView no tiene Web Share.
    await Onda.shareImage({ base64: await blobToBase64(blob), text: options.text, title: options.title });
    return "shared";
  }
  if (Capacitor.isNativePlatform()) {
    const { uri } = await Filesystem.writeFile({
      path: `share/${fileName}`,
      data: await blobToBase64(blob),
      directory: Directory.Cache,
      recursive: true,
    });
    try {
      await Share.share({
        title: options.title,
        text: options.text,
        files: [uri],
        dialogTitle: options.title,
      });
      return "shared";
    } catch (error) {
      if (isCancelled(error)) return "cancelled";
      throw error;
    }
  }

  const file = new File([blob], fileName, { type: "image/png" });
  if (typeof navigator.share === "function") {
    const supportsFiles = typeof navigator.canShare !== "function" || navigator.canShare({ files: [file] });
    if (supportsFiles) {
      try {
        await navigator.share({ title: options.title, text: options.text, files: [file] });
        return "shared";
      } catch (error) {
        if (isCancelled(error)) return "cancelled";
        // Web Share may exist but refuse files in a particular browser; offer PNG download instead.
      }
    }
  }

  downloadPng(blob, fileName);
  return "downloaded";
}

/**
 * Guarda un PNG: en Android va a la galería (Imágenes/ONDA); en Android 9 o anterior,
 * que no lo permite sin pedir permisos, abre el menú de compartir. En la web, se descarga.
 * El WebView de Android ignora los enlaces `download` con blob: por eso no se usan allí.
 */
export async function savePngImage(
  blob: Blob,
  options: { fileName: string; title: string; text?: string },
): Promise<PngShareResult> {
  const fileName = safeFileName(options.fileName);
  if (isAndroid()) {
    const result = await Onda.saveImage({ base64: await blobToBase64(blob), fileName });
    if (result.saved) return "saved";
    return sharePngImage(blob, { fileName, title: options.title, text: options.text ?? "" });
  }
  if (Capacitor.isNativePlatform()) return sharePngImage(blob, { fileName, title: options.title, text: options.text ?? "" });
  downloadPng(blob, fileName);
  return "downloaded";
}

/** Texto corto para avisar del resultado de compartir o guardar. */
export function shareResultMessage(result: PngShareResult, what = "La imagen"): string | null {
  if (result === "saved") return `${what} se guardó en tu galería (Imágenes › ONDA).`;
  if (result === "downloaded") return `${what} se descargó como PNG.`;
  return null;
}

/** Canvas → PNG. */
export function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("No se pudo crear la imagen."))), "image/png");
    } catch (error) {
      reject(error);
    }
  });
}

/**
 * Guarda un archivo de texto (p. ej. el respaldo del historial). En la app instalada
 * el WebView de Android no descarga enlaces blob, así que se escribe en caché y se abre
 * el menú de compartir para guardarlo en Archivos, Drive o enviarlo.
 */
export async function saveTextFile(
  text: string,
  options: { fileName: string; mimeType: string; title: string },
): Promise<PngShareResult> {
  if (Capacitor.isNativePlatform()) {
    const { uri } = await Filesystem.writeFile({
      path: `share/${options.fileName}`,
      data: text,
      directory: Directory.Cache,
      encoding: Encoding.UTF8,
      recursive: true,
    });
    try {
      await Share.share({ title: options.title, files: [uri], dialogTitle: options.title });
      return "shared";
    } catch (error) {
      if (isCancelled(error)) return "cancelled";
      throw error;
    }
  }
  const url = URL.createObjectURL(new Blob([text], { type: options.mimeType }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = options.fileName;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  return "downloaded";
}
