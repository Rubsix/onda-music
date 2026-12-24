"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useMotionValue, useTransform, type PanInfo } from "framer-motion";
import {
  BarChart3,
  Bell,
  ChevronRight,
  CircleHelp,
  Clock3,
  FlaskConical,
  Gift,
  LogIn,
  LogOut,
  PartyPopper,
  Plus,
  Car,
  Radio,
  Server,
  Settings2,
  SquarePen,
} from "lucide-react";
import { Avatar } from "@/components/Chat";
import { Cover } from "@/components/ui";
import { openMailHistory } from "@/components/MailHistoryModal";
import { openPartyMode } from "@/components/PartyMode";
import { useAndroidBack } from "@/hooks/useAndroidBack";
import { apiFetch } from "@/lib/backend";
import { useLabAccess, useLabFeature } from "@/lib/lab/flags";
import { setLabLive } from "@/lib/lab/store";
import { isAndroid } from "@/lib/native";
import { clearClientSession } from "@/lib/session-client";
import { openChat, unreadTotal, useSocial } from "@/lib/social-client";
import { messagePreview } from "@/lib/social-types";
import { pickImage, type SpUser, type View } from "@/lib/types";
import type { Channel } from "@/lib/channel";

/** Canales con el panel lateral de la cuenta. Para la app oficial, añade "android" (nunca "web"). */
export const ACCOUNT_DRAWER_CHANNELS: readonly Channel[] = ["android-test", "android"];

/*
 * Panel lateral de la cuenta (como el de Spotify): sale desde la izquierda al
 * tocar tu foto. Reúne lo que antes llenaba la barra superior del teléfono:
 * tu perfil, ajustes, Jam, Modo fiesta, dedicatorias, tutorial, amigos y mensajes.
 */

let open = false;
const listeners = new Set<() => void>();
function setDrawerOpen(value: boolean) { open = value; for (const listener of listeners) listener(); }
function subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
export const openAccountDrawer = () => setDrawerOpen(true);

function MeAvatar({ me, size }: { me: SpUser; size: number }) {
  const image = pickImage(me.images, "sm");
  if (image) return <Cover src={image} alt="" className={`shrink-0 ${size >= 48 ? "h-12 w-12" : "h-8 w-8"}`} rounded="rounded-full" />;
  return (
    <span className="grid shrink-0 place-items-center rounded-full bg-green font-extrabold text-black" style={{ width: size, height: size, fontSize: size * 0.42 }}>
      {(me.display_name ?? "?")[0]?.toUpperCase()}
    </span>
  );
}

/** Tu foto en la barra superior del teléfono: abre el panel. El punto verde avisa de mensajes sin leer. */
export function AccountDrawerButton({ me }: { me: SpUser }) {
  const social = useSocial();
  const unread = unreadTotal(social.inbox);
  return (
    <button
      type="button"
      onClick={openAccountDrawer}
      aria-label={unread ? `Tu cuenta y mensajes, ${unread} sin leer` : "Tu cuenta y mensajes"}
      className="relative shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green"
    >
      <MeAvatar me={me} size={32} />
      {unread > 0 && <span className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full border-2 border-panel bg-green" />}
    </button>
  );
}

function timeAgo(at: number): string {
  const days = Math.floor((Date.now() - at) / 86_400_000);
  if (days < 1) return new Intl.DateTimeFormat("es-CO", { hour: "numeric", minute: "2-digit" }).format(at);
  return new Intl.DateTimeFormat("es-CO", { day: "numeric", month: "short" }).format(at);
}

export function AccountDrawer({ me, navigate, onSwitchAccount, onStartTutorial }: {
  me: SpUser;
  navigate: (view: View) => void;
  onSwitchAccount?: () => void;
  onStartTutorial?: () => void;
}) {
  const isOpen = useSyncExternalStore(subscribe, () => open, () => false);
  const close = () => setDrawerOpen(false);
  useAndroidBack(isOpen, () => { close(); return true; }, 90);
  if (typeof document === "undefined") return null;
  // En <body>: dentro de la barra superior, su desenfoque de fondo (al bajar, o en
  // Biblioteca) encerraba el panel en la barra y solo se veía un recuadro negro.
  return createPortal(
    <AnimatePresence>
      {isOpen && <DrawerBody me={me} navigate={navigate} onSwitchAccount={onSwitchAccount} onStartTutorial={onStartTutorial} onClose={close} />}
    </AnimatePresence>,
    document.body,
  );
}

function DrawerBody({ me, navigate, onSwitchAccount, onStartTutorial, onClose }: {
  me: SpUser;
  navigate: (view: View) => void;
  onSwitchAccount?: () => void;
  onStartTutorial?: () => void;
  onClose: () => void;
}) {
  const social = useSocial();
  const labAccess = useLabAccess();
  const carMode = useLabFeature("car-mode");
  const panelRef = useRef<HTMLDivElement | null>(null);
  const guest = me.id === "guest";
  const friends = social.inbox?.friends ?? [];
  const requests = social.inbox?.requests.length ?? 0;

  useEffect(() => { panelRef.current?.focus(); }, []);

  /** Cierra el panel y luego hace la acción (así la pantalla nueva no aparece detrás). */
  const then = (action: () => void) => () => { onClose(); window.setTimeout(action, 160); };
  const go = (view: View) => then(() => navigate(view));

  const logout = then(() => {
    clearClientSession();
    onSwitchAccount?.();
    if (isAndroid()) void apiFetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    else void apiFetch("/api/auth/logout").catch(() => null);
  });

  // El fondo se aclara a medida que el panel sale con el dedo.
  const dragX = useMotionValue(0);
  const backdropOpacity = useTransform(dragX, [-360, 0], [0, 1]);
  const onDragEnd = (_: unknown, info: PanInfo) => {
    if (info.offset.x < -70 || info.velocity.x < -400) onClose();
  };

  const item = "flex w-full items-center gap-4 rounded-lg px-3 py-3 text-left text-[15px] font-semibold text-white transition-colors hover:bg-white/[0.06] active:bg-white/10";
  const icon = "h-5 w-5 shrink-0 text-white/80";

  return (
    <div className="fixed inset-0 z-[65]" role="dialog" aria-modal="true" aria-label="Tu cuenta">
      <motion.button
        type="button"
        aria-label="Cerrar el panel"
        onClick={onClose}
        className="absolute inset-0 cursor-default"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.2 }}
      >
        <motion.span aria-hidden="true" className="absolute inset-0 bg-black/60 will-change-[opacity]" style={{ opacity: backdropOpacity }} />
      </motion.button>
      <motion.div
        ref={panelRef}
        tabIndex={-1}
        className="absolute inset-y-0 left-0 flex w-[86%] max-w-[360px] flex-col overflow-hidden bg-[#121212] pt-[env(safe-area-inset-top)] shadow-[20px_0_60px_rgba(0,0,0,0.6)] outline-none will-change-transform"
        style={{ x: dragX }}
        initial={{ x: -400 }}
        animate={{ x: 0 }}
        exit={{ x: -400 }}
        transition={{ type: "tween", duration: 0.24, ease: [0.2, 0.8, 0.2, 1] }}
        drag="x"
        // Sigue al dedo 1:1 hacia la izquierda (antes era elástico y se quedaba atrás);
        // hacia la derecha no se mueve. Al soltar sin cerrar, vuelve a su sitio.
        dragConstraints={{ left: -480, right: 0 }}
        dragElastic={0}
        dragMomentum={false}
        dragSnapToOrigin
        onDragEnd={onDragEnd}
      >
        {/* Perfil */}
        <button type="button" onClick={go({ type: "taste" })} className="flex items-center gap-3 border-b border-white/10 px-4 pb-4 pt-5 text-left">
          <MeAvatar me={me} size={48} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-lg font-extrabold text-white">{guest ? "Modo sin cuenta" : me.display_name ?? me.id}</span>
            <span className="block text-xs text-sub">Ver tu perfil musical</span>
          </span>
        </button>

        <div className="flex-1 overflow-y-auto overscroll-contain px-2 pb-[calc(env(safe-area-inset-bottom)+16px)] pt-2">
          <button type="button" className={item} onClick={go({ type: "taste" })}><BarChart3 className={icon} /> Estadísticas de reproducción</button>
          <button type="button" className={item} onClick={go({ type: "history" })}><Clock3 className={icon} /> Recientes</button>
          <button type="button" className={item} onClick={go({ type: "notifications" })}><Bell className={icon} /> Tus avisos</button>
          <button type="button" className={item} onClick={go({ type: "settings" })}><Settings2 className={icon} /> Configuración</button>

          <div className="mx-3 my-2 h-px bg-white/10" />
          <button type="button" className={item} onClick={then(() => window.dispatchEvent(new CustomEvent("onda:open-jam")))}><Radio className={icon} /> Jam: escuchar juntos</button>
          <button type="button" className={item} onClick={then(openPartyMode)}><PartyPopper className={icon} /> Modo fiesta</button>
          <button type="button" className={item} onClick={then(openMailHistory)}><Gift className={icon} /> Mis dedicatorias</button>
          {carMode && <button type="button" className={item} onClick={then(() => setLabLive({ carModeOpen: true }))}><Car className={icon} /> Modo coche</button>}
          {labAccess !== "none" && <button type="button" className={item} onClick={go({ type: "lab" })}><FlaskConical className={icon} /> {labAccess === "extras" ? "Extras" : "Laboratorio"}</button>}

          {/* Amigos, como la fila de actividad de Spotify */}
          <div className="mx-3 my-2 h-px bg-white/10" />
          <div className="flex gap-3 overflow-x-auto px-3 py-2">
            {friends.slice(0, 8).map((friend) => (
              <button key={friend.id} type="button" onClick={then(() => openChat(friend.id))} className="flex w-16 shrink-0 flex-col items-center gap-1.5">
                <span className="relative">
                  <Avatar name={friend.name} id={friend.id} size={52} />
                  {friend.unread > 0 && <span className="absolute right-0 top-0 h-3.5 w-3.5 rounded-full border-2 border-[#121212] bg-green" />}
                </span>
                <span className="w-full truncate text-center text-[11px] font-bold text-white">{friend.name}</span>
              </button>
            ))}
            <button type="button" onClick={then(() => openChat())} className="flex w-16 shrink-0 flex-col items-center gap-1.5">
              <span className="relative grid h-[52px] w-[52px] place-items-center rounded-full border border-white/20 text-white">
                <Plus className="h-6 w-6" />
                {requests > 0 && <span className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-green px-1 text-[10px] font-extrabold text-black">{requests}</span>}
              </span>
              <span className="w-full text-center text-[11px] font-bold leading-tight text-white">{requests ? "Solicitudes" : "Invitar a amigos"}</span>
            </button>
          </div>

          {/* Mensajes */}
          <div className="mt-1 flex items-center justify-between px-3 py-2">
            <button type="button" onClick={then(() => openChat())} className="flex items-center gap-1 text-lg font-extrabold text-white">
              Mensajes <ChevronRight className="h-5 w-5" />
            </button>
            <button type="button" onClick={then(() => openChat())} aria-label="Nuevo mensaje" className="grid h-9 w-9 place-items-center rounded-full text-white hover:bg-white/10">
              <SquarePen className="h-5 w-5" />
            </button>
          </div>
          {!social.identity ? (
            <button type="button" onClick={then(() => openChat())} className="mx-3 mb-2 w-[calc(100%-24px)] rounded-xl bg-white/[0.06] px-4 py-3 text-left">
              <span className="block text-sm font-bold text-white">Habla con tus amigos en ONDA</span>
              <span className="block text-xs text-sub">Envíales mensajes, canciones e invitaciones a tu Jam.</span>
            </button>
          ) : friends.length === 0 ? (
            <p className="px-3 pb-2 text-sm text-sub">Aún no tienes conversaciones. Invita a un amigo con tu código.</p>
          ) : (
            friends.slice(0, 4).map((friend) => (
              <button key={friend.id} type="button" onClick={then(() => openChat(friend.id))} className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-white/[0.06]">
                <Avatar name={friend.name} id={friend.id} size={44} />
                <span className="min-w-0 flex-1">
                  <span className={`block truncate text-sm ${friend.unread ? "font-extrabold text-white" : "font-bold text-white"}`}>{friend.name}</span>
                  <span className={`block truncate text-xs ${friend.unread ? "text-white" : "text-sub"}`}>
                    {messagePreview(friend.last, social.identity!.id)}{friend.last ? ` · ${timeAgo(friend.last.at)}` : ""}
                  </span>
                </span>
                {friend.unread > 0 && <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-green" />}
              </button>
            ))
          )}
          <button type="button" className={item} onClick={then(() => openChat())}><SquarePen className={icon} /> Nuevo mensaje</button>

          {/* Cuenta */}
          <div className="mx-3 my-2 h-px bg-white/10" />
          {onStartTutorial && <button type="button" className={item} onClick={then(onStartTutorial)}><CircleHelp className={icon} /> Tutorial guiado</button>}
          {isAndroid() && <button type="button" className={item} onClick={then(() => window.dispatchEvent(new Event("onda:settings")))}><Server className={icon} /> Ajustes del servidor</button>}
          <button type="button" className={item} onClick={then(() => onSwitchAccount?.())}>
            <LogIn className={icon} /> {guest ? "Iniciar sesión con mi cuenta" : "Cambiar cuenta de Spotify"}
          </button>
          <button type="button" className={item} onClick={logout}><LogOut className={icon} /> Cerrar sesión</button>
        </div>
      </motion.div>
    </div>
  );
}
