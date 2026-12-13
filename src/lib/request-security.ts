const APP_SHELL_ORIGINS = new Set([
  "https://onda.local",
  "http://localhost",
  "https://localhost",
  "capacitor://localhost",
  "ionic://localhost",
]);

function requestOrigin(headers: Headers): string | null {
  const value = headers.get("origin");
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

/** Credentials may travel in headers only from the packaged Capacitor shell. */
export function isTrustedNativeRequest(request: { headers: Headers }): boolean {
  const origin = requestOrigin(request.headers);
  return request.headers.get("x-onda-native") === "1" && Boolean(origin && APP_SHELL_ORIGINS.has(origin));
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
