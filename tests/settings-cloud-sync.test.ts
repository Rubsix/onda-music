// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  EMPTY_MUSIC_SYNC_STATE,
  mergeMusicSyncStates,
  parseMusicSyncState,
  type MusicSyncState,
} from "@/lib/music-sync-contract";
import {
  applySyncedListeningControls,
  getListeningControlsSync,
  readListeningControls,
  setHiddenIn,
} from "@/lib/listening-controls";
import { applySyncedLibraryOrganization, getLibraryOrganizationSync, togglePin } from "@/lib/library-organization";
import { applySyncedMixConfig, getMixConfigSync, readMixConfig, setDjMixEnabled } from "@/lib/transitions";
import { addMusicDataChangedListener } from "@/lib/music-data-events";

const state = (patch: Partial<MusicSyncState>): MusicSyncState => ({ ...EMPTY_MUSIC_SYNC_STATE, ...patch });
const controls = (hidden: Record<string, string[]>) => ({ hidden, snoozed: {}, tasteExcluded: [] });

describe("sincronización de ajustes en la nube", () => {
  beforeEach(() => localStorage.clear());

  it("acepta copias antiguas sin las secciones nuevas", () => {
    const { listeningControls: _a, libraryOrganization: _b, mixConfig: _c, ...legacy } = EMPTY_MUSIC_SYNC_STATE;
    const parsed = parseMusicSyncState(legacy);
    expect(parsed?.listeningControls.updatedAt).toBe(0);
    expect(parsed?.libraryOrganization.value.pins).toEqual([]);
    expect(parsed?.mixConfig.value.dj?.enabled).toBe(true);
  });

  it("rechaza secciones con formato inválido", () => {
    expect(parseMusicSyncState({ ...EMPTY_MUSIC_SYNC_STATE, listeningControls: { updatedAt: 1, value: { hidden: [] } } })).toBeNull();
    expect(parseMusicSyncState({ ...EMPTY_MUSIC_SYNC_STATE, libraryOrganization: { updatedAt: 1, value: { pins: ["a", "b", "c", "d", "e"], folders: [] } } })).toBeNull();
    expect(parseMusicSyncState({
      ...EMPTY_MUSIC_SYNC_STATE,
      mixConfig: { updatedAt: 1, value: { playlists: { p: { enabled: true, transitions: { "a>b": { preset: "auto" } } } } } },
    })).toBeNull();
  });

  it("gana la sección más reciente y, en empate, la que tiene datos", () => {
    const merged = mergeMusicSyncStates(
      state({ listeningControls: { updatedAt: 5, value: controls({ p: ["old"] }) } }),
      state({ listeningControls: { updatedAt: 9, value: controls({ p: ["new"] }) } }),
    );
    expect(merged.listeningControls.value.hidden.p).toEqual(["new"]);
    const older = mergeMusicSyncStates(
      state({ libraryOrganization: { updatedAt: 9, value: { pins: ["pl:x"], folders: [] } } }),
      state({ libraryOrganization: { updatedAt: 5, value: { pins: [], folders: [] } } }),
    );
    expect(older.libraryOrganization.value.pins).toEqual(["pl:x"]);
    const tie = mergeMusicSyncStates(
      state({ libraryOrganization: { updatedAt: 0, value: { pins: ["pl:x"], folders: [] } } }),
      state({}),
    );
    expect(tie.libraryOrganization.value.pins).toEqual(["pl:x"]);
  });

  it("los cambios locales llevan fecha y avisan para sincronizar", () => {
    let announced = 0;
    const stop = addMusicDataChangedListener(() => { announced += 1; });
    setHiddenIn("pl1", { key: "t1" }, true);
    togglePin("pl:pl1");
    setDjMixEnabled(false);
    stop();
    expect(announced).toBe(3);
    expect(getListeningControlsSync().updatedAt).toBeGreaterThan(0);
    expect(getLibraryOrganizationSync().value.pins).toEqual(["pl:pl1"]);
    expect(getMixConfigSync().value.dj?.enabled).toBe(false);
  });

  it("aplica la nube solo si es más reciente que lo local", () => {
    setHiddenIn("pl1", { key: "local" }, true);
    const localAt = getListeningControlsSync().updatedAt;
    expect(applySyncedListeningControls({ updatedAt: localAt - 1, value: controls({ pl1: ["stale"] }) })).toBe(false);
    expect(readListeningControls().hidden.pl1).toEqual(["local"]);
    expect(applySyncedListeningControls({ updatedAt: localAt + 1, value: controls({ pl1: ["remote"] }) })).toBe(true);
    expect(readListeningControls().hidden.pl1).toEqual(["remote"]);
    expect(getListeningControlsSync().updatedAt).toBe(localAt + 1);

    expect(applySyncedLibraryOrganization({ updatedAt: 10, value: { pins: [], folders: [{ id: "folder_a", name: "Gym", items: ["pl:1"] }] } })).toBe(true);
    expect(getLibraryOrganizationSync().value.folders[0].name).toBe("Gym");

    expect(applySyncedMixConfig({ updatedAt: 10, value: { playlists: { p: { enabled: true, transitions: {} } }, dj: { enabled: false } } })).toBe(true);
    expect(readMixConfig().playlists.p.enabled).toBe(true);
  });

  it("el estado completo de un dispositivo pasa la validación del servidor", () => {
    setHiddenIn("pl1", { key: "t1" }, true);
    togglePin("pl:pl1");
    setDjMixEnabled(false);
    const full = state({
      listeningControls: getListeningControlsSync(),
      libraryOrganization: getLibraryOrganizationSync(),
      mixConfig: getMixConfigSync(),
    });
    expect(parseMusicSyncState(JSON.parse(JSON.stringify(full)))).not.toBeNull();
  });
});
