// @vitest-environment jsdom
import { Blob as NodeBlob } from "node:buffer";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import type { Track } from "@/lib/types";

vi.mock("@/lib/native", () => ({ isAndroid: () => false, Onda: {} }));
const track: Track = { key: "spotify-key", spotifyId: null, uri: null, title: "Audio de prueba", artists: [{ id: null, name: "Prueba" }], album: null, image: null, durationMs: 3000, explicit: false };
let saved: Map<string, Response>;
let store: { put: ReturnType<typeof vi.fn>; match: ReturnType<typeof vi.fn>; delete: ReturnType<typeof vi.fn> };
beforeEach(() => {
  vi.resetModules(); localStorage.clear(); saved = new Map();
  store = {
    put: vi.fn(async (key: string, value: Response) => { saved.set(key, value.clone()); }),
    match: vi.fn(async (key: string) => saved.get(key)?.clone()),
    delete: vi.fn(async (key: string) => saved.delete(key)),
  };
  vi.stubGlobal("caches", { open: vi.fn(async () => store) });
  vi.stubGlobal("Blob", NodeBlob);
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { controller: {} } });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
describe("descargas web verificadas", () => {
  it("guarda bytes completos bajo una URL estable y no la URL firmada", async () => {
    const { saveTrackOffline, getOfflineEntries } = await import("@/lib/offline");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("audio", { headers: { "Content-Type": "audio/mpeg", "Content-Length": "5" } })));
    const onProgress = vi.fn();
    expect((await saveTrackOffline(track, "abcdefghijk", "https://media.example/audio?expire=1", { onProgress })).ok).toBe(true);
    const entry = getOfflineEntries()[0];
    expect(entry.bytes).toBe(5);
    expect(entry.url).toContain("/offline-media/spotify-key");
    expect(entry.url).not.toContain("expire");
    expect(await (saved.get(entry.url)!.clone()).text()).toBe("audio");
    expect(onProgress).toHaveBeenCalledWith(5, 5);
  });
  it("permite guardar más de 200 canciones mientras haya almacenamiento", async () => {
    const offline = await import("@/lib/offline");
    const existing = Array.from({ length: 200 }, (_, index) => {
      const key = `saved-${index}`;
      return {
        key,
        track: { ...track, key },
        videoId: `video-${index}`,
        url: `/offline-media/${key}`,
        opaque: false,
        bytes: 1,
        at: index,
        storage: "web" as const,
      };
    });
    localStorage.setItem("onda.offline.v1", JSON.stringify(existing));
    vi.stubGlobal("fetch", vi.fn(async () => new Response("audio", { headers: { "Content-Type": "audio/mpeg", "Content-Length": "5" } })));

    const result = await offline.saveTrackOffline({ ...track, key: "saved-200" }, "new-video", "https://media.example/audio");

    expect(result.ok).toBe(true);
    expect(offline.getOfflineEntries()).toHaveLength(201);
  });
  it.each([400, 403, 500])("no marca como descargado un HTTP %s", async (status) => {
    const offline = await import("@/lib/offline");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("error", { status })));
    expect((await offline.saveTrackOffline(track, "abcdefghijk", "https://media.example/audio")).ok).toBe(false);
    expect(offline.getOfflineEntries()).toHaveLength(0);
    expect(saved.size).toBe(0);
  });
  it("rechaza HTML y respuestas opacas", async () => {
    const offline = await import("@/lib/offline");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>Error</html>", { headers: { "Content-Type": "text/html" } })));
    expect((await offline.saveTrackOffline(track, "abcdefghijk", "https://media.example/audio")).ok).toBe(false);
    const opaque = new Response("audio", { headers: { "Content-Type": "audio/mpeg" } });
    Object.defineProperty(opaque, "type", { value: "opaque" });
    vi.stubGlobal("fetch", vi.fn(async () => opaque));
    expect((await offline.saveTrackOffline(track, "abcdefghijk", "https://media.example/audio")).ok).toBe(false);
    expect(saved.size).toBe(0);
  });
  it("no guarda un archivo truncado", async () => {
    const offline = await import("@/lib/offline");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("audio", { headers: { "Content-Type": "audio/mpeg", "Content-Length": "100" } })));
    expect((await offline.saveTrackOffline(track, "abcdefghijk", "https://media.example/audio")).ok).toBe(false);
    expect(offline.getOfflineEntries()).toHaveLength(0);
  });
  it("deshace los bytes si el índice no cabe en localStorage", async () => {
    const offline = await import("@/lib/offline");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("audio", { headers: { "Content-Type": "audio/mpeg" } })));
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("lleno", "QuotaExceededError"); });
    expect((await offline.saveTrackOffline(track, "abcdefghijk", "https://media.example/audio")).msg).toContain("Almacenamiento lleno");
    expect(saved.size).toBe(0);
    expect(offline.getOfflineEntries()).toHaveLength(0);
  });
  it("cancela la transferencia sin publicar archivos a medias", async () => {
    const offline = await import("@/lib/offline");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("audio", { headers: { "Content-Type": "audio/mpeg" } })));
    const controller = new AbortController();
    const result = await offline.saveTrackOffline(track, "abcdefghijk", "https://media.example/audio", { signal: controller.signal, onProgress: () => controller.abort() });
    expect(result.ok).toBe(false);
    expect(result.msg).toContain("cancelada");
    expect(saved.size).toBe(0);
  });
  it("elimina tanto el índice como los bytes", async () => {
    const offline = await import("@/lib/offline");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("audio", { headers: { "Content-Type": "audio/mpeg" } })));
    await offline.saveTrackOffline(track, "abcdefghijk", "https://media.example/audio");
    await offline.removeTrackOffline(track.key);
    expect(saved.size).toBe(0);
    expect(offline.getOfflineEntries()).toHaveLength(0);
  });
  it("no afirma que es offline sin un service worker activo", async () => {
    Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { controller: null } });
    const offline = await import("@/lib/offline");
    vi.stubGlobal("fetch", vi.fn());
    expect((await offline.saveTrackOffline(track, "abcdefghijk", "https://media.example/audio")).msg).toContain("recarga");
    expect(fetch).not.toHaveBeenCalled();
  });
});
