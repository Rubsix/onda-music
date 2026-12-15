"use client";

import { useEffect, useMemo, useState } from "react";
import { Share } from "@capacitor/share";
import { HeartHandshake, Link2, Sparkles, Users } from "lucide-react";
import type { ListeningEntry } from "@/lib/listening-history";
import { isAndroid } from "@/lib/native";
import { publicWebUrl } from "@/lib/public-web";
import { getClientSession } from "@/lib/session-client";
import { decodeTaste, encodeTaste, tasteCodeFromInput, tasteMatch, tasteProfile, type TasteProfile } from "@/lib/taste-twin";
import { toast } from "@/lib/toast";

const PENDING_KEY = "onda.gemelo.pending";

/** Guarda el código de un enlace ?gemelo= para mostrarlo en «Tu perfil musical». */
export function captureTasteTwinLink(): boolean {
  if (typeof window === "undefined") return false;
  const code = new URLSearchParams(window.location.search).get("gemelo");
  if (!code || !decodeTaste(code)) return false;
  try { sessionStorage.setItem(PENDING_KEY, code); } catch { /* sin almacenamiento */ }
  const url = new URL(window.location.href);
  url.searchParams.delete("gemelo");
  window.history.replaceState(window.history.state, "", url.toString());
  return true;
}

export default function TasteTwinPanel({ entries }: { entries: ListeningEntry[] }) {
  const myName = getClientSession()?.userName ?? "";
  const mine = useMemo(() => tasteProfile(entries, myName), [entries, myName]);
  const [friend, setFriend] = useState<TasteProfile | null>(null);
  const [input, setInput] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let code: string | null = null;
    try { code = sessionStorage.getItem(PENDING_KEY); sessionStorage.removeItem(PENDING_KEY); } catch { /* sin almacenamiento */ }
    const profile = code ? decodeTaste(code) : null;
    if (profile) queueMicrotask(() => setFriend(profile));
  }, []);

  const match = friend && mine.artists.length > 0 ? tasteMatch(mine, friend) : null;

  const share = async () => {
    if (mine.artists.length < 3) { toast("Escucha un poco más para armar tu perfil de gemelo."); return; }
    const link = publicWebUrl(`/?gemelo=${encodeTaste(mine)}`);
    const text = "¿Qué tan parecidos son nuestros gustos? Compáralo en ONDA:";
    try {
      if (isAndroid()) await Share.share({ title: "Mi gemelo musical", text, url: link });
      else if (navigator.share) await navigator.share({ title: "Mi gemelo musical", text, url: link });
      else { await navigator.clipboard.writeText(`${text} ${link}`); toast("Enlace copiado: mándaselo a quien quieras comparar"); }
    } catch { /* menú cancelado */ }
  };

  const compare = () => {
    const code = tasteCodeFromInput(input);
    const profile = code ? decodeTaste(code) : null;
    if (!profile) { setError("Ese enlace no parece de ONDA. Pega el enlace completo que te mandaron."); return; }
    setError("");
    setFriend(profile);
    setInput("");
  };

  return (
    <section className="twin-panel mb-6 overflow-hidden rounded-3xl p-5 sm:p-6" aria-labelledby="twin-title">
      <div className="flex items-start gap-3">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-white/15"><HeartHandshake className="h-5 w-5" /></span>
        <div className="min-w-0">
          <p className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-white/70">Nuevo</p>
          <h2 id="twin-title" className="text-xl font-extrabold">Tu gemelo musical</h2>
          <p className="mt-1 text-sm text-white/75">Comparte tu enlace y descubre qué tan parecidos son sus gustos. Solo viajan tus 15 artistas más escuchados, nada más.</p>
        </div>
      </div>

      {match && friend ? (
        <div className="mt-5 rounded-2xl bg-black/30 p-4 text-center">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-white/65">Tú y {friend.name}</p>
          <p className="twin-panel__percent">{match.percent}%</p>
          <p className="text-lg font-black">{match.label}</p>
          {match.twinArtist ? (
            <p className="mt-2 text-sm text-white/80">Su artista en común: <strong>{match.twinArtist}</strong></p>
          ) : (
            <p className="mt-2 text-sm text-white/80">No comparten artistas… ¡a recomendarse música!</p>
          )}
          {match.shared.length > 1 && (
            <div className="mt-3 flex flex-wrap justify-center gap-1.5">
              {match.shared.map((name) => <span key={name} className="rounded-full bg-white/15 px-2.5 py-1 text-xs font-bold">{name}</span>)}
            </div>
          )}
          <button type="button" onClick={() => setFriend(null)} className="mt-4 text-xs font-bold text-white/70 underline-offset-2 hover:underline">Comparar con otra persona</button>
        </div>
      ) : (
        <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-[auto_1fr]">
          <button type="button" onClick={() => void share()} className="inline-flex items-center justify-center gap-2 rounded-full bg-white px-4 py-3 text-sm font-extrabold text-black"><Sparkles className="h-4 w-4" /> Compartir mi enlace</button>
          <form className="flex min-w-0 gap-2" onSubmit={(event) => { event.preventDefault(); compare(); }}>
            <label htmlFor="twin-link" className="sr-only">Enlace de tu amigo</label>
            <input id="twin-link" value={input} onChange={(event) => setInput(event.target.value)} placeholder="Pega el enlace de tu amigo…" className="min-w-0 flex-1 rounded-full bg-black/30 px-4 py-3 text-sm outline-none placeholder:text-white/50 focus:ring-2 focus:ring-white/40" />
            <button type="submit" aria-label="Comparar gustos" className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-black/40"><Users className="h-4 w-4" /></button>
          </form>
          {error && <p role="alert" className="text-xs text-amber-100 sm:col-span-2"><Link2 className="mr-1 inline h-3 w-3" />{error}</p>}
        </div>
      )}
    </section>
  );
}
