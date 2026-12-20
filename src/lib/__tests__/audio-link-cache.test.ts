import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  AudioLinkCache,
  audioLinkHeaders,
  CLIENT_LINK_TTL_MS,
  parseAudioLinkRequest,
  shareableUntil,
} from "@/lib/audio-link-cache";

const NOW = Date.UTC(2026, 11, 20);
const HOUR = 3600_000;
const link = (expiresInMs: number) => `https://rr1.googlevideo.com/a?expire=${Math.floor((NOW + expiresInMs) / 1000)}`;
const request = (query = "") => parseAudioLinkRequest(new URLSearchParams(query), "abcdefghijk");

describe("caché de enlaces de audio", () => {
  it("un enlace repartido sigue vivo todo lo que la web lo guarda", () => {
    const url = link(6 * HOUR);
    const until = shareableUntil(url, NOW);
    expect(until).toBeGreaterThan(NOW);
    expect(until + CLIENT_LINK_TTL_MS).toBeLessThan(NOW + 6 * HOUR);
  });

  it("no guarda ni deja en la CDN un enlace al que le queda poco", () => {
    const cache = new AudioLinkCache<{ url: string }>();
    const until = cache.set(request(), { url: link(3 * HOUR) }, NOW);
    expect(cache.get(request(), NOW)).toBeNull();
    expect(audioLinkHeaders(request(), until, NOW)["cache-control"]).toBe("no-store");
  });

  it("una declaración de caducidad absurda no alarga la vida del enlace", () => {
    expect(shareableUntil(link(500 * HOUR), NOW)).toBe(shareableUntil("https://piped.example/a", NOW));
    expect(shareableUntil("esto no es una URL", NOW)).toBe(shareableUntil("https://piped.example/a?expire=x", NOW));
  });

  it("deja de repartirlo al cumplirse el plazo y la CDN no sirve copias viejas", () => {
    const cache = new AudioLinkCache<{ url: string }>();
    const until = cache.set(request(), { url: link(6 * HOUR) }, NOW);
    expect(cache.get(request(), until - 1)?.value.url).toContain("expire=");
    expect(cache.get(request(), until)).toBeNull();
    const header = audioLinkHeaders(request(), until, NOW)["cache-control"];
    expect(header).toBe(`public, s-maxage=${Math.floor((until - NOW) / 1000)}`);
    expect(header).not.toContain("stale");
  });

  it("fresh=1 salta la copia y cada calidad tiene la suya", () => {
    const cache = new AudioLinkCache<{ url: string }>();
    const until = cache.set(request("quality=low"), { url: link(6 * HOUR) }, NOW);
    expect(cache.get(request("quality=low"), NOW)).not.toBeNull();
    expect(cache.get(request("quality=high"), NOW)).toBeNull();
    expect(cache.get(request(), NOW)).toBeNull();
    expect(cache.get(request("quality=low&fresh=1"), NOW)).toBeNull();
    expect(audioLinkHeaders(request("fresh=1"), until, NOW)["cache-control"]).toBe("no-store");
    expect(request("quality=flac").quality).toBeUndefined();
  });

  it("usa el mismo plazo que la web", () => {
    for (const file of ["src/hooks/player.tsx", "src/lib/stream-race.ts"])
      expect(readFileSync(file, "utf8")).toContain("const STREAM_TTL_MS = 4 * 3600_000;");
    expect(CLIENT_LINK_TTL_MS).toBe(4 * 3600_000);
  });
});
