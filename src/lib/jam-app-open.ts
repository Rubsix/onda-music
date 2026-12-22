import { normalizeJamCode } from "@/lib/jam-links";

/** applicationId del APK; debe coincidir con android/app/build.gradle. */
export const JAM_ANDROID_PACKAGE = "app.onda.music";

/**
 * Marcador en la URL de que el fallback del intent ya devolvió al usuario a la web
 * (la app no está instalada): no volver a intentar la apertura automática.
 */
export const JAM_APP_OPEN_FALLBACK_PARAM = "noapp";

/** Navegador Android real (Chrome y compañía), nunca el WebView del shell Capacitor. */
export function isAndroidBrowser(userAgent: string, nativeShell: boolean): boolean {
  return !nativeShell && /android/i.test(userAgent);
}

/**
 * URI intent:// de Chrome: abre ONDA directamente si está instalada (sin depender de que
 * Google haya verificado los App Links del dominio) y, si no, devuelve al usuario a la
 * página actual con `noapp=1` para no reintentar en bucle.
 */
export function buildJamAppIntentUri(code: string, fallbackPageUrl: string): string {
  const normalized = normalizeJamCode(code);
  if (normalized.length < 4) return "";
  try {
    const fallback = new URL(fallbackPageUrl);
    if (fallback.protocol !== "https:" && fallback.hostname !== "localhost") return "";
    fallback.searchParams.set("jam", normalized);
    fallback.searchParams.set(JAM_APP_OPEN_FALLBACK_PARAM, "1");
    return "intent://jam?code=" + encodeURIComponent(normalized) +
      "#Intent;scheme=onda;package=" + JAM_ANDROID_PACKAGE +
      ";S.browser_fallback_url=" + encodeURIComponent(fallback.toString()) + ";end";
  } catch {
    return "";
  }
}

/**
 * INTENT del regalo: abre directamente la experiencia del Buzón dentro de ONDA
 * (intent://gift, mismo truco que el Jam: no depende de App Links verificados).
 */
export function buildGiftAppIntentUri(code: string, fallbackPageUrl: string): string {
  const normalized = normalizeJamCode(code);
  if (normalized.length < 3) return "";
  try {
    const fallback = new URL(fallbackPageUrl);
    if (fallback.protocol !== "https:") return "";
    fallback.searchParams.set(JAM_APP_OPEN_FALLBACK_PARAM, "1");
    return "intent://gift?code=" + encodeURIComponent(normalized) +
      "#Intent;scheme=onda;package=" + JAM_ANDROID_PACKAGE +
      ";S.browser_fallback_url=" + encodeURIComponent(fallback.toString()) + ";end";
  } catch {
    return "";
  }
}

/**
 * INTENT de la Wrapped Party: abre el quiz dentro de ONDA (onda://party). Sin `package`,
 * para que lo abra la app que esté instalada, la oficial u ONDA Test (si están las dos,
 * Android pregunta cuál). Si no hay ninguna, vuelve a la página con noapp=1.
 */
export function buildPartyAppIntentUri(code: string, fallbackPageUrl: string): string {
  const normalized = code.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!/^[A-Z0-9]{6}$/.test(normalized)) return "";
  try {
    const fallback = new URL(fallbackPageUrl);
    if (fallback.protocol !== "https:") return "";
    fallback.searchParams.set(JAM_APP_OPEN_FALLBACK_PARAM, "1");
    return "intent://party?code=" + encodeURIComponent(normalized) +
      "#Intent;scheme=onda;S.browser_fallback_url=" + encodeURIComponent(fallback.toString()) + ";end";
  } catch {
    return "";
  }
}

/** La URL actual indica que Chrome ya intentó abrir la app y no la encontró instalada. */
export function jamAppOpenAlreadyFellBack(search: string): boolean {
  try {
    return new URLSearchParams(search).get(JAM_APP_OPEN_FALLBACK_PARAM) === "1";
  } catch {
    return false;
  }
}
