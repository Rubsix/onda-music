"use client";

import { AudioWaveform, ChevronDown, Combine, ChevronRight, Folder, FolderPlus, Heart, Link2, MoreVertical, Pin, Plus, Search, Sparkles, Trash2 } from "lucide-react";
import AiPlaylistSheet from "@/components/AiPlaylistSheet";
import FusionPlaylistSheet from "@/components/FusionPlaylistSheet";
import { useLabFeature } from "@/lib/lab/flags";
import { useAndroidBack } from "@/hooks/useAndroidBack";
import {
  MAX_PINS,
  arrangeLibrary,
  createFolder,
  deleteFolder,
  moveToFolder,
  renameFolder,
  togglePin,
  useLibraryOrganization,
  type LibraryFolder,
} from "@/lib/library-organization";
import { toast } from "@/lib/toast";
import useSWR from "swr";
import { useMemo, useState } from "react";
import { pickImage, type SpAlbumLite, type View } from "@/lib/types";
import { spAllFast } from "@/lib/api";
import { myPlaylistsFetcher } from "@/components/Sidebar";
import { Cover, TableSkeleton } from "@/components/ui";
import { useClientSession } from "@/lib/session-client";
import { getTasteScopeId } from "@/lib/taste-profile";
import { useLocalPlaylists, useTrash } from "@/hooks/useLocalPlaylists";

const norm = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Biblioteca para móvil (en escritorio está en la barra lateral). */
export default function LibraryView({ navigate }: { navigate: (v: View) => void }) {
  const cs = useClientSession();
  const uk = cs?.userId ?? cs?.mode ?? "srv";
  const { playlists: allLocalPlaylists, createPlaylist } = useLocalPlaylists();
  const accountScope = getTasteScopeId();
  const localPlaylists = useMemo(
    () =>
      allLocalPlaylists.filter(
        (playlist) => !playlist.managed || playlist.ownerUserId === accountScope,
      ),
    [allLocalPlaylists, accountScope],
  );
  const { trash } = useTrash();
  const { data: playlists } = useSWR(`my-playlists:${uk}`, myPlaylistsFetcher);
  const { data: albums } = useSWR(`my-albums:${uk}`, () => spAllFast<{ album: SpAlbumLite }>("me/albums?limit=100", 500));

  /* Buscador de la biblioteca: filtra playlists y álbumes guardados por
     nombre/propietario/artista, ignorando acentos y mayúsculas. */
  const [query, setQuery] = useState("");
  const q = norm(query.trim());
  const filteredLocalPlaylists = useMemo(
    () => (q ? localPlaylists.filter((p) => norm(p.name).includes(q)) : localPlaylists),
    [localPlaylists, q],
  );
  const filteredSpotifyPlaylists = useMemo(
    () =>
      q
        ? (playlists ?? []).filter((p) => norm(p.name).includes(q) || norm(p.owner?.display_name ?? "").includes(q))
        : (playlists ?? []),
    [playlists, q],
  );
  const filteredAlbums = useMemo(() => {
    const list = (albums ?? []).map(({ album }) => album).filter((a): a is SpAlbumLite & { id: string } => Boolean(a?.id));
    return q ? list.filter((a) => norm(a.name).includes(q) || norm(a.artists?.map((x) => x.name).join(" ") ?? "").includes(q)) : list;
  }, [albums, q]);
  /* Lista unificada para fijar y agrupar en carpetas (ids con prefijo por tipo). */
  const libraryItems = useMemo<LibraryItem[]>(() => [
    ...filteredLocalPlaylists.map((p) => ({
      id: `lp:${p.id}`, kind: "playlist" as const, name: p.name, image: p.image,
      subtitle: p.managed
        ? `Selección automática de ONDA · ${p.tracks.length} ${p.tracks.length === 1 ? "canción" : "canciones"}`
        : `Playlist creada por ti · ${p.tracks.length} ${p.tracks.length === 1 ? "canción" : "canciones"}`,
      open: () => navigate({ type: "playlist", id: p.id }),
    })),
    ...filteredSpotifyPlaylists.map((p) => ({
      id: `pl:${p.id}`, kind: "playlist" as const, name: p.name, image: pickImage(p.images, "sm"),
      subtitle: `Playlist · ${p.owner?.display_name ?? "Spotify"}`,
      open: () => navigate({ type: "playlist", id: p.id }),
    })),
    ...filteredAlbums.map((album) => ({
      id: `al:${album.id}`, kind: "album" as const, name: album.name, image: pickImage(album.images, "sm"),
      subtitle: `Álbum · ${album.artists?.map((a) => a.name).join(", ") || "Spotify"}`,
      open: () => navigate({ type: "album", id: album.id }),
    })),
  ], [filteredLocalPlaylists, filteredSpotifyPlaylists, filteredAlbums, navigate]);
  const itemsById = useMemo(() => new Map(libraryItems.map((item) => [item.id, item])), [libraryItems]);
  const organization = useLibraryOrganization();
  const arranged = useMemo(() => arrangeLibrary(libraryItems, organization), [libraryItems, organization]);
  const [openFolders, setOpenFolders] = useState<Set<string>>(new Set());
  const toggleFolder = (id: string) => setOpenFolders((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const [menuFor, setMenuFor] = useState<LibraryItem | null>(null);
  const [folderMenu, setFolderMenu] = useState<LibraryFolder | null>(null);
  const noResults = q.length > 0 && filteredLocalPlaylists.length === 0 && filteredSpotifyPlaylists.length === 0 && filteredAlbums.length === 0;

  const [aiOpen, setAiOpen] = useState(false);
  const [fusionOpen, setFusionOpen] = useState(false);
  const labOn = useLabFeature("fusion");
  const handleCreate = async () => {
    const num = (localPlaylists.length || 0) + (playlists?.length || 0) + 1;
    const id = await createPlaylist(`Mi Playlist n.º ${num}`);
    navigate({ type: "playlist", id });
  };

  const [link, setLink] = useState("");
  const [linkErr, setLinkErr] = useState<string | null>(null);
  const openLink = () => {
    const m = link
      .trim()
      .match(/(?:open\.spotify\.com\/(playlist|album|artist|track)\/|spotify:(playlist|album|artist|track):)([A-Za-z0-9]+)/);
    const kind = m?.[1] ?? m?.[2];
    const pid = m?.[3] ?? "";
    if (!m || !kind || pid.length < 10) {
      setLinkErr("Pega un enlace de playlist, álbum o artista de Spotify.");
      return;
    }
    if (kind === "track") {
      setLinkErr("Las canciones sueltas aún no se abren por enlace: busca el título.");
      return;
    }
    setLinkErr(null);
    setLink("");
    navigate({ type: kind, id: pid } as View);
  };

  return (
    <div className="px-2 pt-2">
      <button
        type="button"
        onClick={() => navigate({ type: "djmix" })}
        className="mx-3 mb-3 flex w-[calc(100%-1.5rem)] items-center gap-3 rounded-2xl border border-cyan-400/30 bg-gradient-to-r from-emerald-500/15 to-cyan-500/15 px-4 py-3.5 text-left active:scale-[0.99]"
      >
        <AudioWaveform className="h-6 w-6 shrink-0 text-cyan-300" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-extrabold text-white">Mezclador DJ</span>
          <span className="block text-[11px] text-sub">Transición en vivo entre dos canciones</span>
        </span>
        <span className="text-[11px] font-black uppercase tracking-wider text-cyan-300">Abrir</span>
      </button>
      <div className="mb-4 flex items-center justify-between px-3">
        <h1 className="text-2xl font-extrabold">Tu biblioteca</h1>
        <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setAiOpen(true)}
          aria-label="Playlist con IA"
          className="flex items-center gap-1.5 rounded-full border border-emerald-300/40 bg-emerald-400/10 px-3 py-1 text-xs font-bold text-emerald-200 hover:bg-emerald-400/20"
        >
          <Sparkles className="h-4 w-4" />
          Con IA
        </button>
        {labOn && (
          <button
            type="button"
            onClick={() => setFusionOpen(true)}
            aria-label="Playlist fusión con amigos"
            className="flex items-center gap-1.5 rounded-full border border-violet-300/40 bg-violet-400/10 px-3 py-1 text-xs font-bold text-violet-200 hover:bg-violet-400/20"
          >
            <Combine className="h-4 w-4" />
            Fusión
          </button>
        )}
        <button
          type="button"
          onClick={() => void handleCreate()}
          aria-label="Nueva playlist"
          className="flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-xs font-bold text-white hover:bg-white/20"
        >
          <Plus className="h-4 w-4" />
          Nueva
        </button>
        </div>
      </div>
      {aiOpen && <AiPlaylistSheet onClose={() => setAiOpen(false)} onCreated={(id) => navigate({ type: "playlist", id })} />}
      {fusionOpen && <FusionPlaylistSheet onClose={() => setFusionOpen(false)} onCreated={(id) => { setFusionOpen(false); navigate({ type: "playlist", id }); }} />}
      {cs?.mode === "profile" && (
        <p role="note" className="mx-3 mb-3 rounded-xl border border-amber-300/20 bg-amber-300/[0.06] px-3 py-2 text-xs leading-relaxed text-amber-100/80">
          Estás conectado solo al perfil público. Para ver playlists privadas, cambia a la conexión completa de Spotify.
        </p>
      )}

      <div className="mx-3 mb-3 flex items-center gap-2 rounded-full bg-elev px-4 focus-within:ring-2 focus-within:ring-white">
        <Search className="h-4 w-4 shrink-0 text-sub" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Buscar en tu biblioteca…"
          aria-label="Buscar playlists y álbumes guardados"
          className="h-10 w-full bg-transparent text-sm outline-none placeholder:text-sub"
        />
        {query && (
          <button type="button" aria-label="Limpiar búsqueda" onClick={() => setQuery("")} className="shrink-0 text-sub hover:text-white">✕</button>
        )}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          openLink();
        }}
        className="mx-3 mb-2 flex gap-2"
      >
        <div className="flex flex-1 items-center gap-2 rounded-full bg-elev px-4 focus-within:ring-2 focus-within:ring-white">
          <Link2 className="h-4 w-4 shrink-0 text-sub" />
          <input
            value={link}
            onChange={(e) => setLink(e.target.value)}
            placeholder="Pegar enlace de Spotify…"
            aria-label="Enlace de Spotify"
            className="h-10 w-full bg-transparent text-sm outline-none placeholder:text-sub"
          />
        </div>
        <button
          type="submit"
          className="shrink-0 rounded-full bg-white px-4 text-sm font-bold text-black transition-transform active:scale-95"
        >
          Abrir
        </button>
      </form>
      {linkErr && <p className="mx-3 mb-3 px-1 text-xs text-amber-200">{linkErr}</p>}

      <button
        type="button"
        onClick={() => navigate({ type: "liked" })}
        className="flex w-full items-center gap-3 rounded-md p-2 text-left active:bg-hover"
      >
        <span className="grid h-14 w-14 place-items-center rounded-[4px] bg-gradient-to-br from-liked-1 to-liked-2">
          <Heart className="h-6 w-6 fill-white text-white" />
        </span>
        <span>
          <span className="block font-medium">Tus me gusta</span>
          <span className="block text-sm text-sub">Playlist · Spotify</span>
        </span>
      </button>

      <button
        type="button"
        onClick={() => navigate({ type: "trash" })}
        className="flex w-full items-center gap-3 rounded-md p-2 text-left active:bg-hover"
      >
        <span className="grid h-14 w-14 place-items-center rounded-[4px] bg-white/10">
          <Trash2 className="h-6 w-6 text-sub" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-medium">Papelera</span>
          <span className="block text-sm text-sub">
            {trash.length === 0
              ? "Playlists eliminadas (recuperables 30 días)"
              : `${trash.length} playlist${trash.length > 1 ? "s" : ""} por recuperar`}
          </span>
        </span>
        {trash.length > 0 && (
          <span className="grid h-5 min-w-5 place-items-center rounded-full bg-amber-400 px-1.5 text-[11px] font-extrabold text-black">
            {trash.length}
          </span>
        )}
      </button>

      {/* Playlists locales creadas por el usuario */}
      {noResults && <p className="px-4 py-6 text-center text-sm text-sub">Sin resultados para «{query.trim()}».</p>}

      {/* Fijados, carpetas y el resto (al buscar, lista plana) */}
      {!playlists && localPlaylists.length === 0 && <TableSkeleton count={6} />}
      {q ? (
        libraryItems.map((item) => <LibraryRow key={item.id} item={item} onMenu={() => setMenuFor(item)} />)
      ) : (
        <>
          {arranged.pinned.map((entry) =>
            "items" in entry ? (
              <FolderRow key={entry.id} folder={entry} pinned open={openFolders.has(entry.id)} onToggle={() => toggleFolder(entry.id)} onMenu={() => setFolderMenu(entry)}>
                {entry.items.map((id) => itemsById.get(id)).filter((x): x is LibraryItem => Boolean(x)).map((item) => (
                  <LibraryRow key={item.id} item={item} nested onMenu={() => setMenuFor(item)} />
                ))}
              </FolderRow>
            ) : (
              <LibraryRow key={entry.id} item={entry} pinned onMenu={() => setMenuFor(entry)} />
            ),
          )}
          {arranged.folders.map(({ folder, items }) => (
            <FolderRow key={folder.id} folder={folder} open={openFolders.has(folder.id)} onToggle={() => toggleFolder(folder.id)} onMenu={() => setFolderMenu(folder)}>
              {items.map((item) => <LibraryRow key={item.id} item={item} nested onMenu={() => setMenuFor(item)} />)}
            </FolderRow>
          ))}
          {arranged.loose.filter((item) => item.kind !== "album").map((item) => (
            <LibraryRow key={item.id} item={item} onMenu={() => setMenuFor(item)} />
          ))}
          {arranged.loose.some((item) => item.kind === "album") && (
            <h2 className="mx-3 mb-1 mt-4 px-1 text-xs font-extrabold uppercase tracking-wider text-sub">Álbumes guardados</h2>
          )}
          {arranged.loose.filter((item) => item.kind === "album").map((item) => (
            <LibraryRow key={item.id} item={item} onMenu={() => setMenuFor(item)} />
          ))}
        </>
      )}

      {menuFor && <ItemMenu item={menuFor} folders={organization.folders} pinned={organization.pins.includes(menuFor.id)} onClose={() => setMenuFor(null)} />}
      {folderMenu && <FolderMenu folder={folderMenu} pinned={organization.pins.includes(folderMenu.id)} onClose={() => setFolderMenu(null)} />}
    </div>
  );
}

/* ------------------------- Filas y menús de organización ------------------------- */

interface LibraryItem {
  id: string;
  kind: "playlist" | "album";
  name: string;
  image: string | null | undefined;
  subtitle: string;
  open: () => void;
}

function LibraryRow({ item, pinned = false, nested = false, onMenu }: { item: LibraryItem; pinned?: boolean; nested?: boolean; onMenu: () => void }) {
  return (
    <div className={`flex items-center ${nested ? "pl-6" : ""}`}>
      <button
        type="button"
        onClick={item.open}
        onContextMenu={(e) => { e.preventDefault(); onMenu(); }}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-md p-2 text-left active:bg-hover"
      >
        <Cover src={item.image ?? null} alt={item.name} className="h-14 w-14 shrink-0" rounded={item.kind === "album" ? "rounded-[4px]" : "rounded-[4px]"} />
        <span className="min-w-0">
          <span className="block truncate font-medium">{item.name}</span>
          <span className="flex items-center gap-1 truncate text-sm text-sub">
            {pinned && <Pin className="h-3.5 w-3.5 shrink-0 fill-green text-green" aria-label="Fijado" />}
            <span className="truncate">{item.subtitle}</span>
          </span>
        </span>
      </button>
      <button type="button" onClick={onMenu} aria-label={`Organizar ${item.name}`} className="grid h-11 w-11 shrink-0 place-items-center text-sub hover:text-white">
        <MoreVertical className="h-5 w-5" />
      </button>
    </div>
  );
}

function FolderRow({ folder, pinned = false, open, onToggle, onMenu, children }: {
  folder: LibraryFolder; pinned?: boolean; open: boolean; onToggle: () => void; onMenu: () => void; children: React.ReactNode;
}) {
  return (
    <div>
      <div className="flex items-center">
        <button
          type="button"
          onClick={onToggle}
          onContextMenu={(e) => { e.preventDefault(); onMenu(); }}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-md p-2 text-left active:bg-hover"
        >
          <span className="grid h-14 w-14 shrink-0 place-items-center rounded-[4px] bg-white/10">
            <Folder className="h-6 w-6 text-white" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{folder.name}</span>
            <span className="flex items-center gap-1 text-sm text-sub">
              {pinned && <Pin className="h-3.5 w-3.5 shrink-0 fill-green text-green" aria-label="Fijada" />}
              Carpeta · {folder.items.length} {folder.items.length === 1 ? "elemento" : "elementos"}
            </span>
          </span>
          {open ? <ChevronDown className="h-5 w-5 text-sub" /> : <ChevronRight className="h-5 w-5 text-sub" />}
        </button>
        <button type="button" onClick={onMenu} aria-label={`Opciones de la carpeta ${folder.name}`} className="grid h-11 w-11 shrink-0 place-items-center text-sub hover:text-white">
          <MoreVertical className="h-5 w-5" />
        </button>
      </div>
      {open && (folder.items.length === 0
        ? <p className="py-2 pl-[88px] text-xs text-sub">Vacía. Usa «⋮ › Mover a esta carpeta» en una playlist.</p>
        : children)}
    </div>
  );
}

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useAndroidBack(true, () => { onClose(); return true; }, 90);
  return (
    <div className="fixed inset-0 z-[110]" role="dialog" aria-label={title}>
      <button type="button" aria-label="Cerrar" onClick={onClose} className="absolute inset-0 bg-black/60" />
      <div className="absolute inset-x-0 bottom-0 mx-auto max-h-[80dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl border-t border-white/10 bg-[#1f1f1f] pb-[max(env(safe-area-inset-bottom),1rem)] animate-[sheet-up_.26s_cubic-bezier(0.22,0.68,0.36,1)]">
        <p className="truncate border-b border-white/10 px-5 py-4 text-[15px] font-bold">{title}</p>
        {children}
      </div>
    </div>
  );
}

const sheetRow = "flex w-full items-center gap-4 px-5 py-3.5 text-left text-[15px] font-medium text-white hover:bg-white/[0.06] active:bg-white/10";

function ItemMenu({ item, folders, pinned, onClose }: { item: LibraryItem; folders: LibraryFolder[]; pinned: boolean; onClose: () => void }) {
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const current = folders.find((f) => f.items.includes(item.id)) ?? null;
  return (
    <Sheet title={item.name} onClose={onClose}>
      <button type="button" className={sheetRow} onClick={() => {
        if (!togglePin(item.id)) toast(`Puedes fijar hasta ${MAX_PINS} elementos. Desfija uno primero.`);
        onClose();
      }}>
        <Pin className={`h-5 w-5 ${pinned ? "fill-green text-green" : "text-white/70"}`} /> {pinned ? "Desfijar" : "Fijar arriba"}
      </button>
      {folders.filter((f) => f.id !== current?.id).map((folder) => (
        <button key={folder.id} type="button" className={sheetRow} onClick={() => { moveToFolder(item.id, folder.id); toast(`Movida a «${folder.name}».`); onClose(); }}>
          <Folder className="h-5 w-5 text-white/70" /> Mover a «{folder.name}»
        </button>
      ))}
      {current && (
        <button type="button" className={sheetRow} onClick={() => { moveToFolder(item.id, null); onClose(); }}>
          <Folder className="h-5 w-5 text-white/70" /> Sacar de «{current.name}»
        </button>
      )}
      {naming ? (
        <form
          className="flex gap-2 px-5 py-3"
          onSubmit={(e) => { e.preventDefault(); createFolder(name, item.id); toast(`Carpeta «${name.trim() || "Nueva carpeta"}» creada.`); onClose(); }}
        >
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Nombre de la carpeta" aria-label="Nombre de la carpeta"
            className="h-11 min-w-0 flex-1 rounded-full bg-white/10 px-4 text-sm outline-none focus:ring-2 focus:ring-white" />
          <button type="submit" className="rounded-full bg-green px-4 text-sm font-bold text-black">Crear</button>
        </form>
      ) : (
        <button type="button" className={sheetRow} onClick={() => setNaming(true)}>
          <FolderPlus className="h-5 w-5 text-white/70" /> Nueva carpeta con esto
        </button>
      )}
    </Sheet>
  );
}

function FolderMenu({ folder, pinned, onClose }: { folder: LibraryFolder; pinned: boolean; onClose: () => void }) {
  const [name, setName] = useState(folder.name);
  return (
    <Sheet title={`Carpeta «${folder.name}»`} onClose={onClose}>
      <form className="flex gap-2 px-5 py-3" onSubmit={(e) => { e.preventDefault(); renameFolder(folder.id, name); onClose(); }}>
        <input value={name} onChange={(e) => setName(e.target.value)} aria-label="Nombre de la carpeta"
          className="h-11 min-w-0 flex-1 rounded-full bg-white/10 px-4 text-sm outline-none focus:ring-2 focus:ring-white" />
        <button type="submit" className="rounded-full bg-white px-4 text-sm font-bold text-black">Renombrar</button>
      </form>
      <button type="button" className={sheetRow} onClick={() => {
        if (!togglePin(folder.id)) toast(`Puedes fijar hasta ${MAX_PINS} elementos. Desfija uno primero.`);
        onClose();
      }}>
        <Pin className={`h-5 w-5 ${pinned ? "fill-green text-green" : "text-white/70"}`} /> {pinned ? "Desfijar" : "Fijar arriba"}
      </button>
      <button type="button" className={`${sheetRow} text-red-300`} onClick={() => { deleteFolder(folder.id); toast("Carpeta eliminada; su contenido sigue en tu biblioteca."); onClose(); }}>
        <Trash2 className="h-5 w-5" /> Eliminar carpeta (no borra playlists)
      </button>
    </Sheet>
  );
}
