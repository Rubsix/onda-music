import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const pluginJava = readFileSync(join(ROOT, "android/app/src/main/java/app/onda/music/OndaPlugin.java"), "utf8");
const ttsJava = readFileSync(join(ROOT, "android/app/src/main/java/app/onda/music/LiviNativeTts.java"), "utf8");
const nativeTs = readFileSync(join(ROOT, "src/lib/native.ts"), "utf8");
const djLivi = readFileSync(join(ROOT, "src/components/DjLivi.tsx"), "utf8");

describe("Voz del DJ que nunca se queda muda", () => {
  it("el plugin nativo expone speakLivi con la síntesis del sistema", () => {
    expect(pluginJava, "el puente nativo debe exponer speakLivi").toContain("public void speakLivi(");
    expect(pluginJava).toContain("new LiviNativeTts(getContext())");
    expect(pluginJava, "el ciclo de vida libera el motor TTS").toContain("liviTts.destroy()");
  });

  it("la voz nativa respeta el acento de cada preset y resuelve al terminar", () => {
    expect(ttsJava).toContain('Locale.forLanguageTag("es-CO")');
    expect(ttsJava).toContain('Locale.forLanguageTag("es-MX")');
    expect(ttsJava).toContain('Locale.forLanguageTag("es-AR")');
    expect(ttsJava).toContain('Locale.forLanguageTag("es-ES")');
    expect(ttsJava).toContain("tts.setSpeechRate(1.0f)");
    expect(ttsJava).toContain("tts.setPitch(1.02f)");
    expect(ttsJava).toContain("UtteranceProgressListener");
  });

  it("el puente TypeScript declara TTS y reproducción neural nativa", () => {
    expect(nativeTs).toContain("speakLivi(options: { text: string; voice?: string }): Promise<void>;");
    expect(nativeTs).toContain("playLiviNeuralAudio(options: { base64: string }): Promise<void>;");
  });

  it("el reconocedor Android solicita permiso de micrófono y devuelve texto o cancelación", () => {
    expect(pluginJava).toContain('alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO }');
    expect(pluginJava).toContain('requestPermissionForAlias("microphone", call, "microphonePermissionResult")');
    expect(pluginJava).toContain("RecognizerIntent.ACTION_RECOGNIZE_SPEECH");
    expect(pluginJava).toContain("RecognizerIntent.LANGUAGE_MODEL_FREE_FORM");
    expect(pluginJava).toContain("voiceRecognitionResult(PluginCall call, ActivityResult result)");
    expect(nativeTs).toContain("recognizeSpeech(options: { language?: string }): Promise<{ transcript: string; cancelled: boolean }>");
  });

  it("la voz neural tiene prioridad y limpia la preferencia nativa heredada", () => {
    expect(djLivi.indexOf('apiFetch("/api/dj/tts"'), "la voz neural sigue primero").toBeGreaterThan(-1);
    expect(djLivi).toContain("Onda.speakLivi({ text, voice })");
    expect(djLivi).toContain("new SpeechSynthesisUtterance(text.slice(0, 520))");
    const neuralAttempt = djLivi.indexOf("const neuralOk = await playLiviNeural(clean, voice, mySeq);");
    const nativeFallback = djLivi.indexOf(
      "const nativeSpoken = await speakLiviNative(clean, voice, undefined, mySeq);",
      neuralAttempt,
    );
    expect(neuralAttempt, "la voz neural intenta primero el servidor").toBeGreaterThan(djLivi.indexOf('apiFetch("/api/dj/tts"'));
    expect(nativeFallback, "el respaldo nativo va después del intento neural").toBeGreaterThan(neuralAttempt);
    expect(djLivi, "el fallback heredado se borra cuando vuelve la neural").toContain("clearLegacyDjEnginePreference");
    expect(djLivi, "un fallback nativo anterior no debe saltarse el intento neural").not.toContain('getSavedDjEngine() === "native"');
    expect(djLivi).toContain("Onda.playLiviNeuralAudio({ base64 })");
    expect(pluginJava).toContain("new MediaPlayer()");
    expect(pluginJava).toContain("service.setLiviSpeechActive(true)");
  });

  it("un audio que no reproduce no silencia: cae al siguiente respaldo", () => {
    expect(djLivi).toContain("activeAudio.onerror = () => finish(false)");
    expect(djLivi).toContain("playAttempt.catch(() => finish(false))");
    expect(djLivi, "WebViews viejos sin promesa de play() también están cubiertos").toContain('typeof playAttempt.catch === "function"');
  });

  it("los fallos de voz avisan al usuario una vez por sesión", () => {
    expect(djLivi).toContain("setLiviSpeechIssueNotifier");
    expect(djLivi).toContain("(message) => flash(message)");
    expect(djLivi).toContain("liviIssueNotified");
  });

  it("«Probar voz» avisa al instante y cada paso tiene plazo (la prueba nunca se cuelga)", () => {
    expect(djLivi).toContain("runLiviVoiceSelfTest");
    expect(djLivi).toContain("Probar voz");
    expect(djLivi).toContain("🔊 Probando voz: suena un tono");
    expect(djLivi, "el tono confirma si el WebView suena").toContain("playTestTone");
    expect(djLivi).toContain("withTimeout");
    expect(djLivi).toContain("voice, 8_000");
    expect(djLivi).toContain('` HTTP ${neuralHttp}`');
    expect(djLivi).toContain("La neural no responde; usaré la voz del sistema de momento");
  });

  it("la voz del sistema tiene plazo si el motor TTS del móvil no responde", () => {
    expect(djLivi).toContain("Math.min(30_000, 6_000 + text.length * 60)");
    expect(djLivi).toContain("withTimeout(Onda.speakLivi({ text, voice }).then(() => true, () => false), ms, false)");
    expect(djLivi).toContain("function withTimeout<T>");
  });

  it("la neural también tiene plazo en el uso diario (cuelga → respaldo a tiempo)", () => {
    expect(djLivi).toContain("NEURAL_FETCH_TIMEOUT_MS = 10_000");
    const ttsRoute = readFileSync(join(ROOT, "src/app/api/dj/tts/route.ts"), "utf8");
    expect(ttsRoute, "el endpoint usa la síntesis neural actual").toContain("synthesizeLiviSpeech");
    const ttsLibrary = readFileSync(join(ROOT, "src/lib/dj-tts.ts"), "utf8");
    expect(ttsLibrary, "la síntesis tiene plazo duro").toContain("HARD_DEADLINE_MS = 20_000");
    expect(ttsLibrary, "un timeout durante el primer intento no duplica el plazo").toContain("const deadline = Date.now() + HARD_DEADLINE_MS");
  });
});
