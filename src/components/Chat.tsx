"use client";

import { useLabFeature } from "@/lib/lab/flags";
import { SharedPlaylistPanel } from "@/components/lab/LabStudioCards";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ArrowLeft, Check, Copy, Headphones, ListMusic, ListPlus, MessageCircle, Music, Play, Send, Share2, UserMinus, UserPlus, X } from "lucide-react";
import { Share } from "@capacitor/share";
import { usePlayerControls } from "@/hooks/player-context";
import { useAndroidBack } from "@/hooks/useAndroidBack";
import { getPersistedJamGuestSnapshot, getPersistedJamHostSnapshot, parsePersistedJamGuest, parsePersistedJamHost, subscribePersistedJamGuest, subscribePersistedJamHost } from "@/lib/jam-links";
import { isAndroid } from "@/lib/native";
import {
  addFriend,
  capturePendingFriend,
  chatTrackFrom,
  createSocialProfile,
  fetchMessages,
  refreshInbox,
  removeSocialFriend,
  renameSocialProfile,
  respondFriendRequest,
  sendChatMessage,
  takePendingFriend,
  trackFromChat,
  unreadTotal,
  useSocial,
  type ChatShare,
} from "@/lib/social-client";
import { formatFriendCode, friendInviteUrl, messagePreview, MESSAGE_MAX_CHARS, type ChatFriend, type ChatMessage } from "@/lib/social-types";
import { toast } from "@/lib/toast";

/* --------------------------- abrir / cerrar el chat --------------------------- */

let open = false;
const openListeners = new Set<() => void>();
function setOpen(value: boolean) { open = value; for (const listener of openListeners) listener(); }
function subscribeOpen(listener: () => void) { openListeners.add(listener); return () => { openListeners.delete(listener); }; }

/** Botón de la barra superior con el número de mensajes y solicitudes sin leer. */
export function ChatButton() {
  const social = useSocial();
  const unread = unreadTotal(social.inbox);
  return (
    <button
      type="button"
      onClick={() => setOpen(true)}
      aria-label={unread ? `Chat, ${unread} sin leer` : "Chat con amigos"}
      title="Chat con amigos"
      className="relative grid h-9 w-9 place-items-center rounded-full text-sub transition-colors hover:bg-white/10 hover:text-white"
    >
      <MessageCircle className="h-4.5 w-4.5" />
      {unread > 0 && (
        <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-green px-1 text-[10px] font-extrabold text-black">
          {unread > 9 ? "9+" : unread}
        </span>
      )}
    </button>
  );
}

/** Escucha los eventos del resto de la app y muestra el chat a pantalla completa. */
export function ChatHost({ defaultName }: { defaultName?: string | null }) {
  const isOpen = useSyncExternalStore(subscribeOpen, () => open, () => false);
  const [share, setShare] = useState<ChatShare | null>(null);
  const [pendingCode, setPendingCode] = useState("");
  const [startWith, setStartWith] = useState<string | null>(null);

  useEffect(() => {
    const onOpen = (event: Event) => {
      try { sessionStorage.removeItem("onda.pending.chat"); } catch { /* noop */ }
      setStartWith((event as CustomEvent<string | undefined>).detail ?? null);
      setOpen(true);
    };
    const onShare = (event: Event) => { setShare((event as CustomEvent<ChatShare>).detail); setOpen(true); };
    const onAdd = (event: Event) => { takePendingFriend(); setPendingCode((event as CustomEvent<string>).detail); setOpen(true); };
    window.addEventListener("onda:open-chat", onOpen);
    window.addEventListener("onda:share-to-friend", onShare);
    window.addEventListener("onda:add-friend", onAdd);
    // Enlace de invitación (?amigo=…) al abrir la web, o guardado por la app Android.
    const fromUrl = capturePendingFriend(window.location.search);
    if (fromUrl) {
      const url = new URL(window.location.href);
      url.searchParams.delete("amigo");
      window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    }
    const pending = takePendingFriend();
    if (pending) { setPendingCode(pending); setOpen(true); }
    // Se abrió ONDA tocando el aviso de un mensaje (antes de que esto existiera).
    let pendingChat = "";
    try { pendingChat = sessionStorage.getItem("onda.pending.chat") ?? ""; sessionStorage.removeItem("onda.pending.chat"); } catch { /* noop */ }
    if (pendingChat) { setStartWith(pendingChat); setOpen(true); }
    return () => {
      window.removeEventListener("onda:open-chat", onOpen);
      window.removeEventListener("onda:share-to-friend", onShare);
      window.removeEventListener("onda:add-friend", onAdd);
    };
  }, []);

  const close = useCallback(() => { setOpen(false); setShare(null); setPendingCode(""); setStartWith(null); }, []);
  if (!isOpen) return null;
  return <ChatSheet key={startWith ?? "lista"} startWith={startWith} defaultName={defaultName ?? ""} share={share} clearShare={() => setShare(null)} pendingCode={pendingCode} clearPendingCode={() => setPendingCode("")} onClose={close} />;
}

/* --------------------------------- utilidades --------------------------------- */

export function Avatar({ name, id, size = 40 }: { name: string; id: string; size?: number }) {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  const hue = hash % 360;
  return (
    <span
      aria-hidden="true"
      className="grid shrink-0 place-items-center rounded-full font-extrabold text-black"
      style={{ width: size, height: size, fontSize: size * 0.42, background: `hsl(${hue} 70% 62%)` }}
    >
      {name.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}

function timeLabel(at: number): string {
  const date = new Date(at);
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return new Intl.DateTimeFormat("es-CO", { hour: "numeric", minute: "2-digit" }).format(date);
  return new Intl.DateTimeFormat("es-CO", { day: "numeric", month: "short" }).format(date);
}

function shareLabel(share: ChatShare): string {
  return share.kind === "jam" ? `tu Jam${share.jam.title ? ` «${share.jam.title}»` : ""}` : `«${share.track.title}»`;
}

async function shareInvite(code: string) {
  const url = friendInviteUrl(code);
  const text = `Agrégame en el chat de ONDA. Mi código es ${formatFriendCode(code)}.`;
  try {
    if (isAndroid()) { await Share.share({ title: "Agrégame en ONDA", text, url }); return; }
    if (typeof navigator.share === "function") { await navigator.share({ title: "Agrégame en ONDA", text, url }); return; }
    await navigator.clipboard.writeText(`${text} ${url}`);
    toast("Invitación copiada");
  } catch { /* el usuario canceló */ }
}

function useCurrentJam(): ChatShare | null {
  const host = useSyncExternalStore(subscribePersistedJamHost, getPersistedJamHostSnapshot, () => null);
  const guest = useSyncExternalStore(subscribePersistedJamGuest, getPersistedJamGuestSnapshot, () => null);
  return useMemo(() => {
    const session = parsePersistedJamHost(host) ?? parsePersistedJamGuest(guest);
    return session ? { kind: "jam", jam: { code: session.code, hostName: session.hostName, title: null } } : null;
  }, [host, guest]);
}

/* ----------------------------------- hoja ----------------------------------- */

function ChatSheet({ startWith, defaultName, share, clearShare, pendingCode, clearPendingCode, onClose }: {
  startWith: string | null;
  defaultName: string;
  share: ChatShare | null;
  clearShare: () => void;
  pendingCode: string;
  clearPendingCode: () => void;
  onClose: () => void;
}) {
  const social = useSocial();
  const [chatWith, setChatWith] = useState<string | null>(startWith);
  const friend = social.inbox?.friends.find((item) => item.id === chatWith) ?? null;

  useAndroidBack(true, () => { if (chatWith) setChatWith(null); else onClose(); return true; }, 80);
  useEffect(() => { void refreshInbox(); }, []);

  return (
    <div role="dialog" aria-modal="true" aria-label="Chat con amigos" className="fixed inset-0 z-[70] flex justify-center bg-black/70 md:p-6" onClick={onClose}>
      <div className="flex h-full w-full max-w-lg flex-col overflow-hidden bg-[#121212] pt-[env(safe-area-inset-top)] md:rounded-2xl md:border md:border-white/10" onClick={(event) => event.stopPropagation()}>
        {!social.identity ? (
          <Setup defaultName={defaultName} onClose={onClose} />
        ) : friend ? (
          <Conversation friend={friend} myId={social.identity.id} share={share} clearShare={clearShare} onBack={() => setChatWith(null)} onJoinJam={onClose} />
        ) : (
          <FriendList
            share={share}
            clearShare={clearShare}
            pendingCode={pendingCode}
            clearPendingCode={clearPendingCode}
            onOpenChat={setChatWith}
            onClose={onClose}
          />
        )}
      </div>
    </div>
  );
}

function Header({ title, onBack, onClose, children }: { title: React.ReactNode; onBack?: () => void; onClose?: () => void; children?: React.ReactNode }) {
  return (
    <div className="flex h-14 shrink-0 items-center gap-2 border-b border-white/10 px-2">
      {onBack && (
        <button type="button" onClick={onBack} aria-label="Volver" className="grid h-10 w-10 place-items-center rounded-full text-white hover:bg-white/10">
          <ArrowLeft className="h-5 w-5" />
        </button>
      )}
      <div className="min-w-0 flex-1 px-1">{title}</div>
      {children}
      {onClose && (
        <button type="button" onClick={onClose} aria-label="Cerrar el chat" className="grid h-10 w-10 place-items-center rounded-full text-sub hover:bg-white/10 hover:text-white">
          <X className="h-5 w-5" />
        </button>
      )}
    </div>
  );
}

/* ------------------------------- crear perfil ------------------------------- */

function Setup({ defaultName, onClose }: { defaultName: string; onClose: () => void }) {
  const [name, setName] = useState(defaultName.slice(0, 32));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const create = async () => {
    setBusy(true); setError("");
    try { await createSocialProfile(name); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "No se pudo crear tu perfil."); }
    finally { setBusy(false); }
  };
  return (
    <>
      <Header title={<p className="font-extrabold text-white">Chat</p>} onClose={onClose} />
      <form className="flex flex-1 flex-col justify-center gap-4 p-6" onSubmit={(event) => { event.preventDefault(); void create(); }}>
        <div className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-green/15 text-green"><MessageCircle className="h-8 w-8" /></div>
        <div className="text-center">
          <h2 className="text-xl font-extrabold text-white">Habla con tus amigos en ONDA</h2>
          <p className="mt-1 text-sm text-sub">Envíales mensajes, canciones e invitaciones a tu Jam. Tus amigos te agregan con un código.</p>
        </div>
        <label className="text-xs font-bold text-sub" htmlFor="chat-name">¿Cómo te verán tus amigos?</label>
        <input id="chat-name" value={name} maxLength={32} onChange={(event) => setName(event.target.value)} placeholder="Tu nombre"
          className="rounded-xl bg-white/10 px-4 py-3 text-white outline-none placeholder:text-sub/60 focus:ring-2 focus:ring-green" />
        {error && <p className="text-sm text-red-300">{error}</p>}
        <button type="submit" disabled={busy || !name.trim()} className="rounded-full bg-green py-3 font-extrabold text-black disabled:opacity-40">
          {busy ? "Creando…" : "Empezar"}
        </button>
        <p className="text-center text-[11px] text-sub/70">Tu perfil del chat vive en este dispositivo y no usa tu cuenta de Spotify.</p>
      </form>
    </>
  );
}

/* ------------------------------ lista de amigos ------------------------------ */

function FriendList({ share, clearShare, pendingCode, clearPendingCode, onOpenChat, onClose }: {
  share: ChatShare | null;
  clearShare: () => void;
  pendingCode: string;
  clearPendingCode: () => void;
  onOpenChat: (id: string) => void;
  onClose: () => void;
}) {
  const social = useSocial();
  const identity = social.identity!;
  const inbox = social.inbox;
  const [code, setCode] = useState(pendingCode);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const [copied, setCopied] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(identity.name);
  const [sendingTo, setSendingTo] = useState<string | null>(null);

  const add = useCallback(async (raw: string) => {
    setAdding(true); setNotice(null);
    try {
      const result = await addFriend(raw);
      setCode("");
      setNotice({
        text: result.status === "requested" ? `Le enviamos tu solicitud a ${result.friend.name}. Podrán hablar cuando la acepte.`
          : result.status === "friends" ? `¡${result.friend.name} y tú ya son amigos!`
          : `${result.friend.name} ya es tu amigo.`,
      });
    } catch (cause) {
      setNotice({ text: cause instanceof Error ? cause.message : "No se pudo agregar.", error: true });
    } finally { setAdding(false); }
  }, []);

  // Llegó desde un enlace de invitación: agregar directamente.
  useEffect(() => {
    if (!pendingCode) return;
    clearPendingCode();
    void add(pendingCode);
  }, [pendingCode, clearPendingCode, add]);

  const pick = async (item: ChatFriend) => {
    if (!share) { onOpenChat(item.id); return; }
    setSendingTo(item.id);
    try {
      await sendChatMessage(item.id, share);
      toast(`Enviado a ${item.name}`);
      clearShare();
      onOpenChat(item.id);
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : "No se pudo enviar");
    } finally { setSendingTo(null); }
  };

  const copyCode = async () => {
    try { await navigator.clipboard.writeText(formatFriendCode(identity.code)); setCopied(true); window.setTimeout(() => setCopied(false), 1500); }
    catch { toast(formatFriendCode(identity.code)); }
  };

  return (
    <>
      <Header title={<p className="font-extrabold text-white">Chat</p>} onClose={onClose} />
      <div className="flex-1 overflow-y-auto pb-[env(safe-area-inset-bottom)]">
        {share && (
          <div className="m-3 flex items-center gap-3 rounded-xl bg-green/15 px-3 py-2.5">
            {share.kind === "jam" ? <Headphones className="h-5 w-5 shrink-0 text-green" /> : <Music className="h-5 w-5 shrink-0 text-green" />}
            <p className="min-w-0 flex-1 text-sm font-bold text-white">Elige a quién enviar {shareLabel(share)}</p>
            <button type="button" onClick={clearShare} className="text-xs font-bold text-sub hover:text-white">Cancelar</button>
          </div>
        )}

        {/* Mi código y agregar amigos */}
        <section className="m-3 rounded-2xl bg-white/[0.05] p-4">
          <div className="flex items-center gap-3">
            <Avatar name={identity.name} id={identity.id} size={44} />
            <div className="min-w-0 flex-1">
              {renaming ? (
                <form className="flex gap-1.5" onSubmit={(event) => {
                  event.preventDefault();
                  void renameSocialProfile(name).then(() => setRenaming(false)).catch((cause: Error) => toast(cause.message));
                }}>
                  <input autoFocus value={name} maxLength={32} onChange={(event) => setName(event.target.value)} aria-label="Tu nombre en el chat"
                    className="min-w-0 flex-1 rounded-lg bg-white/10 px-2 py-1 text-sm text-white outline-none focus:ring-1 focus:ring-green" />
                  <button type="submit" className="rounded-lg bg-green px-2.5 text-xs font-extrabold text-black">Listo</button>
                </form>
              ) : (
                <button type="button" onClick={() => setRenaming(true)} className="truncate text-left font-extrabold text-white" title="Cambiar tu nombre">{identity.name}</button>
              )}
              <p className="text-xs text-sub">Tu código: <span className="font-mono font-bold tracking-wider text-white">{formatFriendCode(identity.code)}</span></p>
            </div>
            <button type="button" onClick={() => void copyCode()} aria-label="Copiar mi código" className="grid h-9 w-9 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20">
              {copied ? <Check className="h-4 w-4 text-green" /> : <Copy className="h-4 w-4" />}
            </button>
            <button type="button" onClick={() => void shareInvite(identity.code)} aria-label="Invitar a un amigo" className="grid h-9 w-9 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20">
              <Share2 className="h-4 w-4" />
            </button>
          </div>
          <form className="mt-3 flex gap-2" onSubmit={(event) => { event.preventDefault(); if (code.trim()) void add(code); }}>
            <input value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} maxLength={60} placeholder="Código de tu amigo" aria-label="Código de tu amigo"
              autoCapitalize="characters" autoComplete="off" spellCheck={false}
              className="min-w-0 flex-1 rounded-xl bg-white/10 px-3 py-2.5 font-mono text-sm tracking-wider text-white outline-none placeholder:font-sans placeholder:tracking-normal placeholder:text-sub/60 focus:ring-2 focus:ring-green" />
            <button type="submit" disabled={adding || !code.trim()} className="flex items-center gap-1.5 rounded-xl bg-green px-3.5 text-sm font-extrabold text-black disabled:opacity-40">
              <UserPlus className="h-4 w-4" /> Agregar
            </button>
          </form>
          {notice && <p className={`mt-2 text-xs ${notice.error ? "text-red-300" : "text-green"}`}>{notice.text}</p>}
        </section>

        {social.error && !inbox && <p className="mx-4 my-2 text-sm text-red-300">{social.error}</p>}

        {inbox && inbox.requests.length > 0 && (
          <section className="mx-3 mb-3">
            <h3 className="px-1 pb-1.5 text-xs font-extrabold uppercase tracking-wider text-sub">Solicitudes</h3>
            {inbox.requests.map((request) => (
              <div key={request.id} className="flex items-center gap-3 rounded-xl px-2 py-2">
                <Avatar name={request.name} id={request.id} />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-bold text-white">{request.name}</p>
                  <p className="text-xs text-sub">Quiere ser tu amigo</p>
                </div>
                <button type="button" onClick={() => void respondFriendRequest(request.id, true).catch((cause: Error) => toast(cause.message))} className="rounded-full bg-green px-3 py-1.5 text-xs font-extrabold text-black">Aceptar</button>
                <button type="button" onClick={() => void respondFriendRequest(request.id, false).catch((cause: Error) => toast(cause.message))} aria-label={`Rechazar a ${request.name}`} className="grid h-8 w-8 place-items-center rounded-full text-sub hover:bg-white/10 hover:text-white"><X className="h-4 w-4" /></button>
              </div>
            ))}
          </section>
        )}

        <section className="mx-3 mb-6">
          <h3 className="px-1 pb-1.5 text-xs font-extrabold uppercase tracking-wider text-sub">Amigos</h3>
          {!inbox ? (
            <p className="px-2 py-6 text-center text-sm text-sub">{social.error ? "" : "Cargando…"}</p>
          ) : inbox.friends.length === 0 ? (
            <p className="px-2 py-6 text-center text-sm text-sub">Aún no tienes amigos aquí. Comparte tu código o escribe el de un amigo.</p>
          ) : (
            inbox.friends.map((item) => (
              <button key={item.id} type="button" disabled={sendingTo !== null} onClick={() => void pick(item)}
                className="flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left transition-colors hover:bg-white/[0.06] disabled:opacity-60">
                <Avatar name={item.name} id={item.id} size={46} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    <p className="min-w-0 flex-1 truncate font-bold text-white">{item.name}</p>
                    {item.last && <span className={`shrink-0 text-[11px] ${item.unread ? "font-bold text-green" : "text-sub"}`}>{timeLabel(item.last.at)}</span>}
                  </div>
                  <div className="flex items-center gap-2">
                    <p className={`min-w-0 flex-1 truncate text-sm ${item.unread ? "font-bold text-white" : "text-sub"}`}>{messagePreview(item.last, identity.id)}</p>
                    {share ? (
                      <span className="shrink-0 rounded-full bg-green px-2.5 py-0.5 text-[11px] font-extrabold text-black">{sendingTo === item.id ? "Enviando…" : "Enviar"}</span>
                    ) : item.unread > 0 && (
                      <span className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-green px-1.5 text-[11px] font-extrabold text-black">{item.unread}</span>
                    )}
                  </div>
                </div>
              </button>
            ))
          )}
          {inbox && inbox.sent.length > 0 && (
            <div className="mt-3 space-y-1">
              {inbox.sent.map((item) => (
                <div key={item.id} className="flex items-center gap-3 px-2 py-1.5 opacity-70">
                  <Avatar name={item.name} id={item.id} size={32} />
                  <p className="min-w-0 flex-1 truncate text-sm text-sub">Esperando a que <span className="font-bold text-white">{item.name}</span> acepte</p>
                  <button type="button" onClick={() => void removeSocialFriend(item.id).catch((cause: Error) => toast(cause.message))} className="text-xs font-bold text-sub hover:text-white">Cancelar</button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </>
  );
}

/* ------------------------------- conversación ------------------------------- */

const CHAT_POLL_MS = 3_000;

function Conversation({ friend, myId, share, clearShare, onBack, onJoinJam }: {
  friend: ChatFriend;
  myId: string;
  share: ChatShare | null;
  clearShare: () => void;
  onBack: () => void;
  onJoinJam: () => void;
}) {
  const player = usePlayerControls();
  const currentJam = useCurrentJam();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [readAt, setReadAt] = useState(friend.readAt);
  const [loading, setLoading] = useState(true);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const sharedOn = useLabFeature("shared-playlist");
  const [sharedOpen, setSharedOpen] = useState(false);
  const lastAtRef = useRef(0);
  const listRef = useRef<HTMLDivElement | null>(null);

  // Carga y luego pide solo lo nuevo cada pocos segundos mientras la conversación está abierta.
  useEffect(() => {
    let alive = true;
    lastAtRef.current = 0;
    setMessages([]);
    setLoading(true);
    const load = async () => {
      if (document.visibilityState !== "visible" && lastAtRef.current) return;
      try {
        const data = await fetchMessages(friend.id, lastAtRef.current);
        if (!alive) return;
        setReadAt(data.readAt);
        if (data.messages.length) {
          lastAtRef.current = data.messages.at(-1)!.at;
          setMessages((previous) => {
            const known = new Set(previous.map((item) => item.id));
            return [...previous, ...data.messages.filter((item) => !known.has(item.id))];
          });
        }
      } catch { /* se reintenta en la siguiente vuelta */ }
      finally { if (alive) setLoading(false); }
    };
    void load().then(() => void refreshInbox());
    const timer = window.setInterval(() => void load(), CHAT_POLL_MS);
    return () => { alive = false; window.clearInterval(timer); };
  }, [friend.id]);

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages.length]);

  const push = (message: ChatMessage) => {
    lastAtRef.current = Math.max(lastAtRef.current, message.at);
    setMessages((previous) => (previous.some((item) => item.id === message.id) ? previous : [...previous, message]));
  };

  const send = async (input: Parameters<typeof sendChatMessage>[1]) => {
    setSending(true);
    try { push(await sendChatMessage(friend.id, input)); return true; }
    catch (cause) { toast(cause instanceof Error ? cause.message : "No se pudo enviar"); return false; }
    finally { setSending(false); }
  };

  const sendText = async () => {
    const value = text.trim();
    if (!value || sending) return;
    if (await send({ kind: "text", text: value })) setText("");
  };

  const nowPlaying = player.current ? chatTrackFrom(player.current) : null;
  const lastMine = [...messages].reverse().find((item) => item.from === myId);

  return (
    <>
      <Header
        onBack={onBack}
        title={(
          <div className="flex items-center gap-2.5">
            <Avatar name={friend.name} id={friend.id} size={34} />
            <p className="truncate font-extrabold text-white">{friend.name}</p>
          </div>
        )}
      >
        {sharedOn && (
          <button type="button" onClick={() => setSharedOpen((open) => !open)} aria-pressed={sharedOpen} aria-label={`Playlist en común con ${friend.name}`} title="Playlist en común"
            className={`grid h-10 w-10 place-items-center rounded-full hover:bg-white/10 ${sharedOpen ? "text-green" : "text-sub hover:text-white"}`}>
            <ListMusic className="h-4.5 w-4.5" />
          </button>
        )}
        <button type="button" onClick={() => setConfirmRemove(true)} aria-label={`Eliminar a ${friend.name} de tus amigos`} title="Eliminar amigo" className="grid h-10 w-10 place-items-center rounded-full text-sub hover:bg-white/10 hover:text-white">
          <UserMinus className="h-4.5 w-4.5" />
        </button>
      </Header>

      {sharedOn && sharedOpen && (
        <div className="max-h-[55%] shrink-0 overflow-y-auto border-b border-white/10 bg-teal-500/[0.06] px-4 py-3">
          <p className="mb-2 text-sm font-extrabold text-white">Playlist en común con {friend.name}</p>
          <SharedPlaylistPanel friend={friend} myId={myId} />
        </div>
      )}

      {confirmRemove && (
        <div className="flex items-center gap-2 border-b border-white/10 bg-red-500/10 px-4 py-2.5 text-sm">
          <p className="min-w-0 flex-1 text-white">¿Eliminar a {friend.name}? Ya no podrán escribirse.</p>
          <button type="button" onClick={() => setConfirmRemove(false)} className="px-2 text-xs font-bold text-sub">No</button>
          <button type="button" onClick={() => void removeSocialFriend(friend.id).then(onBack).catch((cause: Error) => toast(cause.message))} className="rounded-full bg-red-500 px-3 py-1 text-xs font-extrabold text-white">Eliminar</button>
        </div>
      )}

      <div ref={listRef} className="flex-1 space-y-1.5 overflow-y-auto px-3 py-3">
        {loading && !messages.length && <p className="py-10 text-center text-sm text-sub">Cargando…</p>}
        {!loading && !messages.length && (
          <p className="py-10 text-center text-sm text-sub">Envíale un mensaje, una canción o una invitación a tu Jam.</p>
        )}
        {messages.map((message, index) => {
          const mine = message.from === myId;
          const showTime = index === 0 || message.at - messages[index - 1].at > 10 * 60_000;
          return (
            <div key={message.id}>
              {showTime && <p className="py-2 text-center text-[11px] text-sub/70">{timeLabel(message.at)}</p>}
              <div className={`flex ${mine ? "justify-end" : "justify-start"}`}>
                <MessageBubble message={message} mine={mine} onJoinJam={onJoinJam} player={player} />
              </div>
              {mine && message.id === lastMine?.id && readAt >= message.at && (
                <p className="pr-1 pt-0.5 text-right text-[10px] text-sub">Visto</p>
              )}
            </div>
          );
        })}
      </div>

      {share && (
        <div className="flex items-center gap-2 border-t border-white/10 bg-green/10 px-3 py-2 text-sm">
          <p className="min-w-0 flex-1 truncate text-white">¿Enviar {shareLabel(share)}?</p>
          <button type="button" onClick={clearShare} className="px-2 text-xs font-bold text-sub">No</button>
          <button type="button" disabled={sending} onClick={() => void send(share).then((done) => { if (done) clearShare(); })} className="rounded-full bg-green px-3 py-1 text-xs font-extrabold text-black">Enviar</button>
        </div>
      )}

      <div className="shrink-0 border-t border-white/10 px-3 pb-[calc(env(safe-area-inset-bottom)+10px)] pt-2">
        <div className="mb-2 flex gap-2 overflow-x-auto">
          {nowPlaying && (
            <button type="button" disabled={sending} onClick={() => void send({ kind: "track", track: nowPlaying })}
              className="flex shrink-0 items-center gap-1.5 rounded-full border border-white/15 px-3 py-1.5 text-xs font-bold text-white hover:bg-white/10 disabled:opacity-50">
              <Music className="h-3.5 w-3.5 text-green" /> Enviar lo que suena
            </button>
          )}
          {currentJam && (
            <button type="button" disabled={sending} onClick={() => void send(currentJam)}
              className="flex shrink-0 items-center gap-1.5 rounded-full border border-white/15 px-3 py-1.5 text-xs font-bold text-white hover:bg-white/10 disabled:opacity-50">
              <Headphones className="h-3.5 w-3.5 text-green" /> Invitar a mi Jam
            </button>
          )}
          {!currentJam && (
            <button type="button" onClick={() => { onJoinJam(); window.dispatchEvent(new CustomEvent("onda:open-jam")); }}
              className="flex shrink-0 items-center gap-1.5 rounded-full border border-white/15 px-3 py-1.5 text-xs font-bold text-sub hover:bg-white/10 hover:text-white">
              <Headphones className="h-3.5 w-3.5" /> Empezar un Jam
            </button>
          )}
        </div>
        <form className="flex items-end gap-2" onSubmit={(event) => { event.preventDefault(); void sendText(); }}>
          <textarea
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !isAndroid()) { event.preventDefault(); void sendText(); } }}
            rows={1}
            maxLength={MESSAGE_MAX_CHARS}
            placeholder="Escribe un mensaje"
            aria-label="Mensaje"
            className="max-h-32 min-h-[42px] min-w-0 flex-1 resize-none rounded-2xl bg-white/10 px-4 py-2.5 text-sm text-white outline-none placeholder:text-sub/60 focus:ring-2 focus:ring-green"
          />
          <button type="submit" disabled={sending || !text.trim()} aria-label="Enviar mensaje" className="grid h-[42px] w-[42px] shrink-0 place-items-center rounded-full bg-green text-black disabled:opacity-40">
            <Send className="h-4.5 w-4.5" />
          </button>
        </form>
      </div>
    </>
  );
}

function MessageBubble({ message, mine, onJoinJam, player }: {
  message: ChatMessage;
  mine: boolean;
  onJoinJam: () => void;
  player: ReturnType<typeof usePlayerControls>;
}) {
  const bubble = mine ? "bg-green text-black" : "bg-white/10 text-white";
  if (message.kind === "jam" && message.jam) {
    const jam = message.jam;
    return (
      <div className="w-64 max-w-[85%] overflow-hidden rounded-2xl border border-green/30 bg-gradient-to-br from-green/25 to-white/[0.04] p-3">
        <div className="flex items-center gap-2.5">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-green text-black"><Headphones className="h-5 w-5" /></span>
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-wider text-green">Jam</p>
            <p className="truncate text-sm font-extrabold text-white">{jam.title ?? `Jam de ${jam.hostName}`}</p>
          </div>
        </div>
        <p className="mt-2 text-xs text-white/75">{mine ? "Invitaste a escuchar juntos." : `${jam.hostName} te invita a escuchar juntos.`}</p>
        {!mine && (
          <button type="button" onClick={() => { onJoinJam(); window.dispatchEvent(new CustomEvent("onda:join-jam", { detail: jam.code })); }}
            className="mt-2.5 w-full rounded-full bg-green py-2 text-sm font-extrabold text-black">
            Unirme al Jam
          </button>
        )}
        {message.text && <p className="mt-2 whitespace-pre-wrap break-words text-sm text-white">{message.text}</p>}
      </div>
    );
  }
  if (message.kind === "track" && message.track) {
    const track = message.track;
    return (
      <div className={`w-64 max-w-[85%] rounded-2xl p-2.5 ${mine ? "bg-green/20" : "bg-white/10"}`}>
        <div className="flex items-center gap-2.5">
          {track.image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={track.image} alt="" className="h-12 w-12 shrink-0 rounded-md object-cover" />
          ) : (
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-md bg-white/10"><Music className="h-5 w-5 text-sub" /></span>
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-extrabold text-white">{track.title}</p>
            <p className="truncate text-xs text-sub">{track.artist}</p>
          </div>
        </div>
        <div className="mt-2 flex gap-1.5">
          <button type="button" onClick={() => player.play([trackFromChat(track)], 0, null)} className="flex flex-1 items-center justify-center gap-1 rounded-full bg-white py-1.5 text-xs font-extrabold text-black">
            <Play className="h-3.5 w-3.5 fill-current" /> Escuchar
          </button>
          <button type="button" onClick={() => { player.addToQueue(trackFromChat(track)); toast("Añadida a la cola"); }} aria-label="Añadir a la cola" className="grid w-9 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20">
            <ListPlus className="h-4 w-4" />
          </button>
        </div>
      </div>
    );
  }
  return <p className={`max-w-[80%] whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-sm ${bubble}`}>{message.text}</p>;
}
