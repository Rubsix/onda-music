import { Redis } from "@upstash/redis";

/**
 * Almacén del chat entre amigos. En producción usa el mismo Redis (Upstash)
 * que el Jam; sin Redis, una memoria del proceso que solo sirve en desarrollo
 * y en pruebas (en Vercel cada instancia tendría la suya).
 */
export class SocialStorageError extends Error {}

export interface SocialKv {
  get(key: string): Promise<string | null>;
  mget(keys: string[]): Promise<(string | null)[]>;
  set(key: string, value: string): Promise<void>;
  /** Escribe solo si la clave no existe; devuelve si la escribió. */
  setNx(key: string, value: string): Promise<boolean>;
  del(key: string): Promise<void>;
  sadd(key: string, member: string): Promise<void>;
  srem(key: string, member: string): Promise<void>;
  smembers(key: string): Promise<string[]>;
  sismember(key: string, member: string): Promise<boolean>;
  /** Añade al final, conserva los últimos `cap` y renueva la caducidad. */
  append(key: string, value: string, cap: number, ttlSeconds: number): Promise<void>;
  /** Los últimos `count` elementos de varias listas a la vez. */
  tails(keys: string[], count: number): Promise<string[][]>;
  hset(key: string, field: string, value: string): Promise<void>;
  hgetall(key: string): Promise<Record<string, string>>;
}

/** HGETALL llega como objeto o, sin deserialización automática, como lista plana [campo, valor, …]. */
export function hashFromRedis(raw: unknown): Record<string, string> {
  if (Array.isArray(raw)) {
    const out: Record<string, string> = {};
    for (let i = 0; i + 1 < raw.length; i += 2) out[String(raw[i])] = String(raw[i + 1]);
    return out;
  }
  if (raw && typeof raw === "object") return Object.fromEntries(Object.entries(raw).map(([key, value]) => [key, String(value)]));
  return {};
}

/* --------------------------------- memoria --------------------------------- */

type Entry = { value: string | Set<string> | string[] | Map<string, string>; expiresAt: number };

export function createMemoryKv(now: () => number = Date.now): SocialKv {
  const data = new Map<string, Entry>();
  const read = <T extends Entry["value"]>(key: string): T | undefined => {
    const entry = data.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt && entry.expiresAt <= now()) { data.delete(key); return undefined; }
    return entry.value as T;
  };
  const write = (key: string, value: Entry["value"], expiresAt = 0) => {
    if (data.size > 50_000 && !data.has(key)) throw new SocialStorageError("El chat está lleno en este servidor de pruebas.");
    data.set(key, { value, expiresAt });
  };
  const set = (key: string) => {
    let value = read<Set<string>>(key);
    if (!(value instanceof Set)) { value = new Set(); write(key, value); }
    return value;
  };
  const hash = (key: string) => {
    let value = read<Map<string, string>>(key);
    if (!(value instanceof Map)) { value = new Map(); write(key, value); }
    return value;
  };
  return {
    async get(key) { const value = read(key); return typeof value === "string" ? value : null; },
    async mget(keys) { return keys.map((key) => { const value = read(key); return typeof value === "string" ? value : null; }); },
    async set(key, value) { write(key, value); },
    async setNx(key, value) { if (read(key) !== undefined) return false; write(key, value); return true; },
    async del(key) { data.delete(key); },
    async sadd(key, member) { set(key).add(member); },
    async srem(key, member) { read<Set<string>>(key)?.delete(member); },
    async smembers(key) { const value = read<Set<string>>(key); return value instanceof Set ? [...value] : []; },
    async sismember(key, member) { const value = read<Set<string>>(key); return value instanceof Set && value.has(member); },
    async append(key, value, cap, ttlSeconds) {
      const list = read<string[]>(key);
      const next = [...(Array.isArray(list) ? list : []), value].slice(-cap);
      write(key, next, now() + ttlSeconds * 1000);
    },
    async tails(keys, count) {
      return keys.map((key) => { const list = read<string[]>(key); return Array.isArray(list) ? list.slice(-count) : []; });
    },
    async hset(key, field, value) { hash(key).set(field, value); },
    async hgetall(key) { const value = read<Map<string, string>>(key); return value instanceof Map ? Object.fromEntries(value) : {}; },
  };
}

/* ---------------------------------- Redis ---------------------------------- */

function createRedisKv(redis: Redis): SocialKv {
  const guard = async <T>(work: () => Promise<T>): Promise<T> => {
    try { return await work(); } catch { throw new SocialStorageError("No pudimos conectar con el almacén del chat. Inténtalo en un momento."); }
  };
  return {
    get: (key) => guard(() => redis.get<string>(key)),
    mget: (keys) => guard(async () => (keys.length ? await redis.mget<(string | null)[]>(...keys) : [])),
    set: (key, value) => guard(async () => { await redis.set(key, value); }),
    setNx: (key, value) => guard(async () => (await redis.set(key, value, { nx: true })) === "OK"),
    del: (key) => guard(async () => { await redis.del(key); }),
    sadd: (key, member) => guard(async () => { await redis.sadd(key, member); }),
    srem: (key, member) => guard(async () => { await redis.srem(key, member); }),
    smembers: (key) => guard(() => redis.smembers(key)),
    sismember: (key, member) => guard(async () => (await redis.sismember(key, member)) === 1),
    append: (key, value, cap, ttlSeconds) => guard(async () => {
      const pipe = redis.pipeline();
      pipe.rpush(key, value);
      pipe.ltrim(key, -cap, -1);
      pipe.expire(key, ttlSeconds);
      await pipe.exec();
    }),
    tails: (keys, count) => guard(async () => {
      if (!keys.length) return [];
      const pipe = redis.pipeline();
      for (const key of keys) pipe.lrange(key, -count, -1);
      return (await pipe.exec()) as string[][];
    }),
    hset: (key, field, value) => guard(async () => { await redis.hset(key, { [field]: value }); }),
    hgetall: (key) => guard(async () => hashFromRedis(await redis.hgetall(key))),
  };
}

let shared: SocialKv | undefined;
let override: SocialKv | null = null;

export function getSocialKv(): SocialKv {
  if (override) return override;
  if (shared) return shared;
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (url && token) {
    // Sin deserialización automática: guardamos texto JSON y lo leemos nosotros.
    shared = createRedisKv(new Redis({ url, token, automaticDeserialization: false }));
  } else if (process.env.VERCEL === "1") {
    throw new SocialStorageError("El chat necesita Redis (UPSTASH_REDIS_REST_URL y UPSTASH_REDIS_REST_TOKEN) en el servidor.");
  } else {
    shared = createMemoryKv();
  }
  return shared;
}

/** Solo para pruebas: usa un almacén propio (o `null` para volver al normal). */
export function setSocialKvForTests(kv: SocialKv | null): void {
  override = kv;
}
