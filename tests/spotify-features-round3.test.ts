// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { aiPlaylistName, cleanAiTracks } from "@/lib/ai-playlist";
import { buildExploreFeed, exploreHookMs } from "@/lib/explore-feed";
import { dayNumber, homeMixShelves, rotate } from "@/lib/home-mixes";
import { isBlocked, playableQueue, readListeningControls, setAllowExplicit } from "@/lib/listening-controls";
import { parseMusicSyncState, EMPTY_MUSIC_SYNC_STATE } from "@/lib/music-sync-contract";
import { enhanceCount, enhanceInterleave, isEnhanced, setEnhanced } from "@/lib/playlist-enhance";
import { fallbackSeeds } from "@/lib/radio-sources";
import { lyricExcerpt, wrapText } from "@/lib/share-card";
import type { Track } from "@/lib/types";

const t = (key: string, extra: Partial<Track> = {}): Track => ({
  key, spotifyId: key, uri: `spotify:track:${key}`, title: `Song ${key}`, artists: [{ id: null, name: `Artist ${key}` }],
  album: null, image: null, durationMs: 200_000, explicit: false, ...extra,
});
const yt = (key: string): Track => ({ ...t(key), spotifyId: null, uri: null, videoId: key, source: "youtube" });

beforeEach(() => localStorage.clear());

describe("autoplay con semillas de reserva", () => {
  it("usa las canciones anteriores de Spotify de la cola, sin repetir ni YouTube", () => {
    const queue = [t("a"), yt("y"), t("b"), t("b2", { title: "Song b", artists: [{ id: null, name: "Artist b" }] }), t("c")];
    expect(fallbackSeeds(queue, queue[4]).map((x) => x.key)).toEqual(["b2", "a"]);
    expect(fallbackSeeds(queue, yt("zz"), 2).map((x) => x.key)).toEqual(["c", "b2"]);
  });
});

describe("Mejorar playlist", () => {
  it("intercala 1 sugerencia cada 3 canciones, marcada", () => {
    const base = [t("1"), t("2"), t("3"), t("4"), t("5"), t("6"), t("7")];
    const out = enhanceInterleave(base, [t("r1"), t("r2"), t("r3")]);
    expect(out.map((x) => x.key)).toEqual(["1", "2", "3", "r1", "4", "5", "6", "r2", "7", "r3"]);
    expect(out[3]).toMatchObject({ isRecommended: true, recommendBadge: "Mejorada" });
    expect(enhanceCount(7)).toBe(3);
    expect(enhanceCount(500)).toBe(30);
  });

  it("recuerda el estado por playlist", () => {
    setEnhanced("p1", true);
    expect(isEnhanced("p1")).toBe(true);
    expect(isEnhanced("p2")).toBe(false);
    setEnhanced("p1", false);
    expect(isEnhanced("p1")).toBe(false);
  });
});

describe("filtro de contenido explícito", () => {
  it("se salta al reproducir (salvo la que tocaste) y se sincroniza", () => {
    const list = [t("1", { explicit: true }), t("2"), t("3", { explicit: true })];
    setAllowExplicit(false);
    const controls = readListeningControls();
    expect(isBlocked(controls, "p", list[0])).toBe(true);
    expect(playableQueue(list, 1, "p", controls).tracks.map((x) => x.key)).toEqual(["2"]);
    expect(playableQueue(list, 0, "p", controls).tracks.map((x) => x.key)).toEqual(["1", "2"]);
    expect(parseMusicSyncState({ ...EMPTY_MUSIC_SYNC_STATE, listeningControls: { updatedAt: 1, value: controls } })?.listeningControls.value.allowExplicit).toBe(false);
    setAllowExplicit(true);
    expect(isBlocked(readListeningControls(), "p", list[0])).toBe(false);
  });

  it("el servicio nativo también lo respeta", () => {
    const service = readFileSync("android/app/src/main/java/app/onda/music/OndaPlaybackService.java", "utf8");
    expect(service).toContain('controls.has("allowExplicit") && !controls.optBoolean("allowExplicit", true)');
  });
});

describe("Playlist con IA", () => {
  it("limpia duplicados, etiquetas y YouTube con el modo apagado", () => {
    const raw = [t("a", { isRecommended: true }), t("a"), t("b"), yt("y"), t("b-live", { title: "Song b (Live)", artists: [{ id: null, name: "Artist b" }] })];
    const out = cleanAiTracks(raw, false);
    expect(out.map((x) => x.key)).toEqual(["a", "b"]);
    expect(out[0].isRecommended).toBeUndefined();
    expect(cleanAiTracks(raw, true).map((x) => x.key)).toEqual(["a", "b", "y"]);
  });

  it("propone un nombre legible", () => {
    expect(aiPlaylistName("ponme reguetón viejo para entrenar, 40 canciones")).toBe("Reguetón viejo para entrenar");
    expect(aiPlaylistName("lo que sea", "Noche de perreo")).toBe("Noche de perreo");
  });
});

describe("Mixes de Inicio", () => {
  it("arma mixes de tus artistas, géneros, momentos y décadas con rotación diaria", () => {
    const shelves = homeMixShelves(["Bad Bunny", "Karol G", "Bad Bunny"], new Date("2026-12-12T12:00:00"));
    expect(shelves.artists.map((m) => m.title)).toEqual(["Mix de Bad Bunny", "Mix de Karol G"]);
    expect(shelves.genres.length).toBeGreaterThan(5);
    expect(shelves.decades.every((m) => m.prompt)).toBe(true);
    expect(rotate([1, 2, 3], 4)).toEqual([2, 3, 1]);
    expect(dayNumber(new Date("2026-12-12T23:00:00"))).toBe(dayNumber(new Date("2026-12-12T01:00:00")));
  });
});

describe("Explorar", () => {
  it("no repite lo ya escuchado, evita el mismo artista seguido y empieza en el gancho", () => {
    const same = (k: string) => t(k, { artists: [{ id: null, name: "Mismo" }] });
    const feed = buildExploreFeed([same("1"), same("2"), t("3"), t("known"), yt("y")], [], new Set(["known"]), false);
    expect(feed.map((x) => x.key)).toEqual(["1", "3", "2"]);
    expect(exploreHookMs(200_000)).toBe(70_000);
    expect(exploreHookMs(400_000)).toBe(75_000);
    expect(exploreHookMs(30_000)).toBe(0);
  });
});

describe("Tarjetas para compartir", () => {
  it("parte el texto en líneas y recorta con puntos suspensivos", () => {
    const measure = (s: string) => s.length * 10;
    expect(wrapText("uno dos tres cuatro", 80, measure)).toEqual(["uno dos", "tres", "cuatro"]);
    expect(wrapText("a b c d e f g h", 30, measure, 2)).toEqual(["a b", "c…"]);
  });

  it("toma el fragmento de letra desde la línea activa", () => {
    const lines = [{ words: "Hola" }, { words: "♪" }, { words: "Mundo" }, { words: "Mundo" }, { words: "Fin" }];
    expect(lyricExcerpt(lines, 0)).toEqual(["Hola", "Mundo", "Fin"]);
  });

  it("Android comparte la imagen como archivo", () => {
    const plugin = readFileSync("android/app/src/main/java/app/onda/music/OndaPlugin.java", "utf8");
    expect(plugin).toContain("public void shareImage(PluginCall call)");
    expect(plugin).toContain('setType("image/png")');
  });
});
