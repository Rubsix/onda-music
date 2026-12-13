"use client";

import { isAndroid } from "@/lib/native";
import { apiFetch } from "@/lib/backend";

import { getClientSession, setClientSession, type ClientSession } from "@/lib/session-client";
import type { Paging } from "@/lib/types";

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const API_BASE = "https://api.spotify.com/v1/";

export function sessionHeaders(): Record<string, string> {
  const s = getClientSession();
  if (!s) return {};
  const h: Record<string, string> = { "x-sp-mode": s.mode };
  if (s.userId) h["x-sp-user"] = encodeURIComponent(s.userId);
  if (s.userName) h["x-sp-name"] = encodeURIComponent(s.userName);
  if (s.userAvatar) h["x-sp-avatar"] = encodeURIComponent(s.userAvatar);
  // On Android these values exist only in Keystore-backed storage and are
  // accepted by the server only alongside the trusted Capacitor app origin.
  if (isAndroid()) {
    if (s.spDc) h["x-sp-dc"] = s.spDc;
    if (s.spKey) h["x-sp-key"] = s.spKey;
  }
  return h;
}

/** Cliente de la API de Spotify a través de nuestro motor `/api/spotify/*`. */
let sessionRefresh: Promise<boolean> | null = null;

/** Renueva la cookie/credencial del servidor con el secreto local, sin pedir otro login. */
async function refreshClientSession(): Promise<boolean> {
  const session = getClientSession();
  if (!session?.spDc) return false;
  if (sessionRefresh) return sessionRefresh;
  sessionRefresh = (async () => {
    try {
      const response = await apiFetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ spDc: session.spDc }),
      });
      if (!response.ok) {
        // El endpoint también puede responder 401 ante una caída aguas arriba.
        // No borrar el secreto local: el siguiente intento tras recuperar red puede renovar.
        return false;
      }
      const data = await response.json().catch(() => null) as { session?: ClientSession } | null;
      if (!data?.session || getClientSession()?.spDc !== session.spDc) return false;
      // El servidor solo devuelve el secreto si reconoce el origen Capacitor.
      // El valor original ya está en el almacén cifrado del teléfono: no lo
      // descartes al refrescar una sesión cuando la respuesta venga saneada.
      await setClientSession({
        ...data.session,
        ...(session.spDc && !data.session.spDc ? { spDc: session.spDc } : {}),
        ...(session.spKey && !data.session.spKey ? { spKey: session.spKey } : {}),
      });
      return true;
    } catch {
      // Sin red conservamos la sesión local: volver a conectarse no debe exigir login.
      return false;
    } finally {
      sessionRefresh = null;
    }
  })();
  return sessionRefresh;
}

export async function sp<T>(path: string, init?: RequestInit): Promise<T> {
  const clean = path.startsWith(API_BASE) ? path.slice(API_BASE.length) : path;
  const request = () => apiFetch(`/api/spotify/${clean}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...sessionHeaders(),
      ...(init?.headers ?? {}),
    },
  });
  let res = await request();

  if (res.status === 401 && await refreshClientSession()) res = await request();
  if (res.status === 401) {
    // Perder internet o una cookie temporal del backend no equivale a cerrar
    // sesión. Solo descartamos una credencial sp_dc si el propio login la rechazó.
    if (!getClientSession() && typeof window !== "undefined" && !isAndroid()) {
      window.location.assign(new URL("/?error=sesion", window.location.origin));
    }
    throw new ApiError(401, "No se pudo validar la sesión. ONDA la conservará e intentará recuperarla al reconectar.");
  }
  if (res.status === 204) return null as T;

  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const msg =
      (data as { error?: { message?: string } } | null)?.error?.message ??
      `Error ${res.status}`;
    throw new ApiError(res.status, msg);
  }
  return data as T;
}

/** Recorre todas las páginas de un endpoint paginado (siguiendo `next`). */
export async function spAll<T>(path: string, max = 500): Promise<T[]> {
  const out: T[] = [];
  let next: string | null = path;
  while (next && out.length < max) {
    const page: Paging<T> = await sp<Paging<T>>(next);
    out.push(...(page.items ?? []));
    next = page.next;
  }
  return out.slice(0, max);
}

export function setQueryParam(path: string, key: string, value: string): string {
  const [base, query = ""] = path.split("?");
  const params = new URLSearchParams(query);
  params.set(key, value);
  return `${base}?${params.toString()}`;
}

async function fetchPage<T>(path: string): Promise<Paging<T>> {
  try {
    return await sp<Paging<T>>(path);
  } catch {
    // Un reintento ante fallos puntuales de red antes de rendirse.
    return await sp<Paging<T>>(path);
  }
}

/**
 * Recorre un endpoint paginado por `offset`/`limit` con peticiones en
 * paralelo (concurrencia acotada): una lista de 5000 canciones pasa de ~100
 * peticiones secuenciales a unas pocas rondas. Mantiene el orden.
 */
export async function spAllFast<T>(
  path: string,
  max = 10_000,
  opts?: { pageLimit?: number; concurrency?: number },
): Promise<T[]> {
  const pageLimit = Math.min(100, Math.max(1, opts?.pageLimit ?? 100));
  const concurrency = Math.min(8, Math.max(1, opts?.concurrency ?? 6));

  // Respetar un offset inicial (p. ej. continuar desde una URL `next`).
  const startOffset = Math.max(0, Number(new URLSearchParams(path.split("?")[1] ?? "").get("offset") ?? 0) || 0);
  const firstPath = setQueryParam(
    setQueryParam(path, "limit", String(pageLimit)),
    "offset",
    String(startOffset),
  );
  const first = await fetchPage<T>(firstPath);
  const total = Math.max(first.total ?? 0, startOffset + (first.items ?? []).length);
  const remaining = Math.min(total - startOffset, max);
  const pages = Math.ceil(remaining / pageLimit);
  if (pages <= 1) return (first.items ?? []).slice(0, max);

  const buckets: T[][] = new Array(pages);
  buckets[0] = first.items ?? [];
  let nextPage = 1;
  const worker = async () => {
    while (nextPage < pages) {
      const pageIdx = nextPage++;
      const p = setQueryParam(path, "limit", String(pageLimit));
      const page = await fetchPage<T>(
        setQueryParam(p, "offset", String(startOffset + pageIdx * pageLimit)),
      );
      buckets[pageIdx] = page.items ?? [];
    }
  };
  const workers = Array.from(
    { length: Math.min(concurrency, pages - 1) },
    () => worker(),
  );
  await Promise.all(workers);

  const out: T[] = [];
  for (const bucket of buckets) {
    if (bucket) out.push(...bucket);
    if (out.length >= max) break;
  }
  return out.slice(0, max);
}

/**
 * Recorre páginas con concurrencia limitada y publica el prefijo ordenado
 * conforme llega. La primera página queda visible sin esperar al resto.
 */
export async function spAllFastStreaming<T>(
  path: string,
  max = 10_000,
  onBatch: (items: T[], done: boolean) => void,
  opts?: { pageLimit?: number; concurrency?: number },
): Promise<T[]> {
  const pageLimit = Math.min(100, Math.max(1, opts?.pageLimit ?? 100));
  const concurrency = Math.min(8, Math.max(1, opts?.concurrency ?? 6));
  const startOffset = Math.max(0, Number(new URLSearchParams(path.split("?")[1] ?? "").get("offset") ?? 0) || 0);
  const firstPath = setQueryParam(setQueryParam(path, "limit", String(pageLimit)), "offset", String(startOffset));
  const first = await fetchPage<T>(firstPath);
  const total = Math.max(first.total ?? 0, startOffset + (first.items ?? []).length);
  const pages = Math.ceil(Math.min(total - startOffset, max) / pageLimit);
  if (pages <= 1) {
    const result = (first.items ?? []).slice(0, max);
    onBatch(result, true);
    return result;
  }

  const buckets: (T[] | null)[] = new Array(pages).fill(null);
  buckets[0] = first.items ?? [];
  let nextPage = 1;
  let emittedPrefix = 1;
  const emitPrefix = () => {
    let end = 1;
    while (end < pages && buckets[end] !== null) end++;
    if (end === emittedPrefix) return;
    emittedPrefix = end;
    const accumulated: T[] = [];
    for (let i = 0; i < end; i++) {
      accumulated.push(...(buckets[i] ?? []));
      if (accumulated.length >= max) break;
    }
    onBatch(accumulated.slice(0, max), false);
  };
  const worker = async () => {
    while (nextPage < pages) {
      const pageIndex = nextPage++;
      const pagePath = setQueryParam(
        setQueryParam(path, "limit", String(pageLimit)),
        "offset",
        String(startOffset + pageIndex * pageLimit),
      );
      const page = await fetchPage<T>(pagePath);
      buckets[pageIndex] = page.items ?? [];
      emitPrefix();
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, pages - 1) }, () => worker()));
  const result: T[] = [];
  for (const bucket of buckets) {
    if (bucket) result.push(...bucket);
    if (result.length >= max) break;
  }
  const final = result.slice(0, max);
  onBatch(final, true);
  return final;
}

export const fetcher = <T,>(path: string): Promise<T> => sp<T>(path);

export const swrDefaults = {
  revalidateOnFocus: false,
  shouldRetryOnError: false,
  dedupingInterval: 30_000,
};
