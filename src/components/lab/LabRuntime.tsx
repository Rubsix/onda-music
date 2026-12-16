"use client";

import { useEffect, useRef } from "react";
import { usePlayer } from "@/hooks/player";
import { useLabEnabled } from "@/lib/lab/flags";
import { loadFocus, saveFocus, tickFocus } from "@/lib/lab/focus";
import { currentPosition, loadPlaces, placeAt, placesEnabled, recordPlay, savePlaces } from "@/lib/lab/places";
import { cadenceBucket, runQueries, shouldRetune } from "@/lib/lab/run";
import { chime, getLabLive, runModeOn, setLabLive } from "@/lib/lab/store";
import { moodTracks } from "@/lib/lab/mood-tracks";
import { isAndroid, Onda } from "@/lib/native";
import LabVisualizer from "@/components/lab/LabVisualizer";

/**
 * Motor invisible del Laboratorio (solo ONDA Test): pasa los bloques de enfoque,
 * anota en qué lugar suena cada canción, ajusta la música al paso cuando corres
 * y avisa de los gestos. Vive en MusicApp junto a LiviAnnouncer.
 */
export default function LabRuntime() {
  const enabled = useLabEnabled();
  if (!enabled) return null;
  return <LabEngine />;
}

function LabEngine() {
  const player = usePlayer();
  const live = useRef(player);
  useEffect(() => { live.current = player; });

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
          flipPause: "Boca abajo: en pausa",
          flipResume: "Volteado: seguimos",
        };
        if (messages[name]) live.current.flash(messages[name]);
      }),
    ];
    return () => { handles.forEach((handle) => void handle.then((h) => h.remove())); };
  }, []);

  return <LabVisualizer />;
}
