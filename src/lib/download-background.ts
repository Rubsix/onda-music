"use client";

import { isAndroid, Onda } from "@/lib/native";

/**
 * «No permite descargar en segundo plano»: al apagar la pantalla, Android
 * (Doze/ahorro de batería) pausa el trabajo de descarga aunque sea nativo y
 * con servicio en primer plano — lo decide el sistema por app. La exención de
 * batería es la decisión que el teléfono respeta; pedirla requiere un diálogo
 * del sistema, así que se ofrece como mucho una vez cada 7 días.
 */
export const DOWNLOAD_BACKGROUND_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;
const ASK_KEY = "onda.downloadBgAskedAt";

function readAskedAt(): number | null {
  try {
    const raw = localStorage.getItem(ASK_KEY);
    if (!raw) return null;
    const value = Number(raw);
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch { return null; }
}

/** ¿Podemos volver a ofrecer la exención? (primera vez o tras el enfriamiento). */
export function downloadBackgroundAskFor(now: number, askedAt: number | null): boolean {
  if (askedAt == null) return true;
  return now - askedAt >= DOWNLOAD_BACKGROUND_COOLDOWN_MS;
}

export function markDownloadBackgroundAsked(now = Date.now()): void {
  try { localStorage.setItem(ASK_KEY, String(now)); } catch { /* sin memoria no hay enfriamiento */ }
}

/** true si el sistema ya exime a ONDA; en dudas devuelve true para no molestar. */
export async function getDownloadBackgroundIgnored(): Promise<boolean> {
  if (!isAndroid()) return true;
  try {
    const result = await Onda.getBatteryOptimizationIgnored();
    return result.ignored === true;
  } catch { return true; }
}

/**
 * Garantiza la mejor base posible: si la app ya está exenta no hace nada; si
 * no, ofrece el diálogo del sistema (respetando el enfriamiento semanal).
 */
/** Mismo garante, con nombre neutral: sirve para descargas, Jam y cualquier sincronización en segundo plano. */
export const ensureUnrestrictedBackground = ensureDownloadBackground;

export async function ensureDownloadBackground(): Promise<{ ignored: boolean; asked: boolean }> {
  if (await getDownloadBackgroundIgnored()) return { ignored: true, asked: false };
  if (!downloadBackgroundAskFor(Date.now(), readAskedAt())) return { ignored: false, asked: false };
  markDownloadBackgroundAsked();
  try {
    const result = await Onda.requestIgnoreBatteryOptimizations();
    return { ignored: result.ignored === true, asked: true };
  } catch { return { ignored: false, asked: true }; }
}
