import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const service = readFileSync(
  join(process.cwd(), "android/app/src/main/java/app/onda/music/OndaPlaybackService.java"),
  "utf8",
);
const buttonPreferencesStart = service.indexOf("private List<CommandButton> notificationButtonPreferences()");
const buttonPreferencesEnd = service.indexOf("private void updateMediaButtonPreferences()", buttonPreferencesStart);
const buttonPreferences = service.slice(buttonPreferencesStart, buttonPreferencesEnd);

describe("siguiente siempre visible en los controles multimedia nativos", () => {
  it("anterior y siguiente nativos siempre disponibles: los botones no se mueven con o sin internet", () => {
    const wrapper = readFileSync(join(process.cwd(), "android/app/src/main/java/app/onda/music/CarSessionPlayer.java"), "utf8");
    expect(wrapper).toMatch(/ALWAYS_AVAILABLE = \{\s*COMMAND_SEEK_TO_NEXT, COMMAND_SEEK_TO_NEXT_MEDIA_ITEM,\s*COMMAND_SEEK_TO_PREVIOUS, COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM,/);
    expect(wrapper).toContain("@Override public void seekToNext() { hooks.next(); }");
    expect(wrapper).toContain("@Override public void seekToPrevious() { hooks.previous(); }");
    expect(service).toContain("new MediaLibrarySession.Builder(this, sessionPlayer, callback)");
    expect(service).toContain("session.setPlayer(sessionPlayer);");
    // Mismo conjunto y orden de acciones extra siempre; solo cambian los iconos.
    expect(buttonPreferences).toContain("Arrays.asList(shuffle, repeat, like, lyrics)");
    expect(buttonPreferences).not.toMatch(/if \(.*\) return/);
  });

  it("despacha la acción visible por la misma lógica Siguiente del reproductor", () => {
    expect(service).toMatch(/ACTION_NOTIFICATION_NEXT\.equals\(command\.customAction\)\)\s*\{\s*control\("next", 0, ""\);/);
    expect(service).toContain('@Override public void next() { try { control("next", 0, ""); }');
    expect(service).toContain('@Override public void previous() { try { control("previous", 0, ""); }');
    expect(service).toContain('case "next": if (player.hasNextMediaItem()) player.seekToNextMediaItem(); else maybeRadio(); break;');
  });
});
