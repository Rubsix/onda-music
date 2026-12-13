import { sp } from "@/lib/api";
import type { SpArtist } from "@/lib/types";

/* --------------------------------------------------------------------------
   Géneros musicales reales por artista, para los chips de «Tus me gusta».

   Fuente principal: el objeto de artista de Spotify por lotes de 50
   (`artists?ids=`, pasa por el passthrough REST del backend). Fuente de
   RESPALDO: la API pública de iTunes (primaryGenreName), porque la REST de
   Spotify limita por cuota y últimamente devuelve `genres: []` para muchos
   artistas. Todo queda cacheado en localStorage: los géneros confirmados 30
   días y los vacíos solo 24 h (para volver a intentarlo pronto).
   -------------------------------------------------------------------------- */

/* v2: la v1 llegó a cachear `[]` para todos los artistas cuando el backend
   respondía su «vacío tolerante» ({items: []}) con la cuota REST agotada. */
const LS_KEY = "onda:artist-genres:v2";
const TTL_MS = 30 * 24 * 60 * 60 * 1000; // géneros confirmados: casi no cambian
const EMPTY_TTL_MS = 24 * 60 * 60 * 1000; // vacíos: reintentar al día siguiente
const BATCH = 50;
const MAX_RETRIES = 3;
/** Pausa entre consultas a iTunes; si responde 403/429 se aplica backoff. */
const ITUNES_GAP_MS = 450;
/** Espera antes de arrancar el goteo de iTunes (agrupa y mantiene tests herméticos). */
const ITUNES_START_DELAY_MS = 1_500;
/** Tope de consultas a iTunes por sesión; lo pendiente sigue en otra visita. */
const ITUNES_SESSION_CAP = 1_500;
/** Pausa tras un fallo de iTunes antes de seguir con la cola. */
const ITUNES_BACKOFF_MS = 10_000;
const ITUNES_MAX_FAILS = 3;

type CacheEntry = { g: string[]; t: number };

const mem = new Map<string, string[]>();
const names = new Map<string, string>();
let lsLoaded = false;
let version = 0;
const listeners = new Set<() => void>();

const queued = new Set<string>();
let pumping = false;
let failStreak = 0;

const itunesQueue = new Set<string>();
let itunesPumping = false;
let itunesUsed = 0;

function notify() {
  version += 1;
  for (const fn of listeners) fn();
}

function loadFromStorage() {
  if (lsLoaded) return;
  lsLoaded = true;
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(LS_KEY);
    if (!raw) return;
    const data = JSON.parse(raw) as Record<string, CacheEntry>;
    const now = Date.now();
    for (const [id, entry] of Object.entries(data)) {
      if (!entry || !Array.isArray(entry.g)) continue;
      const ttl = entry.g.length > 0 ? TTL_MS : EMPTY_TTL_MS;
      if (now - entry.t < ttl) mem.set(id, entry.g);
    }
  } catch {
    /* cache corrupta: se reconstruye sola */
  }
}

function persist() {
  if (typeof window === "undefined") return;
  try {
    const now = Date.now();
    const out: Record<string, CacheEntry> = {};
    for (const [id, g] of mem) out[id] = { g, t: now };
    window.localStorage.setItem(LS_KEY, JSON.stringify(out));
  } catch {
    /* sin espacio: la sesión sigue funcionando solo con memoria */
  }
}

export function subscribeArtistGenres(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getArtistGenresVersion(): number {
  return version;
}

/** Géneros conocidos de un artista ([] = sin géneros; undefined = aún no cargado). */
export function genresFor(artistId: string): string[] | undefined {
  loadFromStorage();
  return mem.get(artistId);
}

/** Respaldo iTunes: géneros reales sin login cuando Spotify no los entrega. */
function enqueueItunes(id: string) {
  if (!names.get(id) || itunesQueue.has(id)) return;
  itunesQueue.add(id);
  if (!itunesPumping) {
    itunesPumping = true;
    setTimeout(() => void itunesPump(), ITUNES_START_DELAY_MS);
  }
}

async function itunesPump() {
  try {
    let dirty = 0;
    let fails = 0;
    while (itunesQueue.size > 0 && itunesUsed < ITUNES_SESSION_CAP) {
      const id = itunesQueue.values().next().value as string;
      itunesQueue.delete(id);
      const name = names.get(id);
      if (!name || (mem.get(id)?.length ?? 0) > 0) continue;
      itunesUsed += 1;
      try {
        const res = await fetch(
          `https://itunes.apple.com/search?term=${encodeURIComponent(name)}&entity=musicArtist&limit=1`,
        );
        if (!res.ok) throw new Error(`itunes_${res.status}`);
        const data = (await res.json()) as {
          results?: { artistName?: string; primaryGenreName?: string }[];
        };
        fails = 0;
        const genre = data.results?.[0]?.primaryGenreName?.trim();
        if (genre) {
          mem.set(id, [genre.toLowerCase()]);
          dirty += 1;
          notify();
        }
        if (dirty >= 3) {
          persist();
          dirty = 0;
        }
      } catch {
        // Sin red o iTunes limitando: devolver el artista a la cola, hacer
        // una pausa y seguir; tras varios fallos seguidos, parar (los vacíos
        // de 24 h se reintentan en la próxima visita).
        itunesQueue.add(id);
        itunesUsed -= 1;
        fails += 1;
        if (fails >= ITUNES_MAX_FAILS) break;
        await new Promise((r) => setTimeout(r, ITUNES_BACKOFF_MS));
        continue;
      }
      if (itunesQueue.size > 0) await new Promise((r) => setTimeout(r, ITUNES_GAP_MS));
    }
    if (dirty > 0) persist();
  } finally {
    itunesPumping = false;
  }
}

async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    while (queued.size > 0) {
      const ids = [...queued].slice(0, BATCH);
      for (const id of ids) queued.delete(id);
      try {
        const res = await sp<{ artists?: (SpArtist | null)[] }>(
          `artists?ids=${ids.join(",")}`,
        );
        /* El backend responde {items: []} «tolerante» (HTTP 200) cuando la
           cuota REST de Spotify está agotada: SIN la lista de artistas no hay
           dato real y cachearlo envenenaría la caché con 30 días de vacío. */
        if (!Array.isArray(res?.artists)) throw new Error("rest_quota");
        ids.forEach((id, i) => {
          const genres = res.artists![i]?.genres ?? [];
          mem.set(id, genres);
          // Spotify sin géneros para este artista: iTunes al rescate.
          if (genres.length === 0) enqueueItunes(id);
        });
        failStreak = 0;
        persist();
        notify();
      } catch {
        // Error de red/cuota: devolver el lote a la cola y reintentar con
        // pausa creciente unas pocas veces; si sigue fallando, los artistas
        // pendientes pasan al respaldo de iTunes.
        for (const id of ids) queued.add(id);
        failStreak += 1;
        if (failStreak <= MAX_RETRIES) {
          setTimeout(() => void pump(), 4_000 * failStreak);
        } else {
          for (const id of queued) enqueueItunes(id);
          queued.clear();
        }
        break;
      }
      // Pausa corta entre lotes para no saturar la API con bibliotecas grandes.
      if (queued.size > 0) await new Promise((r) => setTimeout(r, 350));
    }
  } finally {
    pumping = false;
  }
}

/** Encola los artistas aún desconocidos y arranca la carga en segundo plano. */
export function requestArtistGenres(artists: Iterable<{ id: string; name: string }>): void {
  loadFromStorage();
  for (const a of artists) {
    if (!a?.id) continue;
    if (a.name && !names.has(a.id)) names.set(a.id, a.name);
    const known = mem.get(a.id);
    if (known !== undefined) {
      // Vacío cacheado (Spotify sin género): dar otra oportunidad a iTunes.
      if (known.length === 0) enqueueItunes(a.id);
      continue;
    }
    if (!queued.has(a.id)) queued.add(a.id);
  }
  if (queued.size > 0) {
    // Una llamada nueva reinicia el presupuesto de reintentos del backoff.
    failStreak = 0;
    void pump();
  }
}

/** Primera letra en mayúscula, como muestra Spotify sus chips. */
export function genreLabel(genre: string): string {
  return genre.charAt(0).toUpperCase() + genre.slice(1);
}
