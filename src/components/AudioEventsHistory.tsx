"use client";

import { useEffect, useState } from "react";
import { Onda, type AudioEvent } from "@/lib/native";

const KIND_LABELS: Record<AudioEvent["kind"], string> = {
  refused: "YouTube rechazó",
  retried: "El reintento funcionó",
  blocked: "Red frenada",
};

const NETWORK_LABELS: Record<string, string> = { wifi: "wifi", datos: "datos móviles", vpn: "VPN", "sin red": "sin red" };

function when(at: number): string {
  return new Date(at).toLocaleString("es", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

/** Historial de rechazos de YouTube guardado en el teléfono (Android). */
export default function AudioEventsHistory() {
  const [events, setEvents] = useState<AudioEvent[] | null>(null);
  useEffect(() => {
    let alive = true;
    Onda.audioEvents({}).then((result) => { if (alive) setEvents(result.events ?? []); }).catch(() => { if (alive) setEvents([]); });
    return () => { alive = false; };
  }, []);
  const clear = () => { void Onda.audioEvents({ clear: true }).then(() => setEvents([])).catch(() => undefined); };
  if (events === null) return null;
  return (
    <details className="mt-3 rounded-xl bg-black/30 p-3 text-xs leading-relaxed text-sub">
      <summary className="cursor-pointer font-bold text-white">Historial de rechazos de YouTube ({events.length})</summary>
      {events.length === 0 ? (
        <p className="mt-2">Sin rechazos guardados. Si YouTube rechaza tu red, aquí quedará cuándo, en qué red y qué dijo.</p>
      ) : (
        <>
          <ul className="mt-2 space-y-1.5">
            {[...events].reverse().map((event) => (
              <li key={`${event.at}-${event.kind}`}>
                <span className={event.kind === "retried" ? "text-green" : event.kind === "blocked" ? "text-amber-200" : "text-white"}>{KIND_LABELS[event.kind] ?? event.kind}</span>
                {" · "}{when(event.at)} · {NETWORK_LABELS[event.network] ?? event.network}
                {event.detail && <span className="block text-[11px] text-sub">{event.detail}</span>}
              </li>
            ))}
          </ul>
          <button type="button" onClick={clear} className="mt-3 text-[11px] font-semibold underline hover:text-white">Borrar historial</button>
        </>
      )}
    </details>
  );
}
