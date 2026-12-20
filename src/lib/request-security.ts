import { isNativeRequest } from "@/lib/cors";

function requestOrigin(headers: Headers): string | null {
  const value = headers.get("origin");
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

/**
 * Credentials may travel in headers only from the packaged Capacitor shell.
 * Los orígenes de la app viven solo en `cors.ts`: con dos listas, uno podía pasar aquí y no en CORS.
 */
export function isTrustedNativeRequest(request: { headers: Headers }): boolean {
  return isNativeRequest(request);
}

/** Reject cross-origin browser requests before they can mutate a user's account. */
export function hasSameOrigin(request: {
  headers: Headers;
  nextUrl: { origin: string };
}): boolean {
  const origin = requestOrigin(request.headers);
  if (!origin) return false;
  if (origin === request.nextUrl.origin) return true;
  return isTrustedNativeRequest(request);
}
