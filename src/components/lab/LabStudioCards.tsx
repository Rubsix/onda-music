"use client";

import { requestLyricTranslation } from "@/lib/lyrics-below";
import { useEffect, useMemo, useRef, useState } from "react";
import { Car, Clapperboard, Languages, Play, UsersRound, X } from "lucide-react";
import { usePlayerClock, usePlayerControls } from "@/hooks/player";
import { apiFetch } from "@/lib/backend";
import { useLyrics } from "@/lib/lyrics";
import { activeLyricLine, translateLyricLines } from "@/lib/lab/translate";
import { setLabLive } from "@/lib/lab/store";
import { isAndroid, Onda } from "@/lib/native";
import { clipAvailable, makeStatusClip } from "@/lib/status-clip";
import { createPortal } from "react-dom";
import { useAndroidBack } from "@/hooks/useAndroidBack";
import { Cover } from "@/components/ui";
import { AndroidOnly, Card, Chips, PlaylistSelect, Primary, Secondary, formatLength } from "@/components/lab/LabUi";
import { chatTrackFrom, editSharedPlaylist, getSharedPlaylist, openChat, trackFromChat, useSocial, type SharedPlaylistItem } from "@/lib/social-client";
import type { ChatTrack } from "@/lib/social-types";

/* ---------------------------------- modo coche ---------------------------------- */

export function CarModeCard() {
  return (
    <Card icon={<Car className="h-6 w-6" />} tone="bg-sky-500/15 text-sky-300" title="Modo coche"
      description="Botones enormes y letra grande para usarlo de un vistazo, con la pantalla siempre encendida. Toca el micrófono y di «pon Karol G».">
      <Primary onClick={() => setLabLive({ carModeOpen: true })}>Abrir modo coche</Primary>
    </Card>
  );
}

/* ------------------------------- letras traducidas ------------------------------- */

export function TranslatedLyricsCard() {
  const { current } = usePlayerControls();
  const { data: lyrics } = useLyrics(current);
  const lines = useMemo(() => (lyrics?.lines ?? []).filter((line) => line.words.trim()), [lyrics]);
  const [translation, setTranslation] = useState<{ key: string; lines: string[]; source: string } | null>(null);
  const [state, setState] = useState<"idle" | "busy" | "error">("idle");
  const [errorText, setErrorText] = useState("");
  const key = current?.key ?? "";
  const ready = translation?.key === key && translation.lines.length === lines.length ? translation : null;

  const translate = async () => {
    if (!current || !lines.length) return;
    setState("busy");
    setErrorText("");
    const result = await requestLyricTranslation(current.key, lines.map((line) => line.words)
    ).catch((error: unknown) => {
      setErrorText(error instanceof Error && error.message ? error.message : "");
      return null;
    });
    if (!result) { setState("error"); return; }
    setTranslation({ key: current.key, ...result });
    setState("idle");
  };

  return (
    <Card icon={<Languages className="h-6 w-6" />} tone="bg-indigo-500/15 text-indigo-300" title="Letras traducidas"
      description="La letra de lo que suena, con su traducción al español debajo de cada línea. La línea que suena se resalta.">
      {!current ? (
        <p className="text-sm text-sub">Pon una canción primero.</p>
      ) : !lines.length ? (
        <p className="text-sm text-sub">Esta canción no tiene letra disponible.</p>
      ) : ready ? (
        ready.source === "es" ? (
          <p className="text-sm text-sub">Esta canción ya está en español.</p>
        ) : (
          <TranslatedLines lines={lines} translated={ready.lines} synced={Boolean(lyrics?.synced)} />
        )
      ) : (
        <>
          <Primary onClick={() => void translate()} busy={state === "busy"}>Traducir «{current.title}»</Primary>
          {state === "error" && <p role="status" className="mt-2 text-xs text-amber-200">{errorText || "No se pudo traducir ahora. Revisa la conexión e inténtalo otra vez."}</p>}
        </>
      )}
    </Card>
  );
}

function TranslatedLines({ lines, translated, synced }: { lines: { startMs: number; words: string }[]; translated: string[]; synced: boolean }) {
  const positionMs = usePlayerClock(400);
  const active = synced ? activeLyricLine(lines, positionMs) : -1;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (active < 0) return;
    const row = box.current?.querySelector<HTMLElement>(`[data-line="${active}"]`);
    const container = box.current;
    if (row && container) container.scrollTo({ top: row.offsetTop - container.clientHeight / 3, behavior: "smooth" });
  }, [active]);
  return (
    <div ref={box} className="relative max-h-80 overflow-y-auto rounded-xl bg-black/25 p-3 [scrollbar-width:thin]">
      {lines.map((line, index) => (
        <div key={index} data-line={index} className={`rounded-lg px-2 py-1.5 transition-colors ${index === active ? "bg-white/10" : ""}`}>
          <p className={`text-sm font-bold leading-5 ${index === active ? "text-white" : "text-white/75"}`}>{line.words}</p>
          {translated[index] && translated[index] !== line.words && (
            <p className={`text-sm leading-5 ${index === active ? "text-green" : "text-sub"}`}>{translated[index]}</p>
          )}
        </div>
      ))}
    </div>
  );
}

/* ------------------------------- clip para estados ------------------------------- */

const CLIP_LENGTHS = [{ id: 15, label: "15 s" }, { id: 30, label: "30 s" }];

export function StatusClipCard() {
  if (!isAndroid()) {
    return <AndroidOnly icon={<Clapperboard className="h-6 w-6" />} title="Clip para estados" text="Crea un video con el audio de la canción: solo en la app de Android." />;
  }
  return <StatusClip />;
}

/** El mismo clip, como hoja: se abre desde el menú de la canción que suena. */
export function StatusClipSheet({ onClose }: { onClose: () => void }) {
  useAndroidBack(true, () => { onClose(); return true; }, 30);
  return createPortal(
    <div className="fixed inset-0 z-[120] flex flex-col bg-canvas text-text" role="dialog" aria-label="Clip para estados">
      <header className="flex items-center gap-3 px-4 pb-3 pt-[max(12px,env(safe-area-inset-top))]">
        <button type="button" onClick={onClose} aria-label="Cerrar" className="rounded-full p-2 hover:bg-white/10"><X className="h-6 w-6" /></button>
        <p className="text-lg font-extrabold">Clip para estados</p>
      </header>
      <div className="mx-auto w-full max-w-2xl flex-1 overflow-y-auto px-4 pb-6"><StatusClip /></div>
    </div>,
    document.body,
  );
}

function StatusClip() {
  const player = usePlayerControls();
  const { current } = player;
  const { data: lyrics } = useLyrics(current);
  const [length, setLength] = useState(15);
  const [startMs, setStartMs] = useState(0);
  const [available, setAvailable] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const durationMs = current?.durationMs ?? 0;
  const maxStart = Math.max(0, durationMs - length * 1000);

  // Al cambiar de canción, el clip empieza donde va sonando.
  useEffect(() => {
    if (!current) return;
    setStartMs(Math.min(Math.max(0, Math.round(player.getPositionMs() / 1000) * 1000), Math.max(0, current.durationMs - 15_000)));
    setAvailable(null);
    let alive = true;
    void clipAvailable(current.key).then((result) => { if (alive) setAvailable(result); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.key]);

  const excerpt = useMemo(() => {
    if (!lyrics?.synced) return [];
    const end = startMs + length * 1000;
    return lyrics.lines.filter((line) => line.startMs >= startMs - 1500 && line.startMs < end && line.words.trim()).slice(0, 4).map((line) => line.words);
  }, [lyrics, startMs, length]);

  const make = async () => {
    if (!current) return;
    setBusy(true);
    try {
      await makeStatusClip(current, excerpt, Math.min(startMs, maxStart), length * 1000);
    } catch (error) {
      player.flash(error instanceof Error && error.message ? error.message : "No se pudo crear el clip.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card icon={<Clapperboard className="h-6 w-6" />} tone="bg-rose-500/15 text-rose-300" title="Clip para estados"
      description="Un video vertical con la portada, la letra de ese momento y el audio real, listo para WhatsApp o Instagram.">
      {!current ? (
        <p className="text-sm text-sub">Pon una canción primero.</p>
      ) : (
        <div className="space-y-4">
          <Chips label="Duración del clip" value={length} onChange={setLength} options={CLIP_LENGTHS} />
          <label className="block text-sm font-semibold">
            <span className="flex justify-between"><span>Empieza en</span><span className="tabular-nums text-sub">{formatLength(Math.min(startMs, maxStart))} – {formatLength(Math.min(startMs, maxStart) + length * 1000)}</span></span>
            <input type="range" className="onda-range mt-2 w-full" min={0} max={maxStart} step={1000} value={Math.min(startMs, maxStart)}
              onChange={(event) => setStartMs(Number(event.target.value))} aria-label="Inicio del clip" />
          </label>
          {excerpt.length > 0 && <p className="rounded-xl bg-black/25 p-3 text-sm italic leading-6 text-white/80">«{excerpt.join(" / ")}»</p>}
          {available === false ? (
            <p className="text-sm text-amber-200">Para recortar el audio, descarga la canción o escúchala entera una vez (así queda guardada en el teléfono).</p>
          ) : (
            <Primary onClick={() => void make()} busy={busy} disabled={available !== true}>{busy ? "Creando video…" : "Crear y compartir clip"}</Primary>
          )}
        </div>
      )}
    </Card>
  );
}

/* ------------------------------ playlist en común ------------------------------ */

export function SharedPlaylistCard() {
  const { identity, inbox } = useSocial();
  const friends = inbox?.friends ?? [];
  const [friendId, setFriendId] = useState("");
  const selected = friends.find((friend) => friend.id === friendId) ?? friends[0] ?? null;
  return (
    <Card icon={<UsersRound className="h-6 w-6" />} tone="bg-teal-500/15 text-teal-300" title="Playlist en común"
      description="Una lista que compartes con un amigo del chat: los dos añaden canciones y la ven al momento. También la abres desde la conversación con cada amigo.">
      {!identity ? (
        <Primary onClick={() => openChat()}>Crear mi perfil del chat</Primary>
      ) : !friends.length || !selected ? (
        <>
          <p className="mb-3 text-sm text-sub">Agrega a un amigo en el chat para empezar una lista juntos.</p>
          <Primary onClick={() => openChat()}>Abrir el chat</Primary>
        </>
      ) : (
        <div className="space-y-3">
          {friends.length > 1 && (
            <PlaylistSelect label="Amigo" value={selected.id} onChange={setFriendId} options={friends.map((friend) => ({ id: friend.id, name: `Con ${friend.name}` }))} />
          )}
          <SharedPlaylistPanel key={selected.id} friend={selected} myId={identity.id} />
        </div>
      )}
    </Card>
  );
}

/** La playlist en común con un amigo: en su tarjeta y dentro de la conversación del chat. */
export function SharedPlaylistPanel({ friend, myId }: { friend: { id: string; name: string }; myId: string }) {
  const player = usePlayerControls();
  const [items, setItems] = useState<SharedPlaylistItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    const load = () => {
      if (document.visibilityState !== "visible") return;
      getSharedPlaylist(friend.id)
        .then((list) => { if (alive) { setItems(list); setError(null); } })
        .catch((reason: unknown) => { if (alive) setError(reason instanceof Error ? reason.message : "No se pudo cargar."); });
    };
    load();
    // El amigo también la edita: se refresca cada 30 s mientras la miras.
    const timer = window.setInterval(load, 30_000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [friend.id]);

  const edit = async (change: { add?: ChatTrack; remove?: string }) => {
    setBusy(true);
    try { setItems(await editSharedPlaylist(friend.id, change)); setError(null); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "No se pudo guardar."); }
    finally { setBusy(false); }
  };
  const addCurrent = () => {
    const shared = player.current ? chatTrackFrom(player.current) : null;
    if (!shared) { player.flash("Esta canción no se puede compartir."); return; }
    void edit({ add: shared });
  };
  const playAll = (start = 0) => {
    if (!items?.length) return;
    player.play(items.map(trackFromChat), start, `lab:shared:${friend.id}`);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <Primary onClick={addCurrent} busy={busy} disabled={!player.current}>Añadir lo que suena</Primary>
        <Secondary onClick={() => playAll()} disabled={!items?.length}><Play className="h-4 w-4" /> Reproducir ({items?.length ?? 0})</Secondary>
      </div>
      {error && <p role="status" className="text-xs text-amber-200">{error}</p>}
      {items === null && !error ? (
        <p className="text-sm text-sub">Cargando…</p>
      ) : items && items.length === 0 ? (
        <p className="text-sm text-sub">Aún está vacía. Añade la primera canción para {friend.name}.</p>
      ) : (
        <ul className="max-h-72 space-y-1 overflow-y-auto">
          {(items ?? []).map((item, index) => (
            <li key={item.key} className="flex min-w-0 items-center gap-2 rounded-lg p-1.5 hover:bg-white/[0.05]">
              <button type="button" onClick={() => playAll(index)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                <Cover src={item.image} alt="" rounded="rounded" className="h-9 w-9 shrink-0" />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-bold">{item.title}</span>
                  <span className="block truncate text-xs text-sub">{item.artist} · {item.addedBy === myId ? "la añadiste tú" : `la añadió ${friend.name}`}</span>
                </span>
              </button>
              <button type="button" onClick={() => void edit({ remove: item.key })} disabled={busy} aria-label={`Quitar «${item.title}»`}
                className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-sub hover:bg-white/10 hover:text-white"><X className="h-4 w-4" /></button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
