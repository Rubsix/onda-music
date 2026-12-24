"use client";

import AudioCacheSettings from "@/components/AudioCacheSettings";
import { useState } from "react";
import { AlarmClockOff, Check, Clapperboard, DownloadCloud, Languages, MessageCircle, Music2, Sparkles, X } from "lucide-react";
import { setTranslatedLyricsOn, useTranslatedLyricsOn } from "@/lib/lyrics-below";
import { useLabFeature } from "@/lib/lab/flags";
import { setAnimatedBackdrop, useAnimatedBackdrop } from "@/lib/np-backdrop";
import { DATA_SAVER_OPTIONS, setDataSaver, useDataSaver } from "@/lib/data-saver";
import { privateSessionEndsAt, setPrivateSession, usePrivateSession } from "@/lib/private-session";
import { allowsExplicit, setAllowExplicit, unsnoozeTrack, useListeningControls } from "@/lib/listening-controls";
import { getAutoUpdate, setAutoUpdate } from "@/components/MobileUpdatePrompt";
import { isAndroid } from "@/lib/native";
import { chatAlertsEnabled, setChatAlertsEnabled } from "@/lib/social-client";
import {
  WEEKLY_OFFLINE_COUNT_STEP,
  WEEKLY_OFFLINE_MAX_COUNT,
  WEEKLY_OFFLINE_MIN_COUNT,
  getWeeklyOfflineAutoDownload,
  getWeeklyOfflineSettings,
  saveWeeklyOfflineSettings,
  setWeeklyOfflineAutoDownload,
} from "@/lib/offline-weekly";
import { setMotionPreference, useMotionPreference, type MotionPreference } from "@/lib/motion-preference";
import { setYouTubeMode, useYouTubeMode } from "@/lib/youtube-mode";

const MOTION_OPTIONS: { value: MotionPreference; label: string }[] = [
  { value: "system", label: "Sistema" },
  { value: "full", label: "Activadas" },
  { value: "reduced", label: "Reducidas" },
];

export default function SettingsView({ onStartTutorial }: { onStartTutorial?: () => void }) {
  const translatedLyricsAvailable = useLabFeature("translated-lyrics");
  const lyricsBelowOn = useTranslatedLyricsOn();
  const youtubeMode = useYouTubeMode();
  const motionPreference = useMotionPreference();
  const [autoUpdate, setAutoUpdateState] = useState(() => getAutoUpdate());
  const [offlineAuto, setOfflineAuto] = useState(() => getWeeklyOfflineAutoDownload());
  const [chatAlerts, setChatAlerts] = useState(() => chatAlertsEnabled());
  const [chatAlertsDenied, setChatAlertsDenied] = useState(false);
  const toggleChatAlerts = () => {
    const next = !chatAlerts;
    setChatAlerts(next);
    setChatAlertsDenied(false);
    void setChatAlertsEnabled(next).then((granted) => { if (next && !granted) setChatAlertsDenied(true); });
  };
  const [offlineSaved, setOfflineSaved] = useState(() => getWeeklyOfflineSettings());
  const [offlineDraft, setOfflineDraft] = useState(offlineSaved);
  const offlineChanged = offlineDraft.count !== offlineSaved.count || offlineDraft.newShare !== offlineSaved.newShare;
  const toggleOfflinePlaylist = () => {
    const next = saveWeeklyOfflineSettings({ enabled: !offlineSaved.enabled }, !offlineSaved.enabled);
    setOfflineSaved(next);
    setOfflineDraft(next);
  };
  const applyOfflineDraft = () => {
    const next = saveWeeklyOfflineSettings({ count: offlineDraft.count, newShare: offlineDraft.newShare }, true);
    setOfflineSaved(next);
    setOfflineDraft(next);
  };
  const mixLabel = offlineDraft.newShare === 0
    ? "Solo canciones que te gustan"
    : offlineDraft.newShare === 100
      ? "Solo canciones nuevas"
      : `${100 - offlineDraft.newShare} % que te gustan · ${offlineDraft.newShare} % nuevas`;
  const controls = useListeningControls();
  const animatedBackdrop = useAnimatedBackdrop();
  const privateSession = usePrivateSession();
  const dataSaver = useDataSaver();
  const [now] = useState(() => Date.now());
  const snoozed = Object.entries(controls.snoozed).filter(([, entry]) => entry.until > now).sort((a, b) => a[1].until - b[1].until);

  return (
    <div data-tour="settings-view" className="mx-auto max-w-3xl px-4 pt-5 md:px-8 md:pt-8">
      <p className="mb-2 text-xs font-bold uppercase tracking-[0.2em] text-green">Preferencias</p>
      <h1 className="mb-2 text-3xl font-extrabold tracking-tight md:text-4xl">Configuraciones</h1>
      <p className="mb-8 max-w-2xl text-sm leading-6 text-sub">
        Personaliza cómo buscas y escuchas música en ONDA.
      </p>

      <section className="rounded-2xl border border-white/10 bg-card p-5 md:p-6" aria-labelledby="youtube-mode-heading">
        <div className="mb-5 flex items-start gap-4">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-red-500/15 text-red-300">
            <Clapperboard className="h-6 w-6" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="youtube-mode-heading" className="text-lg font-bold">Modo YouTube</h2>
            <p className="mt-1 text-sm leading-6 text-sub">
              Amplía las búsquedas con canciones de YouTube Music que no aparecen en Spotify y reprodúcelas desde YouTube.
            </p>
          </div>
        </div>

        <button
          type="button"
          aria-pressed={youtubeMode}
          onClick={() => setYouTubeMode(!youtubeMode)}
          className={`flex min-h-14 w-full items-center gap-3 rounded-xl border px-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green ${
            youtubeMode
              ? "border-green/50 bg-green/10 hover:bg-green/15"
              : "border-white/10 bg-black/20 hover:bg-white/[0.06]"
          }`}
        >
          <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full ${youtubeMode ? "bg-green text-black" : "bg-white/10 text-sub"}`}>
            {youtubeMode ? <Check className="h-4 w-4" strokeWidth={3} /> : <Music2 className="h-4 w-4" />}
          </span>
          <span className="font-bold">Modo YouTube</span>
          <span className={`ml-auto rounded-full px-2.5 py-1 text-xs font-bold ${youtubeMode ? "bg-green/15 text-green" : "bg-white/10 text-sub"}`}>
            {youtubeMode ? "Activado" : "Desactivado"}
          </span>
        </button>

        <p className="mt-4 text-xs leading-5 text-sub">
          {youtubeMode
            ? "Las canciones de YouTube aparecerán junto a los resultados de Spotify. Las que ya estén en Spotify no se repetirán."
            : "Spotify sigue siendo el catálogo de búsqueda predeterminado. Activa este modo para encontrar canciones que no están en Spotify."}
        </p>
      </section>

      <section className="mt-4 rounded-2xl border border-white/10 bg-card p-5 md:p-6" aria-labelledby="motion-heading">
        <div className="mb-5 flex items-start gap-4">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-violet-400/15 text-violet-200">
            <Sparkles className="h-6 w-6" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="motion-heading" className="text-lg font-bold">Animaciones</h2>
            <p className="mt-1 text-sm leading-6 text-sub">
              En «Sistema» ONDA respeta la preferencia de movimiento de tu dispositivo. También puedes activarlas o reducirlas aquí.
            </p>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2" role="group" aria-label="Preferencia de animaciones">
          {MOTION_OPTIONS.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              aria-pressed={motionPreference === value}
              onClick={() => setMotionPreference(value)}
              className={`min-h-11 rounded-xl border px-3 py-2 text-sm font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green ${
                motionPreference === value
                  ? "border-green/50 bg-green/10 text-green-hi"
                  : "border-white/10 bg-black/20 text-white/70 hover:bg-white/[0.06] hover:text-white"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </section>

      {isAndroid() && (
        <section className="mt-4 rounded-2xl border border-white/10 bg-card p-5 md:p-6" aria-labelledby="updates-heading">
          <div className="mb-5 flex items-start gap-4">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-green/15 text-green">
              <DownloadCloud className="h-6 w-6" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <h2 id="updates-heading" className="text-lg font-bold">Actualizaciones automáticas</h2>
              <p className="mt-1 text-sm leading-6 text-sub">
                ONDA busca versiones nuevas al abrirse y cada 6 horas, las descarga por Wi-Fi y verifica su firma. En Android 12 o superior,
                después de la primera actualización desde la app, se instalan solas al salir de ONDA sin música sonando.
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-pressed={autoUpdate}
            onClick={() => { setAutoUpdate(!autoUpdate); setAutoUpdateState(!autoUpdate); }}
            className={`flex min-h-14 w-full items-center gap-3 rounded-xl border px-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green ${
              autoUpdate ? "border-green/50 bg-green/10 hover:bg-green/15" : "border-white/10 bg-black/20 hover:bg-white/[0.06]"
            }`}
          >
            <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full ${autoUpdate ? "bg-green text-black" : "bg-white/10 text-sub"}`}>
              {autoUpdate ? <Check className="h-4 w-4" strokeWidth={3} /> : <DownloadCloud className="h-4 w-4" />}
            </span>
            <span className="font-bold">Actualizar automáticamente</span>
            <span className={`ml-auto rounded-full px-2.5 py-1 text-xs font-bold ${autoUpdate ? "bg-green/15 text-green" : "bg-white/10 text-sub"}`}>
              {autoUpdate ? "Activado" : "Desactivado"}
            </span>
          </button>
        </section>
      )}

      {isAndroid() && (
        <section className="mt-4 rounded-2xl border border-white/10 bg-card p-5 md:p-6" aria-labelledby="data-saver-heading">
          <h2 id="data-saver-heading" className="text-lg font-bold">Ahorro de datos</h2>
          <p className="mt-1 text-sm leading-6 text-sub">Reproduce con el audio más ligero disponible. Las descargas mantienen su propia calidad.</p>
          <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
            {DATA_SAVER_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                aria-pressed={dataSaver === option.value}
                onClick={() => setDataSaver(option.value)}
                className={`min-h-12 rounded-xl border px-3 py-2 text-left text-sm font-bold ${dataSaver === option.value ? "border-green/50 bg-green/10 text-green" : "border-white/10 bg-black/20 text-white hover:bg-white/[0.06]"}`}
              >
                {option.label}
                <span className="mt-0.5 block text-xs font-normal text-sub">{option.description}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      <section className="mt-4 rounded-2xl border border-white/10 bg-card p-5 md:p-6" aria-labelledby="offline-auto-heading">
        <h2 id="offline-auto-heading" className="text-lg font-bold">Playlist «Sin conexión»</h2>
        <p className="mt-1 text-sm leading-6 text-sub">
          Cada semana ONDA elige canciones para escuchar sin internet: algunas que ya te gustan y otras nuevas para ti. Tú decides cuántas y en qué proporción.
        </p>
        <button
          type="button"
          aria-pressed={offlineSaved.enabled}
          onClick={toggleOfflinePlaylist}
          className={`mt-4 flex min-h-14 w-full items-center gap-3 rounded-xl border px-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green ${
            offlineSaved.enabled ? "border-green/50 bg-green/10 hover:bg-green/15" : "border-white/10 bg-black/20 hover:bg-white/[0.06]"
          }`}
        >
          <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full ${offlineSaved.enabled ? "bg-green text-black" : "bg-white/10 text-sub"}`}>
            {offlineSaved.enabled ? <Check className="h-4 w-4" strokeWidth={3} /> : <X className="h-4 w-4" />}
          </span>
          <span className="min-w-0">
            <span className="block font-bold">Usar la playlist «Sin conexión»</span>
            <span className="block text-xs text-sub">{offlineSaved.enabled ? "Se renueva cada semana" : "No se descarga nada nuevo; lo ya descargado se conserva"}</span>
          </span>
          <span className={`ml-auto shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${offlineSaved.enabled ? "bg-green/15 text-green" : "bg-white/10 text-sub"}`}>
            {offlineSaved.enabled ? "Activada" : "Desactivada"}
          </span>
        </button>
        {offlineSaved.enabled && (
          <div className="mt-4 space-y-5 rounded-xl border border-white/10 bg-black/20 p-4">
            <label className="block">
              <span className="flex items-baseline justify-between gap-3">
                <span className="text-sm font-bold">Cantidad de canciones</span>
                <span className="text-sm font-extrabold tabular-nums text-green">{offlineDraft.count}</span>
              </span>
              <input
                type="range"
                min={WEEKLY_OFFLINE_MIN_COUNT}
                max={WEEKLY_OFFLINE_MAX_COUNT}
                step={WEEKLY_OFFLINE_COUNT_STEP}
                value={offlineDraft.count}
                onChange={(event) => setOfflineDraft((draft) => ({ ...draft, count: Number(event.target.value) }))}
                aria-label="Cantidad de canciones de «Sin conexión»"
                aria-valuetext={`${offlineDraft.count} canciones`}
                className="onda-range mt-3 w-full"
              />
              <span className="mt-1 flex justify-between text-[11px] text-sub"><span>{WEEKLY_OFFLINE_MIN_COUNT}</span><span>{WEEKLY_OFFLINE_MAX_COUNT}</span></span>
            </label>
            <label className="block">
              <span className="block text-sm font-bold">Qué escuchar</span>
              <span className="mt-0.5 block text-xs font-bold text-green">{mixLabel}</span>
              <input
                type="range"
                min={0}
                max={100}
                step={10}
                value={offlineDraft.newShare}
                onChange={(event) => setOfflineDraft((draft) => ({ ...draft, newShare: Number(event.target.value) }))}
                aria-label="Proporción entre canciones que te gustan y canciones nuevas"
                aria-valuetext={mixLabel}
                className="onda-range mt-3 w-full"
              />
              <span className="mt-1 flex justify-between text-[11px] font-semibold text-sub"><span>Lo que te gusta</span><span>Nuevas</span></span>
            </label>
            {offlineChanged && (
              <button
                type="button"
                onClick={applyOfflineDraft}
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-green text-sm font-extrabold text-black"
              >
                <DownloadCloud className="h-4 w-4" /> Guardar y actualizar ahora
              </button>
            )}
          </div>
        )}
        {offlineSaved.enabled && (
        <button
          type="button"
          aria-pressed={offlineAuto}
          onClick={() => { setWeeklyOfflineAutoDownload(!offlineAuto); setOfflineAuto(!offlineAuto); }}
          className={`mt-4 flex min-h-14 w-full items-center gap-3 rounded-xl border px-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green ${
            offlineAuto ? "border-green/50 bg-green/10 hover:bg-green/15" : "border-white/10 bg-black/20 hover:bg-white/[0.06]"
          }`}
        >
          <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full ${offlineAuto ? "bg-green text-black" : "bg-white/10 text-sub"}`}>
            {offlineAuto ? <Check className="h-4 w-4" strokeWidth={3} /> : <DownloadCloud className="h-4 w-4" />}
          </span>
          <span className="min-w-0">
            <span className="block font-bold">Descargar automáticamente</span>
            <span className="block text-xs text-sub">{offlineAuto ? "Se descarga sola cada semana" : "Te preguntamos antes de descargar"}</span>
          </span>
          <span className={`ml-auto shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${offlineAuto ? "bg-green/15 text-green" : "bg-white/10 text-sub"}`}>
            {offlineAuto ? "Activado" : "Desactivado"}
          </span>
        </button>
        )}
      </section>

      {translatedLyricsAvailable && (
        <section className="mt-4 rounded-2xl border border-white/10 bg-card p-5 md:p-6" aria-labelledby="lyrics-below-heading">
          <h2 id="lyrics-below-heading" className="text-lg font-bold">Letras traducidas</h2>
          <p className="mt-1 text-sm leading-6 text-sub">
            Debajo de cada línea de la letra verás su traducción al español. Las canciones que ya están en español se quedan igual.
          </p>
          <button
            type="button"
            aria-pressed={lyricsBelowOn}
            onClick={() => setTranslatedLyricsOn(!lyricsBelowOn)}
            className={`mt-4 flex min-h-14 w-full items-center gap-3 rounded-xl border px-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green ${
              lyricsBelowOn ? "border-green/50 bg-green/10 hover:bg-green/15" : "border-white/10 bg-black/20 hover:bg-white/[0.06]"
            }`}
          >
            <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full ${lyricsBelowOn ? "bg-green text-black" : "bg-white/10 text-sub"}`}>
              {lyricsBelowOn ? <Check className="h-4 w-4" strokeWidth={3} /> : <Languages className="h-4 w-4" />}
            </span>
            <span className="min-w-0">
              <span className="block font-bold">Traducir las letras al español</span>
              <span className="block text-xs text-sub">{lyricsBelowOn ? "En la letra del reproductor y a pantalla completa" : "Solo la letra original"}</span>
            </span>
            <span className={`ml-auto shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${lyricsBelowOn ? "bg-green/15 text-green" : "bg-white/10 text-sub"}`}>
              {lyricsBelowOn ? "Activado" : "Desactivado"}
            </span>
          </button>
        </section>
      )}

      {isAndroid() && (
        <section className="mt-4 rounded-2xl border border-white/10 bg-card p-5 md:p-6" aria-labelledby="chat-alerts-heading">
          <h2 id="chat-alerts-heading" className="text-lg font-bold">Avisos de mensajes</h2>
          <p className="mt-1 text-sm leading-6 text-sub">
            Te avisamos cuando un amigo te escribe en el chat, aunque ONDA esté cerrada. Android revisa cada 15 minutos (cada 2 durante la media hora después de usar ONDA).
          </p>
          <button
            type="button"
            aria-pressed={chatAlerts}
            onClick={toggleChatAlerts}
            className={`mt-4 flex min-h-14 w-full items-center gap-3 rounded-xl border px-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green ${
              chatAlerts ? "border-green/50 bg-green/10 hover:bg-green/15" : "border-white/10 bg-black/20 hover:bg-white/[0.06]"
            }`}
          >
            <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full ${chatAlerts ? "bg-green text-black" : "bg-white/10 text-sub"}`}>
              {chatAlerts ? <Check className="h-4 w-4" strokeWidth={3} /> : <MessageCircle className="h-4 w-4" />}
            </span>
            <span className="min-w-0">
              <span className="block font-bold">Avisarme de mensajes nuevos</span>
              <span className="block text-xs text-sub">{chatAlerts ? "Con un aviso del sistema por cada amigo" : "Solo los verás al abrir el chat"}</span>
            </span>
            <span className={`ml-auto shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${chatAlerts ? "bg-green/15 text-green" : "bg-white/10 text-sub"}`}>
              {chatAlerts ? "Activado" : "Desactivado"}
            </span>
          </button>
          {chatAlertsDenied && (
            <p role="status" className="mt-3 text-xs text-amber-200">Android no dio permiso para mostrar avisos. Actívalo en los ajustes del teléfono: Aplicaciones › ONDA › Notificaciones.</p>
          )}
        </section>
      )}

      {isAndroid() && <AudioCacheSettings />}

      <section className="mt-4 rounded-2xl border border-white/10 bg-card p-5 md:p-6" aria-labelledby="private-heading">
        <h2 id="private-heading" className="text-lg font-bold">Sesión privada</h2>
        <p className="mt-1 text-sm leading-6 text-sub">Lo que escuches no entra a tu historial, tus gustos, tus recomendaciones ni tu Wrapped. Se apaga sola a las 6 horas.</p>
        <button
          type="button"
          aria-pressed={privateSession}
          onClick={() => setPrivateSession(!privateSession)}
          className={`mt-4 flex min-h-12 w-full items-center gap-3 rounded-xl border px-4 text-left transition-colors ${
            privateSession ? "border-sky-300/50 bg-sky-400/10 hover:bg-sky-400/15" : "border-white/10 bg-black/20 hover:bg-white/[0.06]"
          }`}
        >
          <span className="font-bold">Escuchar en privado</span>
          <span className={`ml-auto rounded-full px-2.5 py-1 text-xs font-bold ${privateSession ? "bg-sky-400/15 text-sky-200" : "bg-white/10 text-sub"}`}>
            {privateSession
              ? `Hasta las ${new Date(privateSessionEndsAt() ?? Date.now()).toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" })}`
              : "Desactivada"}
          </span>
        </button>
      </section>

      <section className="mt-4 rounded-2xl border border-white/10 bg-card p-5 md:p-6" aria-labelledby="backdrop-heading">
        <h2 id="backdrop-heading" className="text-lg font-bold">Fondo animado</h2>
        <p className="mt-1 text-sm leading-6 text-sub">La portada se mueve despacio detrás del reproductor. Se detiene al pausar y si tu sistema pide reducir el movimiento.</p>
        <button
          type="button"
          aria-pressed={animatedBackdrop}
          onClick={() => setAnimatedBackdrop(!animatedBackdrop)}
          className={`mt-4 flex min-h-12 w-full items-center gap-3 rounded-xl border px-4 text-left transition-colors ${
            animatedBackdrop ? "border-green/50 bg-green/10 hover:bg-green/15" : "border-white/10 bg-black/20 hover:bg-white/[0.06]"
          }`}
        >
          <span className="font-bold">Mostrar fondo animado</span>
          <span className={`ml-auto rounded-full px-2.5 py-1 text-xs font-bold ${animatedBackdrop ? "bg-green/15 text-green" : "bg-white/10 text-sub"}`}>
            {animatedBackdrop ? "Activado" : "Desactivado"}
          </span>
        </button>
      </section>

      <section className="mt-4 rounded-2xl border border-white/10 bg-card p-5 md:p-6" aria-labelledby="explicit-heading">
        <div className="mb-5 flex items-start gap-4">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-white/10 text-sm font-black text-white" aria-hidden="true">E</span>
          <div className="min-w-0 flex-1">
            <h2 id="explicit-heading" className="text-lg font-bold">Contenido explícito</h2>
            <p className="mt-1 text-sm leading-6 text-sub">
              Con el filtro activo, las canciones marcadas con «E» se ven atenuadas y se saltan al reproducir (también en segundo plano).
            </p>
          </div>
        </div>
        {(() => {
          const allowed = allowsExplicit(controls);
          return (
            <button
              type="button"
              aria-pressed={allowed}
              onClick={() => setAllowExplicit(!allowed)}
              className={`flex min-h-14 w-full items-center gap-3 rounded-xl border px-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green ${
                allowed ? "border-green/50 bg-green/10 hover:bg-green/15" : "border-white/10 bg-black/20 hover:bg-white/[0.06]"
              }`}
            >
              <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full ${allowed ? "bg-green text-black" : "bg-white/10 text-sub"}`}>
                {allowed ? <Check className="h-4 w-4" strokeWidth={3} /> : <X className="h-4 w-4" />}
              </span>
              <span className="font-bold">Permitir contenido explícito</span>
              <span className={`ml-auto rounded-full px-2.5 py-1 text-xs font-bold ${allowed ? "bg-green/15 text-green" : "bg-white/10 text-sub"}`}>
                {allowed ? "Permitido" : "Filtrado"}
              </span>
            </button>
          );
        })()}
      </section>

      <section className="mt-4 rounded-2xl border border-white/10 bg-card p-5 md:p-6" aria-labelledby="snoozed-heading">
        <div className="mb-3 flex items-start gap-4">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-amber-400/15 text-amber-200">
            <AlarmClockOff className="h-6 w-6" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="snoozed-heading" className="text-lg font-bold">Canciones pospuestas</h2>
            <p className="mt-1 text-sm leading-6 text-sub">
              No suenan en ningún lado durante 30 días. Pospón una desde su menú «⋮».
            </p>
          </div>
        </div>
        {snoozed.length === 0 ? (
          <p className="text-xs text-sub">No tienes canciones pospuestas.</p>
        ) : (
          <ul className="divide-y divide-white/5">
            {snoozed.map(([key, entry]) => (
              <li key={key} className="flex items-center gap-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold">{entry.title}</p>
                  <p className="truncate text-xs text-sub">
                    {entry.artist} · vuelve el {new Date(entry.until).toLocaleDateString("es", { day: "numeric", month: "short" })}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => unsnoozeTrack(key)}
                  aria-label={`Dejar de posponer ${entry.title}`}
                  className="grid h-9 w-9 place-items-center rounded-full text-sub hover:bg-white/10 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {onStartTutorial && (
        <section className="mt-4 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-green/20 bg-green/[0.045] p-5 md:p-6" aria-labelledby="tutorial-heading">
          <div>
            <h2 id="tutorial-heading" className="text-base font-bold">¿Quieres recorrer ONDA otra vez?</h2>
            <p className="mt-1 text-sm leading-6 text-sub">Abre el tutorial guiado cuando quieras; puedes cerrarlo en cualquier momento.</p>
          </div>
          <button type="button" onClick={onStartTutorial} className="min-h-11 rounded-full bg-green px-5 text-sm font-extrabold text-black transition hover:bg-green-hi focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">
            Volver a ver el tutorial
          </button>
        </section>
      )}
    </div>
  );
}
