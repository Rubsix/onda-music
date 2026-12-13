export interface PersistedJamHost {
  role: "host";
  code: string;
  token: string;
  hostName: string;
}

export interface PersistedJamGuest {
  role: "guest";
  code: string;
  token: string;
  hostName: string;
}

export type JamSessionStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const HOST_SESSION_KEY = "onda:jam:host:v1";
const GUEST_SESSION_KEY = "onda:jam:guest:v1";
const HOST_SESSION_CHANGE_EVENT = "onda:jam-host-session-change";
const GUEST_SESSION_CHANGE_EVENT = "onda:jam-guest-session-change";
/**
 * Origen de las invitaciones: el alias de Vercel de ESTA rama (despliegue de la app)
 * es el único dominio que publica /.well-known/assetlinks.json con la huella del APK,
 * requisito para que Android abra los enlaces directamente en la app (App Link verificado).
 * El dominio raíz (la web de master) no sirve ese archivo, así que allí la verificación
 * falla y el enlace abriría el navegador.
 */
export const JAM_APP_LINK_ORIGIN = "https://spotv3-git-arena-5ef6b9d3-spotv3-rubsix.vercel.app";

/** Dominio raíz histórico: se acepta al abrir invitaciones viejas compartidas antes del cambio. */
const JAM_LEGACY_LINK_HOST = "spotv3.vercel.app";

export function subscribePersistedJamHost(listener: () => void): () => void {
  return subscribeSession(HOST_SESSION_CHANGE_EVENT, listener);
}

export function subscribePersistedJamGuest(listener: () => void): () => void {
  return subscribeSession(GUEST_SESSION_CHANGE_EVENT, listener);
}

function subscribeSession(eventName: string, listener: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  window.addEventListener("storage", listener);
  window.addEventListener(eventName, listener);
  return () => {
    window.removeEventListener("storage", listener);
    window.removeEventListener(eventName, listener);
  };
}

/** Raw string snapshots stay referentially stable for useSyncExternalStore. */
export function getPersistedJamHostSnapshot(): string | null {
  return getSessionSnapshot(HOST_SESSION_KEY);
}

export function getPersistedJamGuestSnapshot(): string | null {
  return getSessionSnapshot(GUEST_SESSION_KEY);
}

function getSessionSnapshot(key: string): string | null {
  try { return typeof window === "undefined" ? null : window.localStorage.getItem(key); }
  catch { return null; }
}

export function getPersistedJamHostServerSnapshot(): string | null {
  return null;
}

export function getPersistedJamGuestServerSnapshot(): string | null {
  return null;
}

export function normalizeJamCode(raw: string | null | undefined): string {
  return (raw ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12);
}

/** Accepts the legacy ONDA scheme and this app's verified HTTPS Jam links. */
export function jamCodeFromAndroidUrl(raw: string): string {
  try {
    const url = new URL(raw);
    if (url.protocol === "onda:" && url.hostname === "jam") {
      const code = normalizeJamCode(url.searchParams.get("code"));
      return code.length >= 4 ? code : "";
    }

    const allowedHosts = new Set([new URL(JAM_APP_LINK_ORIGIN).hostname, JAM_LEGACY_LINK_HOST]);
    if (url.protocol !== "https:" || !allowedHosts.has(url.hostname)) return "";
    const match = url.pathname.match(/^\/jam\/([A-Za-z0-9-]+)\/?$/);
    const pathCode = match?.[1] ?? "";
    const queryCode = url.pathname === "/" ? url.searchParams.get("jam") : null;
    const code = normalizeJamCode(pathCode || queryCode);
    return code.length >= 4 ? code : "";
  } catch {
    return "";
  }
}

export function buildJamInviteUrl(code: string, android: boolean, webOrigin: string): string {
  const normalized = normalizeJamCode(code);
  if (normalized.length < 4) return "";

  try {
    const origin = android ? JAM_APP_LINK_ORIGIN : new URL(webOrigin).origin;
    const url = new URL("/", origin);
    url.searchParams.set("jam", normalized);
    return url.toString();
  } catch {
    return "";
  }
}

export function parsePersistedJamHost(raw: string | null): PersistedJamHost | null {
  const session = parsePersistedJamSession(raw, "host");
  return session ? { ...session, role: "host" } : null;
}

export function parsePersistedJamGuest(raw: string | null): PersistedJamGuest | null {
  const session = parsePersistedJamSession(raw, "guest");
  return session ? { ...session, role: "guest" } : null;
}

function parsePersistedJamSession(
  raw: string | null,
  role: "host" | "guest",
): { code: string; token: string; hostName: string } | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object") return null;
    const saved = value as Record<string, unknown>;
    const code = normalizeJamCode(typeof saved.code === "string" ? saved.code : "");
    if (
      saved.role !== role || code.length < 4 ||
      typeof saved.token !== "string" || saved.token.length < 24 || saved.token.length > 128 ||
      typeof saved.hostName !== "string"
    ) return null;
    return { code, token: saved.token, hostName: saved.hostName.slice(0, 40) || "Anfitrión" };
  } catch {
    return null;
  }
}

export function loadPersistedJamHost(storage: JamSessionStorage | null): PersistedJamHost | null {
  return loadPersistedJamSession(storage, HOST_SESSION_KEY, "host") as PersistedJamHost | null;
}

export function loadPersistedJamGuest(storage: JamSessionStorage | null): PersistedJamGuest | null {
  return loadPersistedJamSession(storage, GUEST_SESSION_KEY, "guest") as PersistedJamGuest | null;
}

function loadPersistedJamSession(
  storage: JamSessionStorage | null,
  key: string,
  role: "host" | "guest",
): PersistedJamHost | PersistedJamGuest | null {
  if (!storage) return null;
  try {
    const session = parsePersistedJamSession(storage.getItem(key), role);
    return session ? { ...session, role } : null;
  } catch {
    return null;
  }
}

export function savePersistedJamHost(
  session: PersistedJamHost | null,
  storage: JamSessionStorage | null,
): void {
  savePersistedJamSession(session, storage, HOST_SESSION_KEY, HOST_SESSION_CHANGE_EVENT, "host");
}

export function savePersistedJamGuest(
  session: PersistedJamGuest | null,
  storage: JamSessionStorage | null,
): void {
  savePersistedJamSession(session, storage, GUEST_SESSION_KEY, GUEST_SESSION_CHANGE_EVENT, "guest");
}

function savePersistedJamSession(
  session: PersistedJamHost | PersistedJamGuest | null,
  storage: JamSessionStorage | null,
  key: string,
  changeEvent: string,
  role: "host" | "guest",
): void {
  if (!storage) return;
  try {
    const code = session ? normalizeJamCode(session.code) : "";
    if (!session || session.role !== role || code.length < 4 || session.token.length < 24 || session.token.length > 128) {
      storage.removeItem(key);
    } else {
      storage.setItem(key, JSON.stringify({
        role,
        code,
        token: session.token,
        hostName: session.hostName.slice(0, 40) || "Anfitrión",
      }));
    }
    if (typeof window !== "undefined") window.dispatchEvent(new Event(changeEvent));
  } catch {
    // Jam sigue funcionando durante esta sesión aunque el almacenamiento esté bloqueado.
  }
}
