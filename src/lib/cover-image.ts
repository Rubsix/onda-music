"use client";

/** Tamaño de las portadas personalizadas: suficiente para la cabecera y ligero en localStorage. */
export const COVER_SIZE = 320;
export const MAX_COVER_FILE_BYTES = 15 * 1024 * 1024;

/** Recorte cuadrado centrado (como hace Spotify al subir una portada). */
export function centerSquare(width: number, height: number): { sx: number; sy: number; side: number } {
  const side = Math.min(width, height);
  return { sx: Math.round((width - side) / 2), sy: Math.round((height - side) / 2), side };
}

/** Convierte la imagen elegida en una portada JPEG cuadrada (data URL). */
export async function fileToCoverDataUrl(file: File, size = COVER_SIZE): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("Elige una imagen (JPG, PNG o WebP).");
  if (file.size > MAX_COVER_FILE_BYTES) throw new Error("La imagen pesa demasiado (máximo 15 MB).");
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("No se pudo leer la imagen."));
      image.src = url;
    });
    const { sx, sy, side } = centerSquare(img.naturalWidth, img.naturalHeight);
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Este dispositivo no pudo procesar la imagen.");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
    return canvas.toDataURL("image/jpeg", 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}
