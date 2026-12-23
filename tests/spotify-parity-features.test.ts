import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { isJamResumeSettling } from "../src/lib/jam-playback-sync";
import {
  isHiddenIn, isSnoozed, isTasteExcluded, playableQueue, readListeningControls, setHiddenIn, setTasteExcluded, snoozeTrack, unsnoozeTrack,
} from "../src/lib/listening-controls";
import { isUntrackedPlaybackContext } from "../src/lib/playback-context";
import { MAX_PINS, arrangeLibrary, createFolder, moveToFolder, readLibraryOrganization, togglePin } from "../src/lib/library-organization";
import { daySlot, daylistTitle, interleaveDaylist, nextSlotChange, slotFavorites } from "../src/lib/daylist";
import { classifySwipe } from "../src/hooks/useSwipeGestures";
import { PULL_THRESHOLD, pullDistance } from "../src/components/PullToRefresh";
import type { Track } from "../src/lib/types";

const read = (rel: string) => readFileSync(join(__dirname, "..", rel), "utf8");
const t = (key: string, artist = "A"): Track => ({
  key, spotifyId: key, uri: null, title: `Canción ${key}`, artists: [{ id: null, name: artist }],
  album: null, image: null, durationMs: 1, explicit: false,
});

beforeEach(() => localStorage.clear());

describe("Jam en segundo plano", () => {
  it("el invitado nativo no corrige mientras carga y espera entre saltos", () => {
    const service = read("android/app/src/main/java/app/onda/music/OndaPlaybackService.java");
    expect(service).toContain("JamSync.plan(");
    const sync = read("android/app/src/main/java/app/onda/music/JamSync.java");
    expect(sync).toContain("if (!ready) return false;");
    expect(sync).toContain("if (!ready || paused) return 1;");
    expect(service).toContain('if (jamGuestCode != null && contextId != null && contextId.startsWith("jam:")) return;');
  });
  it("al volver al frente se espera el estado real antes de sincronizar", () => {
    expect(isJamResumeSettling(0, 5_000)).toBe(false);
    expect(isJamResumeSettling(1_000, 2_000)).toBe(true);
    expect(isJamResumeSettling(1_000, 4_000)).toBe(false);
  });
});

describe("Ocultar, posponer y excluir del perfil de gustos", () => {
  it("oculta por playlist y pospone 30 días", () => {
    setHiddenIn("pl1", t("a"), true);
    snoozeTrack(t("b"), 30, 1_000);
    const c = readListeningControls();
    expect(isHiddenIn(c, "pl1", "a")).toBe(true);
    expect(isHiddenIn(c, "pl2", "a")).toBe(false);
    expect(isSnoozed(c, "b", 2_000)).toBe(true);
    expect(isSnoozed(c, "b", 1_000 + 31 * 86_400_000)).toBe(false);
    unsnoozeTrack("b");
    expect(isSnoozed(readListeningControls(), "b", 2_000)).toBe(false);
  });
  it("la cola salta ocultas y pospuestas pero respeta la canción tocada", () => {
    setHiddenIn("pl1", t("b"), true);
    snoozeTrack(t("d"), 30, Date.now());
    const list = [t("a"), t("b"), t("c"), t("d")];
    const q = playableQueue(list, 0, "pl1", readListeningControls());
    expect(q.tracks.map((x) => x.key)).toEqual(["a", "c"]);
    const chosen = playableQueue(list, 1, "pl1", readListeningControls());
    expect(chosen.tracks[chosen.index]!.key).toBe("b");
  });
  it("una playlist excluida no cuenta para gustos ni Wrapped", () => {
    setTasteExcluded("plX", true);
    expect(isTasteExcluded("plX")).toBe(true);
    expect(isUntrackedPlaybackContext("plX")).toBe(true);
    setTasteExcluded("plX", false);
    expect(isUntrackedPlaybackContext("plX")).toBe(false);
  });
  it("el servicio nativo salta lo oculto también en segundo plano", () => {
    const service = read("android/app/src/main/java/app/onda/music/OndaPlaybackService.java");
    expect(service).toContain("static boolean shouldSkipTrack(");
    expect(service).toContain("shouldSkipTrack(listeningControls, contextId, itemKey, isExplicitInQueue(itemKey), System.currentTimeMillis())");
  });
});

describe("Biblioteca: fijar y carpetas", () => {
  it(`fija hasta ${MAX_PINS} y ordena fijados, carpetas y el resto`, () => {
    for (const id of ["1", "2", "3", "4"]) expect(togglePin(id)).toBe(true);
    expect(togglePin("5")).toBe(false);
    togglePin("4");
    const folder = createFolder("Fiesta", "6");
    moveToFolder("7", folder);
    const items = ["1", "2", "3", "5", "6", "7", "8"].map((id) => ({ id }));
    const arranged = arrangeLibrary(items, readLibraryOrganization());
    expect(arranged.pinned.map((x) => x.id)).toEqual(["3", "2", "1"]);
    expect(arranged.folders[0]!.items.map((x) => x.id)).toEqual(["6", "7"]);
    expect(arranged.loose.map((x) => x.id)).toEqual(["5", "8"]);
  });
});

describe("Daylist", () => {
  it("nombra la franja y sabe cuándo cambia", () => {
    const monday9pm = new Date(2026, 11, 14, 21, 30);
    expect(daylistTitle(daySlot(monday9pm), "Feid")).toBe("lunes por la noche · nocturno con Feid");
    expect(nextSlotChange(monday9pm).getDate()).toBe(15);
    expect(nextSlotChange(new Date(2026, 11, 14, 10, 0)).getHours()).toBe(12);
  });
  it("usa lo que escuchas a esta hora y mezcla 2:1 con descubrimientos", () => {
    const now = new Date(2026, 11, 14, 22, 0);
    const at = (h: number) => new Date(2026, 11, 10, h, 0).getTime();
    const history = [
      { id: "1", track: t("noche1", "Feid"), playedAt: at(22) },
      { id: "2", track: t("noche1", "Feid"), playedAt: at(23) },
      { id: "3", track: t("dia", "Otro"), playedAt: at(10) },
    ];
    const fav = slotFavorites(history, now);
    expect(fav.tracks.map((x) => x.key)).toEqual(["noche1"]);
    expect(fav.artists[0]).toBe("Feid");
    const mix = interleaveDaylist([t("f1"), t("f2"), t("f3")], [t("d1"), t("f1")]);
    expect(mix.map((x) => x.key)).toEqual(["f1", "f2", "d1", "f3"]);
  });
});

describe("Gestos", () => {
  it("clasifica deslizamientos, toques y tirones", () => {
    expect(classifySwipe(-90, 5, 400)).toBe("left");
    expect(classifySwipe(45, 3, 150)).toBe("right");
    expect(classifySwipe(4, 120, 400)).toBe("down");
    expect(classifySwipe(3, 3, 100)).toBe("tap");
    expect(classifySwipe(30, 30, 400)).toBeNull();
    expect(pullDistance(-20)).toBe(0);
    expect(pullDistance(400)).toBe(120);
    expect(pullDistance(160)).toBeGreaterThanOrEqual(PULL_THRESHOLD);
  });
});
