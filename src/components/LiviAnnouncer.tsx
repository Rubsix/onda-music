"use client";

import { useEffect, useRef } from "react";
import { usePlayer } from "@/hooks/player";
import { artistLine } from "@/lib/types";
import { getDjHostMode, shouldAnnounce } from "@/lib/dj-live";
import { isFocusSilent } from "@/lib/lab/focus";
import {
  getSavedVoiceOn,
  registerLiviDuck,
  speakLiviSpanish,
  stopLiviSpeech,
} from "@/components/DjLivi";

/** Cuñas de locutor para las sesiones de DJ Livi (cada 3 canciones, cada una o nunca). */
const INTROS = [
  "Seguimos en DJ Livi con {title} de {artist}.",
  "Esto es {title}, de {artist}. Pura candela.",
  "Sube el volumen que llegó {title} de {artist}.",
  "{artist} con {title}, solo aquí en DJ Livi.",
  "Directo a tus oídos: {title} de {artist}.",
];

function hashStr(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/**
 * Componente invisible: registra el ducking de voz y anuncia canciones
 * mientras la cola activa sea una sesión `djlivi:*`. Vive en MusicApp.
 */
export function LiviAnnouncer() {
  const p = usePlayer();
  const { current, contextId, queueIndex, paused, buffering } = p;
  const liveRef = useRef({
    volume: p.volume,
    setVolume: p.setVolume,
    paused: p.paused,
    buffering: p.buffering,
    currentKey: p.current?.key ?? null,
    contextId: p.contextId,
  });

  useEffect(() => {
    liveRef.current = {
      volume: p.volume,
      setVolume: p.setVolume,
      paused: p.paused,
      buffering: p.buffering,
      currentKey: p.current?.key ?? null,
      contextId: p.contextId,
    };
  });

  useEffect(() => {
    registerLiviDuck({
      get: () => liveRef.current.volume,
      set: (volume) => {
        // Actualizar el espejo sincrónicamente. En nativo el snapshot de volumen
        // llega después por el bridge; sin esto una cuña corta podía dejarlo en 15%.
        liveRef.current.volume = volume;
        liveRef.current.setVolume(volume);
      },
      isPlaying: () => Boolean(
        liveRef.current.currentKey &&
        !liveRef.current.paused &&
        !liveRef.current.buffering
      ),
    });
    return () => registerLiviDuck(null);
  }, []);

  const lastKey = useRef<string | null>(null);
  const lastCtx = useRef<string | null>(null);
  const lastObservedTrack = useRef<string | null>(null);

  useEffect(() => {
    const key = current?.key ?? null;
    const trackIdentity = key === null ? null : `${queueIndex}:${key}`;
    const ctx = contextId ?? "";
    const previousContext = lastCtx.current;
    const contextChanged = previousContext !== null && previousContext !== ctx;
    const trackChanged = lastObservedTrack.current !== null && lastObservedTrack.current !== trackIdentity;
    if (trackChanged || (contextChanged && previousContext?.startsWith("djlivi:"))) {
      // No dejar que la cuña de la canción anterior invada la nueva pista.
      stopLiviSpeech();
    }
    lastCtx.current = ctx;
    lastObservedTrack.current = trackIdentity;

    if (!ctx.startsWith("djlivi:")) {
      lastKey.current = key;
      return;
    }
    if (contextChanged) {
      // Inicio de sesión: el speech de bienvenida ya cubre la primera.
      lastCtx.current = ctx;
      lastKey.current = key;
      return;
    }
    if (!key || key === lastKey.current) return;

    const idx = queueIndex;
    // Modo enfoque (Laboratorio): sin cuñas habladas mientras trabajas.
    if (!shouldAnnounce(getDjHostMode(), idx) || !getSavedVoiceOn() || isFocusSilent()) {
      lastKey.current = key;
      return;
    }
    // La canción nueva aún puede estar bufferizando. Esperar a que arranque para
    // no hacer competir el audio de Livi con el cambio de pista.
    if (paused || buffering) return;

    const currentTrack = current;
    if (!currentTrack) return;
    const tpl = INTROS[hashStr(key) % INTROS.length];
    const line = tpl.replace("{title}", currentTrack.title).replace("{artist}", artistLine(currentTrack));
    const speechContext = ctx;

    const timer = window.setTimeout(() => {
      const latest = liveRef.current;
      if (
        latest.currentKey !== key ||
        latest.contextId !== speechContext ||
        latest.paused ||
        latest.buffering
      ) return;
      lastKey.current = key;
      void speakLiviSpanish(line, true);
    }, 450);

    return () => window.clearTimeout(timer);
  }, [current, contextId, queueIndex, paused, buffering]);

  return null;
}
