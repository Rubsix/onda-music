/** Backend principal de ONDA; se puede sustituir por ONDA_BACKEND_URL al compilar. */
export const DEFAULT_BACKEND_URL = "https://spotv3.vercel.app";

export interface BackendHealth {
  ok?: boolean;
  db?: string;
  app?: string;
  mobileApiVersion?: number;
}

/** Acepta el health actual de spotv3.vercel.app y el contrato móvil versionado. */
export function isCompatibleBackendHealth(value: unknown): value is BackendHealth {
  if (!value || typeof value !== "object") return false;
  const body = value as BackendHealth;
  if (body.ok !== true) return false;
  if (body.app !== undefined && body.app !== "onda") return false;
  if (body.mobileApiVersion !== undefined) {
    return body.app === "onda" && body.mobileApiVersion === 1;
  }
  return body.db === "ok" || body.db === "disabled";
}

/** El backend debe ser un origen HTTPS público, sin rutas ni credenciales embebidas. */
export function normalizeBackendUrl(input: string): string {
  let url: URL;
  try { url = new URL(input.trim()); } catch { throw new Error("Escribe una URL HTTPS válida."); }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.pathname !== "/") {
    throw new Error("Usa el origen HTTPS de tu servidor, sin rutas, claves ni parámetros.");
  }
  if (/^(localhost|127\.[\d.]+|\[::1\]|onda\.local)$/i.test(url.hostname)) {
    throw new Error("Usa una URL pública; localhost no es tu servidor desde el teléfono.");
  }
  return url.origin;
}

/**
 * Decide si la preferencia guardada seguía siendo el backend predeterminado
 * del APK anterior. `lastBuilt` guarda ese origen; el marcador legado `1`
 * representa el antiguo predeterminado de producción.
 */
export function shouldMigrateSavedBackend(
  saved: string | null | undefined,
  built: string,
  lastBuilt?: string | null,
): boolean {
  if (!saved) return true;
  try {
    const current = normalizeBackendUrl(saved);
    const primary = normalizeBackendUrl(built);
    if (current === primary) return false;

    if (lastBuilt === "1") return current === DEFAULT_BACKEND_URL;
    if (lastBuilt) {
      try { return current === normalizeBackendUrl(lastBuilt); }
      catch { return false; }
    }

    // Instalación antigua sin marcador o alias Vercel previo.
    return new URL(current).hostname.toLowerCase().endsWith(".vercel.app");
  } catch {
    return true;
  }
}
