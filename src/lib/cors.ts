/**
 * CORS del backend principal de ONDA.
 *
 * La app Android carga un WebView con origen `https://onda.local` y llama a la
 * API pública (`https://spotv3.vercel.app/api/...`). Ese origen es cross-origin,
 * así que el navegador exige:
 *
 *   1. una respuesta válida al preflight `OPTIONS`, y
 *   2. encabezados CORS en la respuesta real (incluidos los errores 4xx/5xx).
 *
 * Reglas de seguridad (no relajar):
 *   - Nunca `Access-Control-Allow-Origin: *`. Solo se hace eco de orígenes
 *     concretos: el mismo origen de la app web o un origen nativo allowlisted.
 *   - Los orígenes nativos adicionales deben estar explícitamente en la lista
 *     (`DEFAULT_NATIVE_ORIGINS` o la variable `ONDA_NATIVE_ORIGINS`).
 *   - Que el origen esté permitido NO basta para escribir: la validación de
 *     origen de `request-security.ts` exige además `X-Onda-Native: 1`.
 *
 * Este módulo usa solo Web APIs (`Headers`, `Response`, `URL`) para poder
 * probarse sin levantar Next.js y para funcionar indistintamente en `proxy.ts`
 * y en los route handlers.
 */

/** Marca que la app nativa añade a todas sus solicitudes. */
export const NATIVE_HEADER = "x-onda-native";
export const NATIVE_HEADER_VALUE = "1";

/**
 * Lista explícita de orígenes nativos autorizados. El único habilitado por
 * defecto es el WebView de producción de ONDA; cualquier otro debe declararse
 * aquí o en `ONDA_NATIVE_ORIGINS` (separados por comas).
 */
export const DEFAULT_NATIVE_ORIGINS = ["https://onda.local"] as const;

/** Métodos usados por la API. */
export const ALLOWED_METHODS = ["GET", "POST", "PUT", "DELETE", "PATCH"] as const;

/**
 * Encabezados que el cliente puede enviar. Se enumeran de forma explícita
 * porque con `Access-Control-Allow-Credentials: true` el comodín `*` no es
 * válido en `Access-Control-Allow-Headers`.
 *
 * Los `x-sp-*` son los datos públicos de sesión que añade `sessionHeaders()`
 * (`src/lib/api.ts`); el preflight además hace eco de cualquier otro `x-sp-*`
 * solicitado (ver `allowedRequestHeaders`).
 */
export const BASE_ALLOWED_HEADERS = [
  "Accept",
  "Authorization",
  "Content-Type",
  "X-Onda-Native",
  "X-Requested-With",
  "X-Sp-Mode",
  "X-Sp-User",
  "X-Sp-Name",
  "X-Sp-Avatar",
] as const;

/** Encabezados que el navegador jamás puede fijar desde JS. */
const FORBIDDEN_REQUEST_HEADERS = new Set([
  "cookie",
  "cookie2",
  "host",
  "origin",
  "referer",
  "user-agent",
  "connection",
  "content-length",
  "proxy-authorization",
  "access-control-request-headers",
  "access-control-request-method",
]);

/** Forma mínima de un `NextRequest` / `Request` que necesitamos leer. */
export interface CorsRequest {
  headers: Headers;
  method?: string;
  nextUrl?: { origin: string };
}

/**
 * Normaliza un valor de `Origin` a `scheme://host[:port]` en minúsculas, sin
 * ruta ni credenciales. Devuelve `null` para valores ausentes, `null` (origen
 * opaco), cadenas con espacios (p. ej. orígenes múltiples) o URLs inválidas.
 *
 * Se usa `protocol + host` en vez de `URL.origin` porque los esquemas nativos
 * no especiales (`capacitor://localhost`, `app://onda`) devuelven `"null"`.
 */
export function normalizeOrigin(value: string | null | undefined): string | null {
  if (!value) return null;
  const raw = value.trim();
  if (!raw || raw === "null" || /\s/.test(raw)) return null;
  try {
    const url = new URL(raw);
    if (url.username || url.password || !url.host) return null;
    return `${url.protocol}//${url.host}`.toLowerCase();
  } catch {
    return null;
  }
}

/** Orígenes nativos permitidos, ya normalizados y sin duplicados. */
export function allowedNativeOrigins(): string[] {
  // Se lee en cada llamada: facilita cambiar la configuración sin reiniciar
  // el módulo (y permite probar la lista con variables de entorno).
  const env = [process.env.ONDA_NATIVE_ORIGINS, process.env.ONDA_ALLOWED_NATIVE_ORIGINS, process.env.MOBILE_ORIGINS].filter(Boolean).join(",");
  const configured = env
    .split(",")
    .map((entry) => normalizeOrigin(entry))
    .filter((entry): entry is string => entry !== null);
  const defaults = DEFAULT_NATIVE_ORIGINS.map((entry) => normalizeOrigin(entry)).filter(
    (entry): entry is string => entry !== null,
  );
  return [...new Set([...defaults, ...configured])];
}

/** ¿Pertenece este origen a la lista de orígenes nativos permitidos? */
export function isAllowedNativeOrigin(origin: string | null | undefined): boolean {
  const normalized = normalizeOrigin(origin);
  return normalized !== null && allowedNativeOrigins().includes(normalized);
}

/**
 * ¿Es una solicitud nativa legítima? Solo si lleva `X-Onda-Native: 1` **y**
 * proviene de un origen nativo allowlisted. La marca por sí sola, o un origen
 * permitido sin la marca, NO cuentan como solicitud nativa.
 */
export function isNativeRequest(request: CorsRequest): boolean {
  if (request.headers.get(NATIVE_HEADER)?.trim() !== NATIVE_HEADER_VALUE) return false;
  return isAllowedNativeOrigin(request.headers.get("origin"));
}

/**
 * Origen al que se le puede hacer eco en CORS: el mismo origen de la app web o
 * un origen nativo allowlisted. Devuelve `null` para cualquier otro origen (o
 * cuando no hay cabecera `Origin`), que es la señal para NO emitir encabezados
 * CORS.
 *
 * A diferencia de `isNativeRequest`, aquí no exigimos `X-Onda-Native: 1`: el
 * preflight solo anuncia el nombre del encabezado en
 * `Access-Control-Request-Headers`, no su valor. La marca se verifica en la
 * solicitud real dentro de `hasSameOrigin()`.
 */
export function allowOriginFor(request: CorsRequest): string | null {
  const origin = normalizeOrigin(request.headers.get("origin"));
  if (!origin) return null;
  if (isAllowedNativeOrigin(origin)) return origin;
  const appOrigin = normalizeOrigin(request.nextUrl?.origin);
  if (appOrigin && origin === appOrigin) return origin;
  return null;
}

/** Alias descriptivo de `allowOriginFor`. */
export const corsAllowedOrigin = allowOriginFor;

/**
 * `Access-Control-Allow-Headers` para esta solicitud: la lista base más un eco
 * de los encabezados pedidos en el preflight (así se admiten todos los
 * `X-Sp-*` de sesión, incluso los que se añadan en el futuro). Los comodines
 * están prohibidos porque la API usa credenciales.
 */
export function allowedRequestHeaders(request: CorsRequest): string {
  const headers = new Set<string>(BASE_ALLOWED_HEADERS.map((h) => h.toLowerCase()));
  const requested = request.headers.get("access-control-request-headers") ?? "";
  for (const part of requested.split(",")) {
    const name = part.trim().toLowerCase();
    if (!/^[a-z0-9-]+$/.test(name) || FORBIDDEN_REQUEST_HEADERS.has(name)) continue;
    headers.add(name);
  }
  return [...headers].join(", ");
}

/** Encabezados CORS que corresponden a esta solicitud (vacío si no procede). */
export function corsHeaders(request: CorsRequest): Record<string, string> {
  const origin = allowOriginFor(request);
  if (!origin) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Allow-Methods": ALLOWED_METHODS.join(", "),
    "Access-Control-Allow-Headers": allowedRequestHeaders(request),
    "Access-Control-Max-Age": "600",
    "Access-Control-Expose-Headers": "Content-Length, X-RateLimit-Remaining, X-RateLimit-Reset",
  };
}

const VARY_VALUES = ["Origin", "Access-Control-Request-Method", "Access-Control-Request-Headers"];

/** Añade valores a `Vary` sin duplicar los que ya tuviera la respuesta. */
function appendVary(headers: Headers) {
  const existing = (headers.get("vary") ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  const next = [...new Set([...existing, ...VARY_VALUES])];
  headers.set("Vary", next.join(", "));
}

/**
 * Aplica los encabezados CORS a una respuesta real de la API. Se llama desde
 * `proxy.ts` para TODAS las respuestas `/api/*` (éxito, error o redirect) y
 * también desde los route handlers envueltos con `withCors`.
 * Para orígenes no permitidos no añade nada: el navegador bloquea la lectura.
 */
export function applyCorsHeaders<T extends Response>(request: CorsRequest, response: T): T {
  const headers = corsHeaders(request);
  if (Object.keys(headers).length === 0) return response;
  try {
    for (const [key, value] of Object.entries(headers)) response.headers.set(key, value);
    appendVary(response.headers);
    return response;
  } catch {
    // Algunas respuestas (p. ej. las devueltas por `fetch`) tienen headers
    // inmutables: clonamos conservando status/body.
    const merged = new Headers(response.headers);
    for (const [key, value] of Object.entries(headers)) merged.set(key, value);
    appendVary(merged);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: merged,
    }) as T;
  }
}

/** Alias legible para usar dentro de los route handlers. */
export const withCorsHeaders = applyCorsHeaders;

/** ¿Es un preflight CORS? */
export function isPreflight(request: CorsRequest): boolean {
  return (request.method ?? "").toUpperCase() === "OPTIONS" && request.headers.has("origin");
}

/**
 * Respuesta al preflight `OPTIONS`: 204 con los encabezados CORS cuando el
 * origen está permitido y el método pedido es uno de los de la API; 403 sin
 * ningún encabezado CORS en caso contrario (el navegador bloqueará la
 * solicitud real). Nunca se usa `*`.
 */
export function preflightResponse(request: CorsRequest): Response {
  // Sin `Origin` no es un preflight CORS: respondemos sin conceder nada.
  if (!request.headers.has("origin")) {
    const plain = new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
    appendVary(plain.headers);
    return plain;
  }

  const origin = allowOriginFor(request);
  const requestedMethod = request.headers.get("access-control-request-method")?.trim().toUpperCase();
  const methodAllowed =
    !requestedMethod ||
    (ALLOWED_METHODS as readonly string[]).includes(requestedMethod) ||
    requestedMethod === "HEAD" ||
    requestedMethod === "OPTIONS";

  if (!origin || !methodAllowed) {
    const denied = new Response(
      JSON.stringify({ error: "Origen o método no permitido." }),
      {
        status: 403,
        headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
      },
    );
    appendVary(denied.headers);
    return denied;
  }

  const response = new Response(null, { status: 204, headers: corsHeaders(request) });
  response.headers.set("Cache-Control", "no-store");
  appendVary(response.headers);
  return response;
}

/** Handler listo para exportarse como `OPTIONS` en cualquier route.ts. */
export const handleOptions = preflightResponse;

/**
 * Envuelve un handler de ruta para que sus respuestas reales lleven CORS.
 * `proxy.ts` ya lo hace globalmente; este envoltorio mantiene el mismo
 * comportamiento cuando el handler se ejecuta directamente (tests, runtime
 * sin proxy, etc.) sin cambiar la lógica de la ruta.
 */
export function withCors<Req extends CorsRequest, Args extends unknown[], R extends Response>(
  handler: (request: Req, ...args: Args) => R | Promise<R>,
): (request: Req, ...args: Args) => Promise<R> {
  return async (request: Req, ...args: Args): Promise<R> =>
    applyCorsHeaders(request, await handler(request, ...args)) as R;
}
