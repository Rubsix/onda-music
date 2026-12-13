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
  it("reserva el slot de avance con una acción propia, independiente del repeat mode", () => {
    expect(service).toContain('ACTION_NOTIFICATION_NEXT = "app.onda.music.NOTIFICATION_NEXT"');
    expect(service).toContain(".add(COMMAND_NOTIFICATION_NEXT)");
    expect(buttonPreferences).toMatch(/new CommandButton\.Builder\(CommandButton\.ICON_NEXT\)[\s\S]*?setSessionCommand\(COMMAND_NOTIFICATION_NEXT\)[\s\S]*?setSlots\(new int\[\] \{ CommandButton\.SLOT_FORWARD \}\)/);
    expect(buttonPreferences).toContain("Arrays.asList(shuffle, repeat, next, like)");
  });

  it("despacha la acción visible por la misma lógica Siguiente del reproductor", () => {
    expect(service).toMatch(/ACTION_NOTIFICATION_NEXT\.equals\(command\.customAction\)\)\s*\{\s*control\("next", 0, ""\);/);
    expect(service).toContain('case "next": if (player.hasNextMediaItem()) player.seekToNextMediaItem(); else maybeRadio(); break;');
  });
});
