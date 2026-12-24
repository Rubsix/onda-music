"use client";

import { useLabAccess } from "@/lib/lab/flags";
import { AudioWaveform, Bell, Check, FlaskConical, ChevronDown, ChevronLeft, ChevronRight, Download, Folder, FolderInput, Heart, History, Home, Library, Pencil, Pin, PinOff, Plus, Search, Sparkles, Trash2, Users, X } from "lucide-react";
import AiPlaylistSheet from "@/components/AiPlaylistSheet";
import { arrangeLibrary, createFolder, deleteFolder, folderOf, moveToFolder, renameFolder, togglePin, useLibraryOrganization, type LibraryFolder } from "@/lib/library-organization";
import { useOfflineIndex } from "@/lib/offline";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import useSWR from "swr";
import { sp, spAllFast } from "@/lib/api";
import { useClientSession } from "@/lib/session-client";
import { useUnreadArtistNotificationCount } from "@/lib/artist-notification-state";
import { getTasteScopeId } from "@/lib/taste-profile";
import { getLocalPlaylistById, restorePlaylist, useLocalPlaylists, useTrash, type CustomPlaylist } from "@/hooks/useLocalPlaylists";
import { isYouTubeOnlyTrack } from "@/lib/youtube-search";
import { useDismiss } from "@/hooks/useDismiss";
import { toast } from "@/lib/toast";
import {
  pickImage,
  type Paging,
  type SpAlbumLite,
  type SpArtist,
  type SpPlaylist,
  type Track,
  type View,
} from "@/lib/types";
import { Chip, Cover } from "@/components/ui";
import { SpotifyLogo } from "@/components/Login";
import { useWebDesktop } from "@/lib/surface";

export const myPlaylistsFetcher = () => spAllFast<SpPlaylist>("me/playlists?limit=100", 500);

/** Clave en localStorage para el alto elegido de «Tu biblioteca» (en px). */
export const LIBRARY_HEIGHT_STORAGE_KEY = "onda.sidebar-library-height.v1";
/** Alto mínimo de la sección «Tu biblioteca»: cabecera + filtros + un par de filas. */
export const LIBRARY_MIN_HEIGHT = 160;
/** Tope cuando aún no se puede medir el layout (p. ej. jsdom o primer render). */
export const LIBRARY_MAX_FALLBACK = 1200;

/** Limita un alto pedido entre el mínimo y el máximo disponible. */
export function clampLibraryHeight(height: number, maxHeight: number): number {
  const max = Number.isFinite(maxHeight) && maxHeight >= LIBRARY_MIN_HEIGHT ? maxHeight : LIBRARY_MAX_FALLBACK;
  return Math.min(Math.max(Math.round(height), LIBRARY_MIN_HEIGHT), max);
}

function loadLibraryHeight(): number | null {
  try {
    const raw = window.localStorage.getItem(LIBRARY_HEIGHT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed >= LIBRARY_MIN_HEIGHT ? Math.round(parsed) : null;
  } catch {
    return null;
  }
}


type Filter = "playlists" | "albums" | "artists";

/** Menu contextual de playlists LOCALES del sidebar (renombrar / eliminar).
    Portaleado a body, mismo patron que TrackMenu (inmune a transforms). */
/** Fijar y mover a carpeta: lo mismo que el menú de «Tu biblioteca» en el móvil. */
function OrganizeActions({ libId, isFolder = false, onDone }: { libId: string; isFolder?: boolean; onDone: () => void }) {
  const org = useLibraryOrganization();
  const [picking, setPicking] = useState(false);
  const item = "flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-white hover:bg-white/10";
  const pinned = org.pins.includes(libId);
  const current = folderOf(org, libId);
  if (picking) {
    return (
      <div className="max-h-64 overflow-y-auto">
        {org.folders.map((folder) => (
          <button key={folder.id} type="button" className={item} onClick={() => { moveToFolder(libId, folder.id); toast(`Movida a «${folder.name}»`); onDone(); }}>
            <Folder className="h-4 w-4" /> <span className="truncate">{folder.name}</span>{current?.id === folder.id && <Check className="ml-auto h-4 w-4 text-green" />}
          </button>
        ))}
        <button type="button" className={item} onClick={() => { createFolder("Nueva carpeta", libId); toast("Carpeta creada"); onDone(); }}>
          <Plus className="h-4 w-4" /> Nueva carpeta
        </button>
        {current && (
          <button type="button" className={item} onClick={() => { moveToFolder(libId, null); onDone(); }}>
            <FolderInput className="h-4 w-4" /> Sacar de «{current.name}»
          </button>
        )}
      </div>
    );
  }
  return (
    <>
      <button type="button" className={item} onClick={() => { if (!togglePin(libId)) toast("Solo puedes fijar 4 elementos."); onDone(); }}>
        {pinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />} {pinned ? "Desfijar" : "Fijar arriba"}
      </button>
      {!isFolder && (
        <button type="button" className={item} onClick={(event) => { event.stopPropagation(); setPicking(true); }}>
          <FolderInput className="h-4 w-4" /> Mover a carpeta
        </button>
      )}
    </>
  );
}

function LocalPlaylistMenu({ pl, title, libId, folderId, x, y, onClose }: { pl?: CustomPlaylist; title: string; libId?: string; folderId?: string; x: number; y: number; onClose: () => void }) {
  const { updatePlaylist, deletePlaylist } = useLocalPlaylists();
  const [mode, setMode] = useState<"items" | "rename">("items");
  const [name, setName] = useState(pl?.name ?? title);
  const [armDelete, setArmDelete] = useState(false);
  const item = "flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-white hover:bg-white/10";

  const doDelete = async () => {
    if (!pl) return;
    const snapshot = getLocalPlaylistById(pl.id);
    await deletePlaylist(pl.id);
    onClose();
    if (snapshot) {
      toast(`Playlist «${snapshot.name}» eliminada`, {
        action: { label: "Deshacer", fn: () => restorePlaylist(snapshot) },
      });
    }
  };

  return createPortal(
    <div
      className="fixed z-[100] w-60 rounded-xl border border-white/10 bg-[#282828] p-1.5 text-left shadow-[0_18px_50px_rgba(0,0,0,0.65)]"
      style={{ left: x, top: y }}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <p className="truncate px-3 py-2 text-[11px] font-bold uppercase tracking-wider text-green">{pl?.name ?? title}</p>
      {mode === "items" ? (
        <>
          {libId && <OrganizeActions libId={libId} isFolder={Boolean(folderId)} onDone={onClose} />}
          {folderId && (<>
          <button type="button" onClick={() => setMode("rename")} className={item}>
            <Pencil className="h-4 w-4" /> Renombrar carpeta
          </button>
          <button type="button" onClick={() => { deleteFolder(folderId); toast("Carpeta eliminada. Su contenido sigue en tu biblioteca."); onClose(); }} className={`${item} text-red-400 hover:text-red-300`}>
            <Trash2 className="h-4 w-4" /> Eliminar carpeta
          </button>
          </>)}
          {pl && (<>
          <button type="button" onClick={() => setMode("rename")} className={item}>
            <Pencil className="h-4 w-4" /> Renombrar
          </button>
          <button
            type="button"
            onClick={() => (armDelete ? void doDelete() : setArmDelete(true))}
            className={`${item} text-red-400 hover:text-red-300`}
          >
            <Trash2 className="h-4 w-4" /> {armDelete ? "¿Seguro? Toca de nuevo" : "Eliminar"}
          </button>
          </>)}
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            if (folderId) { renameFolder(folderId, name); onClose(); return; }
            if (!pl) return;
            void updatePlaylist(pl.id, { name: name.trim() });
            toast(`Renombrada a «${name.trim()}»`);
            onClose();
          }}
          className="space-y-1.5 p-1.5"
        >
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-label="Nombre nuevo"
            className="h-8 w-full rounded-md border border-white/20 bg-black/60 px-2 text-xs text-white outline-none focus:border-green"
          />
          <div className="flex gap-1.5">
            <button type="submit" className="flex-1 rounded-md bg-green py-1.5 text-xs font-bold text-black hover:bg-green-hi">
              Guardar
            </button>
            <button type="button" onClick={onClose} className="rounded-md border border-white/20 px-2 py-1.5 text-xs text-sub hover:text-white">
              Cancelar
            </button>
          </div>
        </form>
      )}
    </div>,
    document.body,
  );
}

export default function Sidebar({ view, onNavigate }: { view: View; onNavigate: (v: View) => void }) {
  const labAccess = useLabAccess();
  const labEnabled = labAccess !== "none";
  const labLabel = labAccess === "extras" ? "Extras" : "Laboratorio";
  // En la web de escritorio el logo, Inicio y Buscar viven en la barra superior global.
  const webDesktop = useWebDesktop();
  const offlineCount = useOfflineIndex().length;
  const unreadNotifications = useUnreadArtistNotificationCount();
  const { trash } = useTrash();
  const [filter, setFilter] = useState<Filter>("playlists");
  const [collapsed, setCollapsed] = useState(false);

  /* Alto vertical de «Tu biblioteca»: null = automático (ocupa todo el
     espacio restante del sidebar). Al arrastrar el tirador se fija un alto
     en px que se guarda en localStorage; doble clic lo restablece. */
  const asideRef = useRef<HTMLElement | null>(null);
  const navRef = useRef<HTMLDivElement | null>(null);
  const libraryRef = useRef<HTMLDivElement | null>(null);
  const [libraryHeight, setLibraryHeight] = useState<number | null>(() =>
    typeof window === "undefined" ? null : loadLibraryHeight(),
  );
  const [libraryLimits, setLibraryLimits] = useState({ max: LIBRARY_MAX_FALLBACK, natural: LIBRARY_MAX_FALLBACK });
  const [draggingLibrary, setDraggingLibrary] = useState(false);
  const libraryDragRef = useRef<{ startY: number; startHeight: number; pointerId: number; lastHeight: number } | null>(null);

  /** Topes de alto de la biblioteca, medidos con rects:
      · `max`: todo el alto del sidebar (menos el gap superior de 8px). La
        biblioteca puede subir hasta ahí y, al hacerlo, cubre el menú de
        navegación como un cajón.
      · `natural`: el espacio que queda por debajo del menú. Se usa para saber
        cuándo la biblioteca está tapando la navegación. */
  const measureLibraryLimits = useCallback(() => {
    const aside = asideRef.current;
    const nav = navRef.current;
    if (!aside || aside.clientHeight <= 0) return { max: LIBRARY_MAX_FALLBACK, natural: LIBRARY_MAX_FALLBACK };
    const max = aside.clientHeight - 8 >= LIBRARY_MIN_HEIGHT ? aside.clientHeight - 8 : LIBRARY_MAX_FALLBACK;
    const natural =
      nav != null
        ? aside.getBoundingClientRect().bottom - nav.getBoundingClientRect().bottom - 8
        : LIBRARY_MAX_FALLBACK;
    return { max, natural: natural >= LIBRARY_MIN_HEIGHT ? natural : LIBRARY_MAX_FALLBACK };
  }, []);

  useEffect(() => {
    const update = () => setLibraryLimits(measureLibraryLimits());
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [measureLibraryLimits, collapsed]);

  /* Alto que realmente se renderiza: si la ventana se achica, el alto
     guardado se limita al espacio disponible sin perder el valor elegido
     (al volver a agrandar la ventana, la sección recupera su tamaño). */
  const effectiveLibraryHeight =
    libraryHeight != null ? clampLibraryHeight(libraryHeight, libraryLimits.max) : null;

  /* La biblioteca tapa el menú de navegación cuando supera el espacio libre
     bajo él (modo cajón). Entonces ofrecemos una salida clara. */
  const libraryCoversNav = effectiveLibraryHeight != null && effectiveLibraryHeight > libraryLimits.natural;

  /* Limpia el cursor/selección global si el componente se desmonta a mitad de un arrastre. */
  useEffect(
    () => () => {
      if (libraryDragRef.current) {
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
      }
    },
    [],
  );

  const applyLibraryHeight = useCallback(
    (height: number | null) => {
      const next = height === null ? null : clampLibraryHeight(height, measureLibraryLimits().max);
      setLibraryHeight(next);
      try {
        if (next === null) window.localStorage.removeItem(LIBRARY_HEIGHT_STORAGE_KEY);
        else window.localStorage.setItem(LIBRARY_HEIGHT_STORAGE_KEY, String(next));
      } catch {
        /* almacenamiento no disponible */
      }
    },
    [measureLibraryLimits],
  );

  /* Esc cierra el modo cajón: la biblioteca vuelve al espacio bajo el menú. */
  useEffect(() => {
    if (!libraryCoversNav) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        applyLibraryHeight(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [libraryCoversNav, applyLibraryHeight]);

  const onLibraryResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();
    const current = effectiveLibraryHeight ?? (libraryRef.current?.offsetHeight || LIBRARY_MIN_HEIGHT);
    libraryDragRef.current = { startY: e.clientY, startHeight: current, pointerId: e.pointerId, lastHeight: current };
    setDraggingLibrary(true);
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      /* jsdom / navegadores sin captura: el move sigue llegando al tirador */
    }
    document.body.style.cursor = "ns-resize";
    document.body.style.userSelect = "none";
  };

  const onLibraryResizePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = libraryDragRef.current;
    if (!drag || e.pointerId !== drag.pointerId) return;
    /* El tirador está en el borde superior: subir el ratón agranda, bajarlo achica. */
    const next = clampLibraryHeight(drag.startHeight + (drag.startY - e.clientY), measureLibraryLimits().max);
    drag.lastHeight = next;
    setLibraryHeight(next);
  };

  const endLibraryResize = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = libraryDragRef.current;
    if (!drag || e.pointerId !== drag.pointerId) return;
    libraryDragRef.current = null;
    setDraggingLibrary(false);
    try {
      e.currentTarget.releasePointerCapture?.(e.pointerId);
    } catch {
      /* sin captura activa */
    }
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
    try {
      window.localStorage.setItem(LIBRARY_HEIGHT_STORAGE_KEY, String(drag.lastHeight));
    } catch {
      /* almacenamiento no disponible */
    }
  };

  const onLibraryResizeKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const current = effectiveLibraryHeight ?? (libraryRef.current?.offsetHeight || LIBRARY_MIN_HEIGHT);
    const step = e.shiftKey ? 40 : 16;
    let next: number;
    switch (e.key) {
      case "ArrowUp":
        next = current + step;
        break;
      case "ArrowDown":
        next = current - step;
        break;
      case "PageUp":
        next = current + 80;
        break;
      case "PageDown":
        next = current - 80;
        break;
      case "Home":
        next = LIBRARY_MIN_HEIGHT;
        break;
      case "End":
        next = measureLibraryLimits().max;
        break;
      default:
        return;
    }
    e.preventDefault();
    applyLibraryHeight(next);
  };
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  useDismiss(createOpen, () => setCreateOpen(false), 96);
  const [newPlaylistName, setNewPlaylistName] = useState("");
  const [createCollaborative, setCreateCollaborative] = useState(false);
  const cs = useClientSession();
  const uk = cs?.userId ?? cs?.mode ?? "srv";
  const { playlists: allLocalPlaylists, createPlaylist, addTrackToPlaylist } = useLocalPlaylists();
  const accountScope = getTasteScopeId();
  const localPlaylists = allLocalPlaylists.filter(
    (playlist) => !playlist.managed || playlist.ownerUserId === accountScope,
  );
  const [aiOpen, setAiOpen] = useState(false);
  const [plMenu, setPlMenu] = useState<{ x: number; y: number; pl?: CustomPlaylist; title: string; libId?: string; folderId?: string } | null>(null);
  const organization = useLibraryOrganization();
  const [openFolders, setOpenFolders] = useState<Set<string>>(() => new Set());
  /** Item del sidebar sobre el que hay una cancion arrastrada (feedback visual). */
  const [dropKey, setDropKey] = useState<string | null>(null);

  /* Soltar una cancion arrastrada desde una tabla. */
  const handleDropTrack = async (it: SidebarItem, track: Track) => {
    if (Boolean(it.local?.managed)) return;
    if (it.local) {
      if ((it.local.spotifyId || it.local.id.startsWith("spotify:playlist:")) && isYouTubeOnlyTrack(track)) {
        toast("Las canciones de YouTube solo se pueden añadir a playlists locales de ONDA.");
        return;
      }
      try {
        await addTrackToPlaylist(it.local.id, track);
        toast(`Añadida a «${it.local.name}»`);
      } catch (e) {
        toast(`No se pudo añadir: ${(e as Error).message || "inténtalo de nuevo."}`);
      }
      return;
    }
    if (!track.uri) {
      toast(
        isYouTubeOnlyTrack(track)
          ? "Las canciones de YouTube solo se pueden añadir a playlists de ONDA."
          : "Esta canción no tiene URI de Spotify; solo se puede añadir a playlists de ONDA.",
      );
      return;
    }
    if (it.view.type !== "playlist") return;
    try {
      await sp(`playlists/${it.view.id}/items`, {
        method: "POST",
        body: JSON.stringify({ uris: [track.uri] }),
      });
      toast(`Añadida a «${it.title}» en Spotify`);
    } catch (e) {
      toast(`Spotify rechazó el cambio: ${(e as Error).message}`);
    }
  };

  useEffect(() => {
    if (!plMenu) return;
    const close = () => setPlMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPlMenu(null);
    };
    document.addEventListener("click", close);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("click", close);
      document.removeEventListener("keydown", onKey);
    };
  }, [plMenu]);

  const { data: playlists, error: plError } = useSWR(`my-playlists:${uk}`, myPlaylistsFetcher);
  const { data: albums } = useSWR(filter === "albums" ? `my-albums:${uk}` : null, () =>
    spAllFast<{ album: SpAlbumLite }>("me/albums?limit=100", 500),
  );
  const { data: artists } = useSWR(filter === "artists" ? `my-artists:${uk}` : null, () =>
    sp<{ artists: Paging<SpArtist> }>("me/following?type=artist&limit=50").then((d) => d.artists.items),
  );

  const handleCreateNew = async () => {
    setCreateError(null);
    setCreating(true);
    const num = localPlaylists.length + (playlists?.length || 0) + 1;
    const title = newPlaylistName.trim() || `Mi Playlist n.º ${num}`;
    try {
      const id = await createPlaylist(
        title,
        createCollaborative ? "Playlist colaborativa · una canción por turno." : "",
        null,
        { collaborative: createCollaborative },
      );
      setCreateOpen(false);
      setNewPlaylistName("");
      onNavigate({ type: "playlist", id });
    } catch (e) {
      setCreateError((e as Error).message || "No se pudo crear la playlist en Spotify.");
    } finally {
      setCreating(false);
    }
  };

  const linkedIds = new Set(localPlaylists.map((p) => p.spotifyId).filter(Boolean));
  const spotifyPlaylistsItems = (playlists ?? []).filter((p) => !linkedIds.has(p.id)).map((p) => ({
    key: p.id,
    libId: `pl:${p.id}`,
    view: { type: "playlist", id: p.id } as View,
    title: p.name,
    sub: `Playlist · ${p.owner?.display_name ?? "Spotify"}`,
    image: pickImage(p.images, "sm"),
    round: false,
  }));

  type SidebarItem = {
    key: string;
    view: View;
    title: string;
    sub: string;
    image: string | null;
    round: boolean;
    /** Playlist local (permite el menu contextual y el drop de canciones). */
    local?: CustomPlaylist;
    /** Id de «Tu biblioteca» (lp:/pl:/al:) para fijar y agrupar en carpetas. */
    libId?: string;
  };

  const localPlaylistsItems: SidebarItem[] = localPlaylists.map((p) => ({
    key: p.id,
    libId: `lp:${p.id}`,
    view: { type: "playlist", id: p.id } as View,
    title: p.name,
    sub: `${p.spotifyId ? "Spotify" : "Solo ONDA"} · ${p.tracks.length} ${p.tracks.length === 1 ? "canción" : "canciones"}`,
    image: p.image,
    round: false,
    local: p,
  }));

  const items: SidebarItem[] =
    filter === "playlists"
      ? [...localPlaylistsItems, ...spotifyPlaylistsItems]
      : filter === "albums"
        ? (albums ?? []).map(({ album }) => ({
            key: album.id ?? album.name,
            libId: album.id ? `al:${album.id}` : undefined,
            view: { type: "album", id: album.id ?? "" } as View,
            title: album.name,
            sub: `Álbum · ${(album.artists ?? []).map((a) => a.name).join(", ")}`,
            image: pickImage(album.images, "sm"),
            round: false,
          }))
        : (artists ?? []).map((a) => ({
            key: a.id,
            view: { type: "artist", id: a.id } as View,
            title: a.name,
            sub: "Artista",
            image: pickImage(a.images, "sm"),
            round: true,
          }));

  const loading =
    (filter === "playlists" && !playlists && !plError && localPlaylists.length === 0) ||
    (filter === "albums" && !albums) ||
    (filter === "artists" && !artists);

  return (
    <>
    <aside
      ref={asideRef}
      aria-label="Navegación principal"
      className={`relative hidden min-h-0 shrink-0 flex-col gap-2 transition-[width] duration-200 lg:flex ${
        collapsed ? "w-[80px]" : "w-[300px] xl:w-[340px]"
      }`}
    >
      <div ref={navRef} data-tour="navigation" className={`rounded-lg bg-panel py-3 ${collapsed ? "px-2" : "px-3"}`}>
        <div className={`mb-1 flex items-center py-2 ${collapsed ? "justify-center gap-1" : "justify-between px-3"}`}>
          <div className={`flex min-w-0 items-center ${collapsed ? "justify-center" : "gap-2.5"}`}>
            {!webDesktop && <SpotifyLogo className={`${collapsed ? "h-6 w-6" : "h-7 w-7"} shrink-0 text-green`} />}
            {!collapsed && <span className="text-lg font-extrabold tracking-tight">{webDesktop ? "Menú" : "ONDA"}</span>}
          </div>
          <button
            type="button"
            onClick={() => {
              setCollapsed((value) => !value);
              if (!collapsed) setFilter("playlists");
            }}
            title={collapsed ? "Expandir menú" : "Contraer menú"}
            aria-label={collapsed ? "Expandir menú lateral" : "Contraer menú lateral"}
            aria-expanded={!collapsed}
            className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-sub transition-colors hover:bg-white/10 hover:text-white"
          >
            {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
          </button>
        </div>
        {(
          [
            { type: "home", label: "Inicio", Icon: Home },
            { type: "search", label: "Buscar", Icon: Search },
            { type: "notifications", label: "Notificaciones", Icon: Bell },
          ] as const
        ).filter(({ type }) => !webDesktop || (type !== "home" && type !== "search")).map(({ type, label, Icon }) => (
          <button
            key={type}
            type="button"
            onClick={() => onNavigate({ type })}
            title={collapsed ? label : undefined}
            aria-label={type === "notifications" && unreadNotifications > 0 ? `${label}: ${unreadNotifications} sin leer` : label}
            className={`flex w-full items-center rounded-md py-2.5 text-[15px] font-bold transition-colors ${
              collapsed ? "justify-center px-0" : "gap-4 px-3"
            } ${view.type === type ? "text-white" : "text-sub hover:text-white"}`}
          >
            <span className="relative grid h-6 w-6 shrink-0 place-items-center">
              <Icon className="h-6 w-6" strokeWidth={view.type === type ? 2.6 : 2} />
              {type === "notifications" && collapsed && unreadNotifications > 0 && (
                <span className="absolute -right-2 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-green px-1 text-[11px] font-extrabold text-black">
                  {unreadNotifications > 99 ? "99+" : unreadNotifications}
                </span>
              )}
            </span>
            {!collapsed && <span>{label}</span>}
            {type === "notifications" && !collapsed && unreadNotifications > 0 && (
              <span className="ml-auto grid h-5 min-w-5 place-items-center rounded-full bg-green px-1.5 text-[11px] font-extrabold text-black">
                {unreadNotifications > 99 ? "99+" : unreadNotifications}
              </span>
            )}
          </button>
        ))}

        <button
          type="button"
          onClick={() => onNavigate({ type: "dj" })}
          title={collapsed ? "DJ Livi · IA" : undefined}
          aria-label="DJ Livi · IA"
          className={`mt-1 flex w-full items-center rounded-xl py-2.5 text-[15px] font-extrabold transition-all ${
            collapsed ? "justify-center px-0" : "gap-4 px-3"
          } ${
            view.type === "dj"
              ? "bg-gradient-to-r from-emerald-500/20 via-cyan-500/20 to-indigo-500/20 text-cyan-200 ring-1 ring-cyan-400/40"
              : "text-cyan-300/90 hover:bg-white/[0.06] hover:text-white"
          }`}
        >
          <span className="livi-orb grid h-6 w-6 shrink-0 place-items-center rounded-full">
            <Sparkles className="h-3.5 w-3.5 text-black" />
          </span>
          {!collapsed && (
            <>
              <span>DJ Livi · IA</span>
              <span className="ml-auto rounded-full bg-cyan-400/20 px-2 py-0.5 text-[11px] font-black uppercase tracking-wider text-cyan-300">
                Chat
              </span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={() => onNavigate({ type: "history" })}
          title={collapsed ? "Historial de canciones" : undefined}
          aria-label="Historial de canciones"
          className={`mt-1 flex w-full items-center rounded-md py-2.5 text-[15px] font-bold transition-colors ${
            collapsed ? "justify-center px-0" : "gap-4 px-3"
          } ${view.type === "history" ? "text-white" : "text-sub hover:text-white"}`}
        >
          <History className="h-6 w-6 shrink-0" strokeWidth={view.type === "history" ? 2.6 : 2} />
          {!collapsed && <span>Historial</span>}
        </button>

        <button
          type="button"
          onClick={() => onNavigate({ type: "offline" })}
          title={collapsed ? "Sin conexión" : undefined}
          aria-label="Sin conexión"
          className={`mt-1 flex w-full items-center rounded-md py-2.5 text-[15px] font-bold transition-colors ${
            collapsed ? "justify-center px-0" : "gap-4 px-3"
          } ${view.type === "offline" ? "text-white" : "text-sub hover:text-white"}`}
        >
          <span className="relative grid h-6 w-6 shrink-0 place-items-center">
            <Download className="h-6 w-6" strokeWidth={view.type === "offline" ? 2.6 : 2} />
            {collapsed && offlineCount > 0 && (
              <span className="absolute -right-2 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-green px-1 text-[11px] font-extrabold text-black">
                {offlineCount > 99 ? "99+" : offlineCount}
              </span>
            )}
          </span>
          {!collapsed && <span>Sin conexión</span>}
          {!collapsed && offlineCount > 0 && (
            <span className="ml-auto grid h-5 min-w-5 place-items-center rounded-full bg-green px-1.5 text-[11px] font-extrabold text-black">
              {offlineCount > 99 ? "99+" : offlineCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => onNavigate({ type: "djmix" })}
          title={collapsed ? "Mezclador DJ" : undefined}
          aria-label="Mezclador DJ"
          className={`mt-1 flex w-full items-center rounded-md py-2.5 text-[15px] font-bold transition-colors ${
            collapsed ? "justify-center px-0" : "gap-4 px-3"
          } ${view.type === "djmix" ? "text-white" : "text-sub hover:text-white"}`}
        >
          <span className="grid h-6 w-6 shrink-0 place-items-center">
            <AudioWaveform className="h-6 w-6" strokeWidth={view.type === "djmix" ? 2.6 : 2} />
          </span>
          {!collapsed && <span>Mezclador</span>}
        </button>

        {labEnabled && (
          <button
            type="button"
            onClick={() => onNavigate({ type: "lab" })}
            title={collapsed ? labLabel : undefined}
            aria-label={labLabel}
            className={`mt-1 flex w-full items-center rounded-md py-2.5 text-[15px] font-bold transition-colors ${
              collapsed ? "justify-center px-0" : "gap-4 px-3"
            } ${view.type === "lab" ? "text-white" : "text-sub hover:text-white"}`}
          >
            <span className="grid h-6 w-6 shrink-0 place-items-center">
              <FlaskConical className="h-6 w-6" strokeWidth={view.type === "lab" ? 2.6 : 2} />
            </span>
            {!collapsed && <span>{labLabel}</span>}
          </button>
        )}

        <button
          type="button"
          onClick={() => onNavigate({ type: "trash" })}
          title={collapsed ? "Papelera" : undefined}
          aria-label="Papelera"
          className={`mt-1 flex w-full items-center rounded-md py-2.5 text-[15px] font-bold transition-colors ${
            collapsed ? "justify-center px-0" : "gap-4 px-3"
          } ${view.type === "trash" ? "text-white" : "text-sub hover:text-white"}`}
        >
          <span className="relative grid h-6 w-6 shrink-0 place-items-center">
            <Trash2 className="h-6 w-6" strokeWidth={view.type === "trash" ? 2.6 : 2} />
            {collapsed && trash.length > 0 && (
              <span className="absolute -right-2 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-amber-400 px-1 text-[11px] font-extrabold text-black">
                {trash.length > 99 ? "99+" : trash.length}
              </span>
            )}
          </span>
          {!collapsed && <span>Papelera</span>}
          {!collapsed && trash.length > 0 && (
            <span className="ml-auto grid h-5 min-w-5 place-items-center rounded-full bg-amber-400 px-1.5 text-[11px] font-extrabold text-black">
              {trash.length > 99 ? "99+" : trash.length}
            </span>
          )}
        </button>
      </div>

      {/* La biblioteca se ancla abajo y puede subir por encima del menú:
          cuando lo supera, se dibuja delante (modo cajón) con sombra. */}
      <div
        ref={libraryRef}
        data-testid="library-panel"
        style={effectiveLibraryHeight != null ? { height: effectiveLibraryHeight } : undefined}
        className={`z-20 flex flex-col rounded-lg bg-panel pt-1 ${
          effectiveLibraryHeight != null
            ? /* Anclado al fondo del sidebar: al aumentar el alto crece hacia
                 ARRIBA (el borde superior sigue al ratón), nunca desborda
                 por debajo. */
              "absolute inset-x-0 bottom-0 flex-none"
            : "min-h-0 flex-1"
        } ${libraryCoversNav ? "shadow-[0_-14px_30px_rgba(0,0,0,0.6)] ring-1 ring-white/10" : ""} ${collapsed ? "px-1" : ""}`}
      >
        {/* Tirador vertical: arrastra para hacer «Tu biblioteca» más grande
            (hacia arriba) o más pequeña (hacia abajo). Doble clic restablece
            el tamaño automático. También funciona con el teclado. */}
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label="Ajustar tamaño de Tu biblioteca"
          aria-valuemin={LIBRARY_MIN_HEIGHT}
          aria-valuemax={libraryLimits.max}
          aria-valuenow={effectiveLibraryHeight ?? libraryLimits.natural}
          aria-valuetext={
            effectiveLibraryHeight != null
              ? `Alto de Tu biblioteca: ${effectiveLibraryHeight} píxeles${libraryCoversNav ? " (cubre el menú)" : ""}`
              : "Tu biblioteca ocupa todo el espacio disponible"
          }
          tabIndex={0}
          title="Arrastra para hacer Tu biblioteca más grande o más pequeña · Doble clic para restablecer"
          data-testid="library-resize-handle"
          onPointerDown={onLibraryResizePointerDown}
          onPointerMove={onLibraryResizePointerMove}
          onPointerUp={endLibraryResize}
          onPointerCancel={endLibraryResize}
          onKeyDown={onLibraryResizeKeyDown}
          onDoubleClick={(e) => {
            e.preventDefault();
            applyLibraryHeight(null);
          }}
          className="group relative z-10 flex h-4 shrink-0 cursor-ns-resize touch-none select-none items-center justify-center outline-none"
        >
          <span
            aria-hidden="true"
            className={`h-1 w-10 rounded-full transition-colors ${
              draggingLibrary
                ? "bg-green"
                : "bg-white/25 group-hover:bg-green/80 group-focus-visible:bg-green"
            }`}
          />
        </div>
        {libraryCoversNav && !collapsed && (
          <div
            data-testid="library-covers-nav"
            className="mx-5 mb-2 flex items-center justify-between gap-2 rounded-md bg-white/[0.06] px-2.5 py-1.5 text-[11px] font-semibold text-sub"
          >
            <span>La biblioteca cubre el menú</span>
            <button
              type="button"
              onClick={() => applyLibraryHeight(null)}
              className="shrink-0 font-bold text-green transition-colors hover:text-white"
            >
              Restablecer
            </button>
          </div>
        )}
        <div className={`mb-3 flex items-center text-sub ${collapsed ? "justify-center gap-1 px-1" : "justify-between px-5"}`}>
          <div className={`flex items-center ${collapsed ? "justify-center" : "gap-2.5"}`} title={collapsed ? "Tu biblioteca" : undefined}>
            <Library className="h-6 w-6 shrink-0" />
            {!collapsed && <span className="text-[15px] font-bold">Tu biblioteca</span>}
          </div>
          {!collapsed && (
            <button
              type="button"
              title="Playlist con IA"
              aria-label="Crear playlist con IA"
              onClick={() => setAiOpen(true)}
              className="ml-auto mr-1 grid h-8 w-8 shrink-0 place-items-center rounded-full text-emerald-300 transition-colors hover:bg-white/10 hover:text-emerald-200"
            >
              <Sparkles className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            title={creating ? "Creando en Spotify…" : "Crear nueva playlist en Spotify"}
            aria-label="Crear nueva playlist"
            disabled={creating}
            onClick={() => {
              setNewPlaylistName("");
              setCreateCollaborative(false);
              setCreateError(null);
              setCreateOpen(true);
            }}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-sub transition-colors hover:bg-white/10 hover:text-white disabled:animate-pulse"
          >
            <Plus className="h-5 w-5" />
          </button>
        </div>
        {!collapsed && createError && (
          <p className="mx-4 mb-2 rounded-lg border border-red-400/20 bg-red-400/10 px-3 py-2 text-[11px] leading-relaxed text-red-200">
            {createError}
          </p>
        )}

        {!collapsed && (
          <div className="no-scrollbar flex gap-2 overflow-x-auto px-4 pb-3">
            <Chip active={filter === "playlists"} onClick={() => setFilter("playlists")}>Playlists</Chip>
            <Chip active={filter === "albums"} onClick={() => setFilter("albums")}>Álbumes</Chip>
            <Chip active={filter === "artists"} onClick={() => setFilter("artists")}>Artistas</Chip>
          </div>
        )}

        <div className={`min-h-0 flex-1 overflow-y-auto pb-3 ${collapsed ? "px-1" : "px-2"}`}>
          {filter === "playlists" && (
            <button
              type="button"
              onClick={() => onNavigate({ type: "liked" })}
              title={collapsed ? "Tus me gusta" : undefined}
              aria-label="Tus me gusta"
              className={`flex w-full items-center rounded-md p-2 text-left transition-colors hover:bg-hover ${
                collapsed ? "justify-center" : "gap-3"
              } ${view.type === "liked" ? "bg-hover" : ""}`}
            >
              <span className="grid h-12 w-12 shrink-0 place-items-center rounded-[4px] bg-gradient-to-br from-liked-1 to-liked-2">
                <Heart className="h-5 w-5 fill-white text-white" />
              </span>
              {!collapsed && (
                <span className="min-w-0">
                  <span className={`block truncate text-[15px] font-medium ${view.type === "liked" ? "text-green" : ""}`}>
                    Tus me gusta
                  </span>
                  <span className="block truncate text-sm text-sub">Playlist · Spotify</span>
                </span>
              )}
            </button>
          )}

          {!collapsed && filter === "playlists" && cs?.mode === "profile" && (
            <p role="note" className="mx-2 mb-2 rounded-lg border border-amber-300/20 bg-amber-300/[0.06] px-3 py-2 text-[11px] leading-relaxed text-amber-100/80">
              Estás conectado solo al perfil público. Para ver playlists privadas, cambia a la conexión completa de Spotify.
            </p>
          )}

          {loading &&
            Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className={`flex items-center p-2 ${collapsed ? "justify-center" : "gap-3"}`}>
                <div className="skeleton h-12 w-12 rounded-[4px]" />
                {!collapsed && (
                  <div className="flex-1 space-y-2">
                    <div className="skeleton h-3.5 w-2/3 rounded" />
                    <div className="skeleton h-3 w-1/3 rounded" />
                  </div>
                )}
              </div>
            ))}

          {(() => {
            const renderItem = (it: SidebarItem, pinnedRow = false, nested = false) => {
            const active =
              view.type === it.view.type && "id" in view && "id" in it.view && view.id === it.view.id;
            return (
              <button
                key={it.key}
                type="button"
                title={collapsed ? `${it.title}${it.sub ? ` · ${it.sub}` : ""}` : undefined}
                aria-label={it.title}
                onClick={() => onNavigate(it.view)}
                onContextMenu={(e) => {
                  const editable = it.local && !it.local.managed ? it.local : undefined;
                  if (!editable && !it.libId) return;
                  e.preventDefault();
                  e.stopPropagation();
                  setPlMenu({
                    x: Math.min(e.clientX, window.innerWidth - 260),
                    y: Math.min(e.clientY, window.innerHeight - 240),
                    pl: editable,
                    title: it.title,
                    libId: it.libId,
                  });
                }}
                onDragOver={(e) => {
                  if (filter !== "playlists" || Boolean(it.local?.managed) || !e.dataTransfer.types.includes("application/x-onda-track")) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "copy";
                  setDropKey(it.key);
                }}
                onDragLeave={() => setDropKey((k) => (k === it.key ? null : k))}
                onDrop={(e) => {
                  e.preventDefault();
                  setDropKey(null);
                  if (filter !== "playlists" || Boolean(it.local?.managed)) return;
                  const raw = e.dataTransfer.getData("application/x-onda-track");
                  if (!raw) return;
                  try {
                    void handleDropTrack(it, JSON.parse(raw) as Track);
                  } catch {
                    /* no era una cancion */
                  }
                }}
                className={`flex w-full items-center rounded-md p-2 text-left transition-colors hover:bg-hover ${nested && !collapsed ? "pl-6" : ""} ${
                  collapsed ? "justify-center" : "gap-3"
                } ${active ? "bg-hover" : ""} ${dropKey === it.key ? "bg-green/10 ring-2 ring-green/70" : ""}`}
              >
                <Cover
                  src={it.image}
                  alt={it.title}
                  className="h-12 w-12 shrink-0"
                  rounded={it.round ? "rounded-full" : "rounded-[4px]"}
                />
                {!collapsed && (
                  <span className="min-w-0">
                    <span className={`block truncate text-[15px] font-medium ${active ? "text-green" : ""}`}>
                      {it.title}
                    </span>
                    <span className="flex items-center gap-1 truncate text-sm text-sub">
                      {pinnedRow && <Pin className="h-3 w-3 shrink-0 fill-green text-green" aria-label="Fijada" />}
                      <span className="truncate">{it.sub}</span>
                    </span>
                  </span>
                )}
              </button>
            );
            };
            const renderFolder = (folder: LibraryFolder, folderItems: SidebarItem[], pinnedRow = false) => {
              const open = openFolders.has(folder.id);
              return (
                <div key={`folder:${folder.id}`}>
                  <button
                    type="button"
                    title={collapsed ? folder.name : undefined}
                    aria-expanded={open}
                    onClick={() => setOpenFolders((prev) => {
                      const next = new Set(prev);
                      if (next.has(folder.id)) next.delete(folder.id); else next.add(folder.id);
                      return next;
                    })}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setPlMenu({ x: Math.min(e.clientX, window.innerWidth - 260), y: Math.min(e.clientY, window.innerHeight - 160), title: folder.name, libId: folder.id, folderId: folder.id });
                    }}
                    className={`flex w-full items-center rounded-md p-2 text-left transition-colors hover:bg-hover ${collapsed ? "justify-center" : "gap-3"}`}
                  >
                    <span className="grid h-12 w-12 shrink-0 place-items-center rounded-[4px] bg-[#282828]"><Folder className="h-6 w-6 text-sub" /></span>
                    {!collapsed && (
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-medium">{folder.name}</span>
                        <span className="flex items-center gap-1 truncate text-sm text-sub">
                          {pinnedRow && <Pin className="h-3 w-3 shrink-0 fill-green text-green" aria-label="Fijada" />}
                          Carpeta · {folderItems.length} {folderItems.length === 1 ? "elemento" : "elementos"}
                        </span>
                      </span>
                    )}
                    {!collapsed && <ChevronDown className={`h-4 w-4 text-sub transition-transform ${open ? "" : "-rotate-90"}`} />}
                  </button>
                  {open && folderItems.map((child) => renderItem(child, false, true))}
                </div>
              );
            };
            // Artistas no se organizan (como en Spotify): lista tal cual.
            if (filter === "artists") return items.map((it) => renderItem(it));
            const organizable = items.map((it) => ({ ...it, id: it.libId ?? `raw:${it.key}` }));
            const arranged = arrangeLibrary(organizable, organization);
            return (
              <>
                {arranged.pinned.map((entry) =>
                  "items" in entry && !("view" in entry)
                    ? renderFolder(entry, entry.items.map((id) => organizable.find((it) => it.id === id)).filter((it): it is (typeof organizable)[number] => Boolean(it)), true)
                    : renderItem(entry as SidebarItem, true))}
                {arranged.folders.filter((f) => f.items.length > 0 || filter === "playlists").map(({ folder, items: folderItems }) => renderFolder(folder, folderItems))}
                {arranged.loose.map((it) => renderItem(it))}
              </>
            );
          })()}

          {!collapsed && !loading && items.length === 0 && (
            <p className="px-3 py-4 text-xs leading-relaxed text-dim">
              {filter === "playlists" && plError
                ? "No pudimos leer tus playlists de Spotify."
                : "Aquí no hay nada todavía."}
            </p>
          )}
        </div>
      </div>

      {aiOpen && <AiPlaylistSheet onClose={() => setAiOpen(false)} onCreated={(id) => onNavigate({ type: "playlist", id })} />}
      {plMenu && <LocalPlaylistMenu pl={plMenu.pl} title={plMenu.title} libId={plMenu.libId} folderId={plMenu.folderId} x={plMenu.x} y={plMenu.y} onClose={() => setPlMenu(null)} />}
    </aside>
    {createOpen && createPortal(
      <div className="fixed inset-0 z-[110] grid place-items-center bg-black/75 p-4 backdrop-blur-sm" role="presentation">
        <button type="button" aria-label="Cerrar" onClick={() => setCreateOpen(false)} className="absolute inset-0 cursor-default" />
        <section role="dialog" aria-modal="true" aria-labelledby="create-playlist-title" className="relative w-full max-w-md rounded-3xl border border-white/10 bg-[#171a18] p-5 shadow-2xl sm:p-6">
          <button type="button" aria-label="Cerrar" onClick={() => setCreateOpen(false)} className="tap absolute right-4 top-4 grid h-8 w-8 place-items-center rounded-full text-sub hover:bg-white/10 hover:text-white"><X className="h-4 w-4" /></button>
          <p className="text-[11px] font-extrabold uppercase tracking-[0.2em] text-green-hi">Nueva colección</p>
          <h2 id="create-playlist-title" className="mt-1 text-2xl font-black">Crear playlist</h2>
          <label className="mt-5 block text-xs font-bold text-white/75" htmlFor="new-playlist-name">Nombre</label>
          <input id="new-playlist-name" autoFocus value={newPlaylistName} onChange={(event) => setNewPlaylistName(event.target.value)} maxLength={100} placeholder="Mi Playlist" onKeyDown={(event) => { if (event.key === "Enter" && !creating) void handleCreateNew(); }} className="mt-2 h-11 w-full rounded-xl border border-white/15 bg-black/35 px-3 text-sm outline-none transition-colors placeholder:text-white/30 focus:border-green/60" />
          <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button type="button" aria-pressed={!createCollaborative} onClick={() => setCreateCollaborative(false)} className={`rounded-2xl border p-3 text-left transition-colors ${!createCollaborative ? "border-green/50 bg-green/10" : "border-white/10 bg-white/[0.025] hover:bg-white/[0.06]"}`}>
              <span className="flex items-center gap-2 text-sm font-extrabold">{!createCollaborative && <Check className="h-4 w-4 text-green-hi" />}Personal</span>
              <span className="mt-1 block text-[11px] leading-relaxed text-sub">Solo tú puedes añadir o editar canciones.</span>
            </button>
            <button type="button" aria-pressed={createCollaborative} onClick={() => setCreateCollaborative(true)} className={`rounded-2xl border p-3 text-left transition-colors ${createCollaborative ? "border-amber-200/50 bg-amber-200/10" : "border-white/10 bg-white/[0.025] hover:bg-white/[0.06]"}`}>
              <span className="flex items-center gap-2 text-sm font-extrabold">{createCollaborative && <Check className="h-4 w-4 text-amber-100" />}<Users className="h-4 w-4" /> Colaborativa</span>
              <span className="mt-1 block text-[11px] leading-relaxed text-sub">Crea en Spotify y comparte el enlace para que otros aporten.</span>
            </button>
          </div>
          {createError && <p role="alert" className="mt-3 rounded-xl border border-red-400/20 bg-red-400/10 px-3 py-2 text-xs leading-relaxed text-red-200">{createError}</p>}
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" onClick={() => setCreateOpen(false)} disabled={creating} className="rounded-full border border-white/15 px-4 py-2 text-xs font-bold text-sub hover:text-white disabled:opacity-50">Cancelar</button>
            <button type="button" onClick={() => void handleCreateNew()} disabled={creating} className="inline-flex items-center gap-2 rounded-full bg-green px-5 py-2 text-xs font-extrabold text-black hover:bg-green-hi disabled:opacity-60">{creating ? "Creando…" : createCollaborative ? <><Users className="h-3.5 w-3.5" /> Crear colaborativa</> : "Crear playlist"}</button>
          </div>
          {createCollaborative && <p className="mt-3 text-[11px] leading-relaxed text-white/40">Se creará en Spotify y podrás generar un enlace de invitación para que otras personas añadan canciones. Cada invitación vence en 7 días y requiere una sesión con permisos de escritura.</p>}
        </section>
      </div>,
      document.body,
    )}
    </>
  );
}
