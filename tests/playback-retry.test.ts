import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(join(__dirname, "..", "android/app/src/main/java/app/onda/music/OndaPlaybackService.java"), "utf8");
const plugin = readFileSync(join(__dirname, "..", "android/app/src/main/java/app/onda/music/OndaPlugin.java"), "utf8");
const resolver = readFileSync(join(__dirname, "..", "android/app/src/main/java/app/onda/music/SongResolver.java"), "utf8");

describe("recuperación de reproducción nativa", () => {
  it("rehace una sola vez la resolución de una pista que falla antes de producir audio", () => {
    expect(source).toContain("(expired || startupPending) && !notFound && !ageRestricted && !blocked && item != null && !item.mediaId.equals(retriedKey)");
    // YouTube rechazando la red no se reintenta (no cambia en segundos): salta a una canción guardada.
    expect(source).toContain("boolean blocked = SongResolver.isProviderBlocked(error);");
    expect(source).toContain("if (blocked && skipToSavedSong(item == null ? null : item.mediaId)) return;");
    // Una canción que no está en YouTube no repite la búsqueda: se salta a la siguiente.
    expect(source).toContain("boolean notFound = AudioFailure.isNotFound(error);");
    expect(source).toContain("labAlarmSkipFailed(notFound, ageRestricted, item == null ? null : item.mediaId)");
    expect(source).toContain("resolver.forget(item.mediaId)");
    expect(source).toContain("retriedKey = item.mediaId");
    expect(source).toContain("player.prepare();");
  });

  it("si falla el archivo local, reintenta una vez con streaming en ambos decks", () => {
    expect(source).toContain("bypassOfflineKeys.contains(key)");
    expect(source).toContain('"offline".equals(context.resolutionPaths.get(failedItem.mediaId))');
    expect(source).toContain('context.metrics.retry(failedItem.mediaId, "offline-file")');
    expect(source).toContain('context.metrics.retry(item.mediaId, "offline-file")');
    expect(resolver).toContain("resolveSourceWithStatus(String key, boolean requireVerified, boolean bypassOffline)");
  });

  it("conserva el crossfade sincronizado ante pérdida transitoria de foco o rebuffer", () => {
    expect(source).toContain("PLAY_WHEN_READY_CHANGE_REASON_AUDIO_FOCUS_LOSS");
    expect(source).toContain("pauseCrossfadeForStall();");
    expect(source).toContain("resumeCrossfadeAfterStall();");
    expect(source).toContain("MixCurves.mediaProgress(fadeFromPositionMs, player.getCurrentPosition(), fadeDurationMs)");
    expect(source).toContain("crossfadePausedForStall");
    expect(source).toContain("MixCurves.peakNormalization(gainOut, gainIn)");
    expect(source).toContain("applyFadeGains(gainOut, gainIn, volume)");
    expect(source).toContain("CrossfadeGainAudioProcessor crossfadeGain");
  });

  it("keeps music running under Livi's TTS, restores focus handling, and respects manual pause", () => {
    const resume = source.slice(source.indexOf("private void clearLiviSpeechResume()"), source.indexOf("JSObject snapshot(boolean includeQueue)"));
    expect(resume).toContain("resumeAfterLiviSpeech");
    expect(resume).toContain("target.play()");
    expect(resume).toContain("liviSpeechActiveCount == 0");
    expect(resume).toContain("setLiviAudioFocusHandlingDisabled(true)");
    expect(resume).toContain("setLiviAudioFocusHandlingDisabled(false)");
    expect(resume).toContain("player.setAudioAttributes(attributes, !disabled)");
    expect(resume).toContain("if (!resumeAfterLiviSpeech) return;");
    expect(source).toContain("reason != Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_FOCUS_LOSS && resumeAfterLiviSpeech");
    expect(source).toContain('case "pause": clearLiviSpeechResume(); player.pause(); break;');
    expect(source).toContain("if (!play) clearLiviSpeechResume();");
  });

  it("aplica el fundido de Wrapped como ganancia temporal sin cambiar el volumen guardado", () => {
    expect(source).toContain("private float transientGain = 1.0f;");
    expect(source).toContain("void setTransientGain(double gain)");
    expect(source).toContain("double adjusted = userVolume * transientGain");
    const gainMethod = source.slice(source.indexOf("void setTransientGain(double gain)"), source.indexOf("void setPlaybackParameters(double speedValue", source.indexOf("void setTransientGain(double gain)")));
    expect(gainMethod).toContain("applyVolumes();");
    expect(gainMethod).not.toContain("save(");
    expect(plugin).toContain("public void setTransientGain(PluginCall call)");
    expect(plugin).toContain('current.setTransientGain(call.getDouble("gain", 1.0));');
  });

  it("prepara la cola completa antes del fundido y evita mutar el timeline al terminarlo", () => {
    expect(source).toContain("secondary.setMediaItems(preloadItems, next, 0)");
    const finish = source.slice(source.indexOf("private void finishCrossfade()"), source.indexOf("void cancelCrossfade()"));
    expect(finish).not.toContain("addMediaItems");
  });

  it("si la canción vieja termina antes de tiempo, completa el fundido en vez de reiniciar la entrante", () => {
    const transition = source.slice(source.indexOf("public void onMediaItemTransition"), source.indexOf("public void onPlaybackStateChanged"));
    const finishEarly = transition.indexOf("finishCrossfade();");
    expect(transition).toContain("crossfading && reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO");
    expect(transition).toContain("result.getCurrentMediaItemIndex() == preloadIndex");
    expect(finishEarly).toBeGreaterThan(-1);
    expect(finishEarly).toBeLessThan(transition.indexOf("cancelCrossfade();"));
    expect(source).toContain("fadeDurationMs = Math.max(1, remaining - CROSSFADE_END_MARGIN_MS)");
    const finish = source.slice(source.indexOf("private void finishCrossfade()"), source.indexOf("void cancelCrossfade()"));
    expect(finish).toContain("rememberAutoRecent();");
    expect(finish).toContain("updateMediaButtonPreferences();");
  });
});
