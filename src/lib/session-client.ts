"use client";

import { useSyncExternalStore } from "react";
import { getBackendUrl } from "@/lib/backend";
import { isAndroid, Onda } from "@/lib/native";

export interface ClientSession {
  mode: "sp_dc" | "profile" | "guest" | "oauth";
  userId?: string;
  userName?: string;
  userAvatar?: string | null;
  spDc?: string;
  spKey?: string;
}

/** Android cannot use a full Spotify session unless its Keystore-backed key survived. */
export function needsNativeSpotifyReconnect(session: ClientSession | null, native: boolean): boolean {
  return native && session?.mode === "sp_dc" && !session.spDc;
}

const STORAGE_KEY = "onda.session.v2";
let cachedRaw: string | null = null;
let cachedSession: ClientSession | null = null;
let secureWrite = Promise.resolve();
let sessionEpoch = 0;
const listeners = new Set<() => void>();
function emit() { listeners.forEach((listener) => listener()); }
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Subscription alternativa para módulos no React (taste-profile, Jam, etc.). */
export function subscribeClientSession(listener: () => void): () => void {
  return subscribe(listener);
}
function normalizeClientSession(value: unknown, allowCredentials = false): {
  session: ClientSession | null;
  hadCredentials: boolean;
} {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { session: null, hadCredentials: false };
  const raw = value as Record<string, unknown>;
  const hadCredentials = "spDc" in raw || "spKey" in raw;
  const mode = raw.mode;
  if (mode !== "sp_dc" && mode !== "profile" && mode !== "guest" && mode !== "oauth") {
    return { session: null, hadCredentials };
  }
  const session: ClientSession = { mode };
  if (typeof raw.userId === "string") session.userId = raw.userId;
  if (typeof raw.userName === "string") session.userName = raw.userName;
  if (typeof raw.userAvatar === "string" || raw.userAvatar === null) session.userAvatar = raw.userAvatar;
  // Only the encrypted Android store may hold the Spotify session secret.
  if (allowCredentials && typeof raw.spDc === "string") session.spDc = raw.spDc;
  if (allowCredentials && typeof raw.spKey === "string") session.spKey = raw.spKey;
  return { session, hadCredentials };
}

function parse(raw: string | null, allowCredentials = false): ClientSession | null {
  try {
    return normalizeClientSession(raw ? JSON.parse(raw) as unknown : null, allowCredentials).session;
  } catch { return null; }
}

/** Android mantiene los secretos SOLO en memoria + almacén cifrado con Keystore. */
export async function initializeClientSession(): Promise<void> {
  if (!isAndroid()) return;
  const { value } = await Onda.getSession({ backend: getBackendUrl() });
  const legacy = localStorage.getItem(STORAGE_KEY);
  cachedSession = parse(value || legacy, true);
  if (!value && cachedSession) await Onda.setSession({ value: JSON.stringify(cachedSession), backend: getBackendUrl() });
  localStorage.removeItem(STORAGE_KEY);
  emit();
}
export function getClientSession(): ClientSession | null {
  if (typeof window === "undefined") return null;
  if (isAndroid()) return cachedSession;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === cachedRaw) return cachedSession;
    cachedRaw = raw;
    const normalized = normalizeClientSession(raw ? JSON.parse(raw) as unknown : null, false);
    cachedSession = normalized.session;
    if (normalized.hadCredentials) {
      const safeRaw = cachedSession ? JSON.stringify(cachedSession) : "";
      if (safeRaw) localStorage.setItem(STORAGE_KEY, safeRaw);
      else localStorage.removeItem(STORAGE_KEY);
      cachedRaw = safeRaw || null;
    }
  } catch { /* el estado en memoria sigue disponible */ }
  return cachedSession;
}
export async function setClientSession(session: ClientSession): Promise<void> {
  if (typeof window === "undefined") return;
  const normalized = normalizeClientSession(session, isAndroid()).session;
  if (!normalized) return;
  const raw = JSON.stringify(normalized);
  const epoch = ++sessionEpoch;
  const backend = getBackendUrl();
  if (isAndroid()) {
    secureWrite = secureWrite.catch(() => undefined).then(() => Onda.setSession({ value: raw, backend }));
    await secureWrite;
    // Logout/cambio de servidor durante la escritura: no resucitar la sesión anterior.
    if (epoch !== sessionEpoch || backend !== getBackendUrl()) return;
  } else {
    localStorage.setItem(STORAGE_KEY, raw);
    cachedRaw = raw;
  }
  cachedSession = normalized;
  emit();
}
export function clearClientSession(): void {
  if (typeof window === "undefined") return;
  sessionEpoch++;
  try { localStorage.removeItem(STORAGE_KEY); } catch { /* noop */ }
  cachedRaw = null;
  cachedSession = null;
  if (isAndroid()) {
    const backend = getBackendUrl();
    secureWrite = secureWrite.catch(() => undefined).then(() => Onda.setSession({ value: null, backend }));
    void secureWrite.catch(() => window.dispatchEvent(new Event("onda:secure-store-error")));
  }
  emit();
}
export function useClientSession(): ClientSession | null {
  return useSyncExternalStore(subscribe, getClientSession, () => null);
}
