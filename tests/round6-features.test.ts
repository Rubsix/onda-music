// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { formatBytes, cacheSongsHint, AUDIO_CACHE_MIN_MB, AUDIO_CACHE_MAX_MB } from "@/components/AudioCacheSettings";
import { countPlays, getDjHostMode, insertAfterCurrent, isDjContext, nowPlayingLine, removeArtistFromUpcoming, setDjHostMode, shouldAnnounce } from "@/lib/dj-live";
import { LIVI_VOICE_PRESETS, resolveLiviVoice } from "@/lib/dj-tts";
import { compactTrack, LISTENING_LOG_LIMIT, mergeListeningLog, missingFromLog } from "@/lib/listening-log";
import type { ListeningEntry } from "@/lib/listening-history";
import { getToneShaping, isNeutralTone, normalizeTone, NEUTRAL_TONE, resetToneShapingForTests, setToneShaping, TONE_PRESETS, tonePresetOf, widthMatrix } from "@/lib/tone-shaping";
import type { Track } from "@/lib/types";

const t = (key: string, artist = `Artist ${key}`): Track => ({
  key, spotifyId: key, uri: `spotify:track:${key}`, title: `Song ${key}`, artists: [{ id: null, name: artist }],
  album: { id: "al", name: "Album" }, image: "img", durationMs: 1, explicit: false,
});
const e = (id: string, playedAt: number, key = id): ListeningEntry => ({ id, playedAt, track: t(key) });

beforeEach(() => localStorage.clear());

describe("Voces de DJ Livi", () => {
  it("incluye las voces Multilingual y la app ofrece las mismas que el servidor", () => {
    for (const id of ["ava", "emma", "andrew", "brian", "thalita"]) expect(LIVI_VOICE_PRESETS[id]?.voice).toMatch(/MultilingualNeural$/);
    expect(resolveLiviVoice("andrew").voice).toBe("en-US-AndrewMultilingualNeural");
    const client = readFileSync("src/components/DjLivi.tsx", "utf8");
    for (const id of Object.keys(LIVI_VOICE_PRESETS)) expect(client).toContain(`{ id: "${id}", label:`);
  });
});

describe("Caché de canciones", () => {
  it("formatea tamaños y la barra usa el mismo rango (0–10.000 MB) que el motor nativo", () => {
    expect(formatBytes(0)).toBe("0 MB");
    expect(formatBytes(300 * 1024 ** 2)).toBe("300 MB");
    expect(formatBytes(1024 ** 3)).toBe("1 GB");
    expect(formatBytes(1.5 * 1024 ** 3)).toBe("1.5 GB");
    const java = readFileSync("android/app/src/main/java/app/onda/music/AudioCache.java", "utf8");
    expect(java).toContain(`MIN_LIMIT_MB = ${AUDIO_CACHE_MIN_MB};`);
    expect(java).toContain(`MAX_LIMIT_MB = ${AUDIO_CACHE_MAX_MB};`);
    expect(cacheSongsHint(0)).toContain("apagada");
    expect(cacheSongsHint(4000)).toContain("1");
  });

  it("el reproductor lee lo guardado sin red y registra la clave en las métricas", () => {
    const service = readFileSync("android/app/src/main/java/app/onda/music/OndaPlaybackService.java", "utf8");
    expect(service).toContain("AudioCache.completeKey(OndaPlaybackService.this, key)");
    expect(service).toContain("context.metrics.aliasRequest(cacheKey)");
    expect(service).toContain("new SelectiveCacheDataSource(plain.createDataSource(), cached.createDataSource(), context.metrics::mark)");
  });
});

describe("Estadísticas ampliadas", () => {
  it("une registro y reciente sin duplicar, respeta lo borrado y ordena por fecha", () => {
    const merged = mergeListeningLog([e("a", 1), e("b", 2), e("c", 3)], [e("c", 3), e("d", 4)], { deletedIds: ["b"], clearedAt: 0 });
    expect(merged.map((x) => x.id)).toEqual(["d", "c", "a"]);
    const cleared = mergeListeningLog([e("a", 1), e("b", 5)], [], { deletedIds: [], clearedAt: 3 });
    expect(cleared.map((x) => x.id)).toEqual(["b"]);
    expect(mergeListeningLog([e("a", 1), e("b", 2), e("c", 3)], [], { deletedIds: [], clearedAt: 0 }, 2).map((x) => x.id)).toEqual(["c", "b"]);
    expect(LISTENING_LOG_LIMIT).toBe(50_000);
  });

  it("detecta lo que falta y guarda canciones ligeras sin marcas de reproducción", () => {
    expect(missingFromLog([e("a", 1)], [e("a", 1), e("b", 2)]).map((x) => x.id)).toEqual(["b"]);
    const lite = compactTrack({ ...t("x"), isRecommended: true, recommendBadge: "DJ Livi", themeTag: "Noche", videoId: "abcdefghijk" });
    expect(lite).toEqual({ ...t("x"), videoId: "abcdefghijk" });
  });

  it("las estadísticas del perfil usan el historial ampliado", () => {
    const taste = readFileSync("src/components/views/TasteView.tsx", "utf8");
    expect(taste).toContain("<ListeningStatsPanel entries={statsHistory} />");
    expect(readFileSync("src/lib/listening-history.ts", "utf8")).toContain("logListeningEntries(scopeId(), [entry]);");
  });
});

describe("Carácter del sonido", () => {
  beforeEach(() => resetToneShapingForTests());

  it("limita y redondea los valores", () => {
    expect(normalizeTone({ bassDb: 50, presenceDb: -3, width: 9, balance: -4, leveler: true })).toEqual({ bassDb: 10, presenceDb: 0, width: 2, balance: -1, leveler: true, trebleDb: 0, vocalCut: 0 });
    expect(normalizeTone(null)).toEqual(NEUTRAL_TONE);
    expect(isNeutralTone(NEUTRAL_TONE)).toBe(true);
  });

  it("guarda el ajuste y reconoce los estilos", () => {
    const night = TONE_PRESETS.find((p) => p.id === "night")!;
    setToneShaping(night.tone);
    expect(tonePresetOf(getToneShaping())).toBe("night");
    resetToneShapingForTests();
    expect(getToneShaping().leveler).toBe(true); // se recupera de localStorage
    setToneShaping({ bassDb: 3.3 });
    expect(getToneShaping().bassDb).toBe(3.5);
    expect(tonePresetOf(getToneShaping())).toBeNull();
  });

  it("la matriz estéreo va de mono a extra ancho", () => {
    expect(widthMatrix(0)).toEqual({ direct: 0.5, cross: 0.5 });
    expect(widthMatrix(1)).toEqual({ direct: 1, cross: 0 });
    expect(widthMatrix(2)).toEqual({ direct: 1.5, cross: -0.5 });
  });
});

describe("DJ Livi en vivo", () => {
  it("detecta sesiones de DJ y decide cuándo presentar", () => {
    expect(isDjContext("djlivi:session")).toBe(true);
    expect(isDjContext("playlist:x")).toBe(false);
    expect(getDjHostMode()).toBe("sometimes");
    expect([1, 2, 3, 6].map((i) => shouldAnnounce("sometimes", i))).toEqual([false, false, true, true]);
    expect(shouldAnnounce("always", 1)).toBe(true);
    expect(shouldAnnounce("always", 0)).toBe(false);
    setDjHostMode("off");
    expect(getDjHostMode()).toBe("off");
    expect(shouldAnnounce("off", 3)).toBe(false);
  });

  it("«No es mi vibra» solo quita lo que viene de ese artista", () => {
    const queue = [t("1", "A"), t("2", "B"), t("3", "B"), t("4", "C"), t("5", "b ")];
    const { queue: next, removed } = removeArtistFromUpcoming(queue, 1, "B");
    expect(next.map((x) => x.key)).toEqual(["1", "2", "4"]);
    expect(removed).toBe(2);
  });

  it("«Más como esta» mete hasta 4 justo después de la actual sin repetir", () => {
    const queue = [t("1"), t("2"), t("3")];
    const { queue: next, added } = insertAfterCurrent(queue, 0, [t("3"), t("9"), t("8"), t("9")]);
    expect(next.map((x) => x.key)).toEqual(["1", "9", "8", "2", "3"]);
    expect(added[0].recommendBadge).toBe("DJ Livi");
  });

  it("«¿Qué suena?» usa tu historial", () => {
    expect(countPlays([{ track: { key: "a" } }, { track: { key: "a" } }, { track: { key: "b" } }], "a")).toBe(2);
    expect(nowPlayingLine(t("a", "Bad Bunny"), 0)).toBe("Esto es Song a, de Bad Bunny. Es la primera vez que la escuchas, ¡estreno!");
    expect(nowPlayingLine(t("a", "Bad Bunny"), 5)).toContain("5 veces");
  });

  it("el locutor respeta el modo elegido", () => {
    expect(readFileSync("src/components/LiviAnnouncer.tsx", "utf8")).toContain("shouldAnnounce(getDjHostMode(), idx)");
  });
});
