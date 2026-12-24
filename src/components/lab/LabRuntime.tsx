"use client";

import { useEffect, useRef } from "react";
import { usePlayer } from "@/hooks/player";
import { useLabAccess } from "@/lib/lab/flags";
import { loadCapsules, readyCapsules } from "@/lib/lab/capsule";
import { loadFocus, saveFocus, tickFocus } from "@/lib/lab/focus";
import { currentPosition, loadPlaces, placeAt, placesEnabled, recordPlay, savePlaces } from "@/lib/lab/places";
import { cadenceBucket, runQueries, shouldRetune } from "@/lib/lab/run";
import { chime, getLabLive, runModeOn, setLabLive, useLabLive } from "@/lib/lab/store";
import { moodTracks } from "@/lib/lab/mood-tracks";
import { isAndroid, Onda } from "@/lib/native";
import LabVisualizer from "@/components/lab/LabVisualizer";
import LabGuessGame from "@/components/lab/LabGuessGame";
import LabGenreRoulette from "@/components/lab/LabGenreRoulette";
import LabCarMode from "@/components/lab/LabCarMode";
import { StatusClipSheet } from "@/components/lab/LabStudioCards";

/**
 * Motor invisible del Laboratorio (solo ONDA Test): pasa los bloques de enfoque,
 * anota en qué lugar suena cada canción, ajusta la música al paso cuando corres
 * y avisa de los gestos. Vive en MusicApp junto a LiviAnnouncer.
 */
export default function LabRuntime() {
  // También en la app oficial, para las funciones que ya pasaron a «Extras».
  const access = useLabAccess();
  if (access === "none") return null;
  return <LabEngine />;
}

function LabEngine() {
  const player = usePlayer();
  const live = useRef(player);
  useEffect(() => { live.current = player; });

  // Cápsula del tiempo: al abrir la app, avisar (una vez por sesión) si ya se puede abrir alguna.
  useEffect(() => {
    try {
      if (sessionStorage.getItem("onda.lab.capsuleNotice")) return;
      const ready = readyCapsules(loadCapsules());
      if (!ready.length) return;
      sessionStorage.setItem("onda.lab.capsuleNotice", "1");
      const timer = window.setTimeout(() => live.current.flash(ready.length === 1 ? "🎁 Tienes una cápsula del tiempo lista para abrir." : `🎁 Tienes ${ready.length} cápsulas del tiempo listas para abrir.`), 4_000);
      return () => window.clearTimeout(timer);
    } catch { /* sin almacenamiento */ }
  }, []);

  // Enfoque: cada segundo revisa si terminó el bloque.
  useEffect(() => {
    const timer = window.setInterval(() => {
      const { state, changed } = tickFocus(loadFocus());
      if (!changed) return;
      saveFocus(state);
      chime();
      if (changed === "toBreak") {
        live.current.setPlaybackPaused(true);
        live.current.flash(`¡Bloque terminado! Descansa ${state.breakMin} min (${state.today} hoy).`);
      } else {
        live.current.setPlaybackPaused(false);
        live.current.flash("De vuelta al enfoque. Música sin voz.");
      }
      window.dispatchEvent(new Event("onda:lab-focus"));
    }, 1_000);
    return () => window.clearInterval(timer);
  }, []);

  // Al salir de un juego: cuando vuelve a sonar tu canción, al mismo segundo y en pausa si lo estaba.
  const { pendingRestore } = useLabLive();
  const restoreKey = player.current?.key;
  const restoreReady = !player.buffering;
  useEffect(() => {
    if (!pendingRestore) return;
    const p = live.current;
    if (Date.now() - pendingRestore.since > 20_000) {
      setLabLive({ pendingRestore: null });
      p.setTransientGain(1);
      return;
    }
    if (restoreKey !== pendingRestore.key || !restoreReady) return;
    setLabLive({ pendingRestore: null });
    if (pendingRestore.paused) p.setPlaybackPaused(true);
    if (pendingRestore.positionMs > 3_000) p.seek(pendingRestore.positionMs);
    window.setTimeout(() => live.current.setTransientGain(1), 400);
  }, [pendingRestore, restoreKey, restoreReady]);
  useEffect(() => {
    if (!pendingRestore) return;
    // Por si la canción nunca llega a sonar: el volumen vuelve igual.
    const timer = window.setTimeout(() => {
      setLabLive({ pendingRestore: null });
      live.current.setTransientGain(1);
    }, 21_000);
    return () => window.clearTimeout(timer);
  }, [pendingRestore]);

  // Recuerdos por lugar: una vez por canción, si está activado (ubicación aproximada, solo local).
  const placedKey = useRef<string | null>(null);
  const track = player.current;
  const isPaused = player.paused;
  useEffect(() => {
    if (!track || isPaused || placedKey.current === track.key || !placesEnabled()) return;
    const key = track.key;
    const timer = window.setTimeout(() => {
      placedKey.current = key;
      void currentPosition().then((position) => {
        if (!position) return;
        const places = recordPlay(loadPlaces(), position.lat, position.lon, track);
        savePlaces(places);
        setLabLive({ placeName: placeAt(places, position.lat, position.lon)?.name ?? null });
      });
    }, 30_000); // cuenta solo si la escuchas al menos 30 s
    return () => window.clearTimeout(timer);
  }, [track, isPaused]);

  // Modo correr y gestos (Android): eventos del acelerómetro nativo.
  useEffect(() => {
    if (!isAndroid()) return;
    let stableBucket: number | null = null;
    let stableSince = 0;
    const handles = [
      Onda.addListener("labCadence", ({ spm }) => {
        setLabLive({ cadence: spm });
        if (!runModeOn()) return;
        const bucket = cadenceBucket(spm);
        const now = Date.now();
        if (bucket !== stableBucket) { stableBucket = bucket; stableSince = now; return; }
        const current = getLabLive();
        if (current.runLoading || !shouldRetune(current.runBpm, bucket, stableSince, now) || bucket === null) return;
        setLabLive({ runLoading: true });
        void moodTracks(runQueries(bucket), 30).then((tracks) => {
          if (tracks.length) {
            live.current.play(tracks, 0, `lab:run:${bucket}`);
            live.current.flash(`Tu ritmo: ${spm} pasos/min · música a ${bucket} BPM`);
            setLabLive({ runBpm: bucket });
          }
        }).finally(() => setLabLive({ runLoading: false }));
      }),
      Onda.addListener("labGesture", ({ name }) => {
        const messages: Record<string, string> = {
          shake: "Agitaste: siguiente canción",
          shakeBack: "Agitaste tres veces: canción anterior",
          wavePause: "Pasaste la mano: en pausa",
          waveResume: "Pasaste la mano: seguimos",
          flipPause: "Boca abajo: en pausa",
          flipResume: "Volteado: seguimos",
        };
        if (messages[name]) live.current.flash(messages[name]);
      }),
    ];
    return () => { handles.forEach((handle) => void handle.then((h) => h.remove())); };
  }, []);

  return <><LabVisualizer /><LabGuessGame /><LabGenreRoulette /><LabCarMode /><LabClipSheet /></>;
}

/** Clip para estados abierto desde el menú de la canción que suena. */
function LabClipSheet() {
  const { clipOpen } = useLabLive();
  if (!clipOpen || typeof document === "undefined") return null;
  return <StatusClipSheet onClose={() => setLabLive({ clipOpen: false })} />;
}
