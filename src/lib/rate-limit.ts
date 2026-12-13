import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";

export interface RateLimitPolicy {
  /** Stable namespace for one public endpoint. */
  name: string;
  limit: number;
  windowSeconds: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
  shared: boolean;
}

interface LocalBucket {
  count: number;
  resetAt: number;
}

const localBuckets = new Map<string, LocalBucket>();
const remoteLimiters = new Map<string, Ratelimit>();
const MAX_LOCAL_BUCKETS = 20_000;
let redisClient: Redis | null | undefined;

function requestAddress(request: { headers: Headers }): string {
  return (
    request.headers.get("x-real-ip")?.trim() ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  ).slice(0, 128);
}

function identifierHash(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 32);
}

function getRedis(): Redis | null {
  if (redisClient !== undefined) return redisClient;
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  redisClient = url && token ? new Redis({ url, token }) : null;
  return redisClient;
}

function getRemoteLimiter(policy: RateLimitPolicy, redis: Redis): Ratelimit {
  const key = `${policy.name}:${policy.limit}:${policy.windowSeconds}`;
  let limiter = remoteLimiters.get(key);
  if (!limiter) {
    limiter = new Ratelimit({
      redis,
      limiter: Ratelimit.slidingWindow(policy.limit, `${policy.windowSeconds} s`),
      prefix: `onda:ratelimit:${policy.name}`,
      analytics: false,
    });
    remoteLimiters.set(key, limiter);
  }
  return limiter;
}

function localDecision(
  request: { headers: Headers },
  policy: RateLimitPolicy,
  now: number,
): RateLimitDecision {
  const windowMs = Math.max(1, policy.windowSeconds) * 1_000;
  const resetAt = (Math.floor(now / windowMs) + 1) * windowMs;
  const key = `${policy.name}:${identifierHash(requestAddress(request))}`;
  let bucket = localBuckets.get(key);

  if (!bucket || bucket.resetAt <= now) {
    bucket = { count: 0, resetAt };
  }
  bucket.count += 1;
  bucket.resetAt = resetAt;
  localBuckets.set(key, bucket);

  if (localBuckets.size > MAX_LOCAL_BUCKETS) {
    for (const [bucketKey, value] of localBuckets) {
      if (value.resetAt <= now) localBuckets.delete(bucketKey);
    }
    if (localBuckets.size > MAX_LOCAL_BUCKETS) {
      const oldestKey = localBuckets.keys().next().value;
      if (oldestKey) localBuckets.delete(oldestKey);
    }
  }

  return {
    allowed: bucket.count <= policy.limit,
    limit: policy.limit,
    remaining: Math.max(0, policy.limit - bucket.count),
    resetAt: bucket.resetAt,
    shared: false,
  };
}

/**
 * Distributed sliding-window limit when Upstash is configured. The in-memory
 * fallback keeps local development functional, but is only per process and
 * should not be treated as a production-wide limit on serverless deployments.
 */
export async function checkRateLimit(
  request: { headers: Headers },
  policy: RateLimitPolicy,
): Promise<RateLimitDecision> {
  const now = Date.now();
  const address = requestAddress(request);
  const redis = getRedis();

  if (redis) {
    try {
      const result = await getRemoteLimiter(policy, redis).limit(identifierHash(address));
      return {
        allowed: result.success,
        limit: result.limit,
        remaining: result.remaining,
        resetAt: result.reset,
        shared: true,
      };
    } catch {
      // A Redis outage must not take search/playback offline; fall back locally.
    }
  }

  return localDecision(request, policy, now);
}

export function rateLimitResponse(
  decision: RateLimitDecision,
  body: Record<string, unknown> = { error: "rate_limited" },
): NextResponse {
  const retryAfter = Math.max(1, Math.ceil((decision.resetAt - Date.now()) / 1_000));
  return NextResponse.json(body, {
    status: 429,
    headers: {
      "Cache-Control": "no-store",
      "Retry-After": String(retryAfter),
      "X-RateLimit-Limit": String(decision.limit),
      "X-RateLimit-Remaining": String(decision.remaining),
      "X-RateLimit-Reset": String(Math.ceil(decision.resetAt / 1_000)),
    },
  });
}

/** Test-only reset for the process-local fallback. */
export function clearLocalRateLimitsForTests(): void {
  localBuckets.clear();
}
