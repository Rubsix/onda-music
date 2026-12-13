import { randomUUID } from "node:crypto";

/** Memoria en desarrollo / Redis REST en despliegues con varias instancias. */
export class JamStorageError extends Error {}
const memory = new Map<string, { value: string; expiresAt: number }>();
const PREFIX = "onda:jam:";
function configured(): boolean {
  const configured = Boolean(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN);
  if (!configured && process.env.VERCEL === "1") {
    throw new JamStorageError("Para usar Jam en Vercel configura UPSTASH_REDIS_REST_URL y UPSTASH_REDIS_REST_TOKEN. La memoria del servidor no se comparte entre instancias.");
  }
  return configured;
}
async function redis<T>(command: (string | number)[]): Promise<T> {
  const url = process.env.UPSTASH_REDIS_REST_URL || "";
  if (!/^https:\/\/[^/?#]+\/?$/.test(url)) throw new JamStorageError("La URL del almacén Jam debe ser un origen HTTPS válido.");
  try {
    const response = await fetch(url, {
      method: "POST", cache: "no-store",
      headers: { Authorization: `Bearer ${process.env.UPSTASH_REDIS_REST_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify(command), signal: AbortSignal.timeout(8000),
    });
    const data = await response.json() as { result?: T; error?: string };
    if (!response.ok || data.error) throw new Error();
    return data.result as T;
  } catch { throw new JamStorageError("No pudimos conectar con el almacén compartido de Jam. Revisa su configuración."); }
}
export async function createStoredJam(code: string, value: string, ttl: number): Promise<boolean> {
  if (configured()) return await redis<string | null>(["SET", PREFIX + code, value, "NX", "EX", ttl]) === "OK";
  const now = Date.now();
  for (const [key, entry] of memory) if (entry.expiresAt <= now) memory.delete(key);
  if (memory.has(code)) return false;
  if (memory.size >= 500) throw new JamStorageError("Hay demasiadas sesiones Jam. Inténtalo más tarde.");
  memory.set(code, { value, expiresAt: now + ttl * 1000 });
  return true;
}
export async function readStoredJam(code: string): Promise<string | null> {
  if (configured()) return redis<string | null>(["GET", PREFIX + code]);
  const entry = memory.get(code);
  if (!entry || entry.expiresAt < Date.now()) { memory.delete(code); return null; }
  return entry.value;
}

export interface JamTransaction<T> { result: T; value: string | null; ttl: number }
/** Lua comprueba el propietario del lock ANTES de escribir: evita actualizaciones perdidas. */
export async function mutateStoredJam<T>(code: string, mutate: (raw: string | null) => JamTransaction<T>): Promise<T> {
  if (!configured()) {
    const entry = memory.get(code);
    const raw = entry && entry.expiresAt >= Date.now() ? entry.value : null;
    const next = mutate(raw);
    if (next.value === null) memory.delete(code);
    else memory.set(code, { value: next.value, expiresAt: Date.now() + Math.max(1, next.ttl) * 1000 });
    return next.result;
  }
  const key = PREFIX + code;
  const lock = `${key}:lock`;
  const token = randomUUID();
  let acquired = false;
  for (let attempt = 0; attempt < 6; attempt++) {
    acquired = await redis<string | null>(["SET", lock, token, "NX", "PX", 30_000]) === "OK";
    if (acquired) break;
    await new Promise((resolve) => setTimeout(resolve, 50 + attempt * 25));
  }
  if (!acquired) throw new JamStorageError("El Jam está ocupado. Inténtalo de nuevo en unos segundos.");
  try {
    const next = mutate(await redis<string | null>(["GET", key]));
    const script = "if redis.call('get', KEYS[1]) ~= ARGV[1] then return 0 end " +
      "if ARGV[2] == '' then redis.call('del', KEYS[2]) else redis.call('set', KEYS[2], ARGV[2], 'EX', ARGV[3]) end " +
      "redis.call('del', KEYS[1]); return 1";
    const committed = await redis<number>(["EVAL", script, 2, lock, key, token, next.value ?? "", Math.max(1, next.ttl)]);
    if (committed !== 1) throw new JamStorageError("El Jam cambió durante la sincronización. Vuelve a intentar.");
    return next.result;
  } finally {
    await redis(["EVAL", "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end", 1, lock, token]).catch(() => undefined);
  }
}
