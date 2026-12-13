"use client";

import { Preferences } from "@capacitor/preferences";
import { isAndroid, Onda } from "@/lib/native";
import { DEFAULT_BACKEND_URL, isCompatibleBackendHealth, normalizeBackendUrl, shouldMigrateSavedBackend } from "@/lib/backend-url";

declare const __ONDA_BACKEND_URL__: string | undefined;
declare global {
  interface Window {
    /** Unpatched WebView fetch retained by CapacitorHttp on Android. */
    CapacitorWebFetch?: typeof fetch;
  }
}
const KEY = "onda.backend";
const DEFAULT_MIGRATION_KEY = "onda.backend.primary-migrated";
let backend = "";

export async function initializeBackend(): Promise<void> {
  if (!isAndroid()) return;
  const [savedPreference, migration] = await Promise.all([
    Preferences.get({ key: KEY }),
    Preferences.get({ key: DEFAULT_MIGRATION_KEY }),
  ]);
  const rawBuilt = typeof __ONDA_BACKEND_URL__ === "string" && __ONDA_BACKEND_URL__.trim()
    ? __ONDA_BACKEND_URL__
    : DEFAULT_BACKEND_URL;
  let built = DEFAULT_BACKEND_URL;
  try { built = normalizeBackendUrl(rawBuilt); } catch { /* usar el dominio público predeterminado */ }

  // La preferencia solo migra automáticamente cuando aún coincide con el
  // predeterminado del APK anterior. Una URL elegida manualmente se conserva.
  let saved = savedPreference.value;
  if (shouldMigrateSavedBackend(saved, built, migration.value)) {
    // La sesión cifrada está ligada al origen anterior: borrarla antes de
    // cambiarlo evita reutilizarla en otro servidor y no toca las descargas.
    if (saved) {
      try {
        const previous = normalizeBackendUrl(saved);
        if (previous !== built) await Onda.setSession({ value: null, backend: previous });
      } catch { /* si falla el borrado, la AAD impide descifrarla en el origen nuevo */ }
    }
    try { localStorage.removeItem("onda.session.v2"); } catch { /* no bloquear el inicio */ }
    saved = built;
    await Preferences.set({ key: KEY, value: built });
  }
  if (migration.value !== built) {
    await Preferences.set({ key: DEFAULT_MIGRATION_KEY, value: built });
  }

  const candidate = saved || built;
  try { backend = normalizeBackendUrl(candidate); } catch { backend = ""; }
}
export function getBackendUrl(): string { return backend; }

export async function setBackendUrl(value: string): Promise<void> {
  const normalized = normalizeBackendUrl(value);
  if (isAndroid()) await Preferences.set({ key: KEY, value: normalized });
  backend = normalized;
}

export function apiUrl(path: string): string {
  if (!path.startsWith("/api/") || path.includes("\\") || path.includes("\r") || path.includes("\n")) {
    throw new Error("Ruta de API no válida.");
  }
  if (!isAndroid()) return path;
  if (!backend) throw new Error("Configura primero la URL HTTPS del servidor en Ajustes.");
  return `${backend}${path}`;
}

/** La web usa el mismo origen; Android usa el servidor elegido, nunca localhost. */
export function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  const native = isAndroid();
  const headers = new Headers(init?.headers);
  if (native) headers.set("X-Onda-Native", "1");
  // CapacitorHttp's patched fetch uses a native URLConnection and drops the
  // WebView Origin header. Our API validates the allowlisted app origin as well
  // as X-Onda-Native, so use Capacitor's saved WebView fetch to preserve Origin,
  // send cookies, and let the production CORS policy authorize the request.
  const webViewFetch = native && typeof window !== "undefined" ? window.CapacitorWebFetch : undefined;
  const requestFetch = webViewFetch ?? fetch;
  return requestFetch.call(typeof window === "undefined" ? globalThis : window, apiUrl(path), {
    ...init,
    headers,
    credentials: native ? "include" : (init?.credentials ?? "same-origin"),
  });
}

export async function checkBackend(value: string): Promise<void> {
  const origin = normalizeBackendUrl(value);
  const native = isAndroid();
  const headers = new Headers();
  if (native) headers.set("X-Onda-Native", "1");
  const webViewFetch = native && typeof window !== "undefined" ? window.CapacitorWebFetch : undefined;
  const requestFetch = webViewFetch ?? fetch;
  const res = await requestFetch.call(typeof window === "undefined" ? globalThis : window, `${origin}/api/health`, {
    headers,
    credentials: native ? "include" : "omit",
    signal: AbortSignal.timeout(12_000),
  });
  const body = await res.json().catch(() => null) as unknown;
  if (!res.ok || !isCompatibleBackendHealth(body)) {
    throw new Error("El servidor no respondió con el estado esperado de ONDA. Comprueba la URL y que /api/health esté disponible.");
  }
}
