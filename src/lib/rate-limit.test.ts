import { beforeEach, describe, expect, it, vi } from "vitest";
import { checkRateLimit, clearLocalRateLimitsForTests, rateLimitResponse } from "@/lib/rate-limit";

function request(ip: string) {
  return { headers: new Headers({ "x-real-ip": ip }) };
}

beforeEach(() => {
  vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
  vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "");
  clearLocalRateLimitsForTests();
});

describe("rate limits de endpoints", () => {
  it("bloquea solicitudes adicionales dentro de la ventana para una IP", async () => {
    const policy = { name: "test-endpoint", limit: 2, windowSeconds: 60 };
    const first = await checkRateLimit(request("198.51.100.10"), policy);
    const second = await checkRateLimit(request("198.51.100.10"), policy);
    const third = await checkRateLimit(request("198.51.100.10"), policy);

    expect(first.allowed).toBe(true);
    expect(second.allowed).toBe(true);
    expect(third.allowed).toBe(false);
    expect(third.remaining).toBe(0);
    expect(third.shared).toBe(false);
  });

  it("mantiene los contadores separados por IP y devuelve Retry-After al bloquear", async () => {
    const policy = { name: "other-endpoint", limit: 1, windowSeconds: 60 };
    await checkRateLimit(request("198.51.100.11"), policy);
    const allowed = await checkRateLimit(request("198.51.100.12"), policy);
    const blocked = await checkRateLimit(request("198.51.100.11"), policy);

    expect(allowed.allowed).toBe(true);
    expect(rateLimitResponse(blocked).status).toBe(429);
    expect(rateLimitResponse(blocked).headers.get("retry-after")).toMatch(/^\d+$/);
  });
});
