"use client";

import WrappedPartyPlay from "@/components/WrappedPartyPlay";
import UpdateAvailableButton from "@/components/UpdateAvailableButton";
import { onCellular, useAutoDownloads } from "@/lib/auto-download";
import { queueDownloads } from "@/lib/downloads";
import { useLocalPlaylists } from "@/hooks/useLocalPlaylists";
import { processDuePresaves } from "@/lib/release-countdown";
import { toast } from "@/lib/toast";
import { useWeeklyPlaylists } from "@/hooks/useWeeklyPlaylists";
import PullToRefresh from "@/components/PullToRefresh";
import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import { useLabAccess, useLabFeature } from "@/lib/lab/flags";
import { setLabLive } from "@/lib/lab/store";
import { ArrowLeft, BarChart3, Bell, Car, ChevronDown, ChevronLeft, ChevronRight, CircleHelp, Download, FlaskConical, Gift, Home, Library, LogOut, Play, Search, Settings, Settings2, Sparkles, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import useSWR, { SWRConfig } from "swr";
import { PlayerProvider, usePlayer } from "@/hooks/player";
import { useDailyDiscoveries } from "@/hooks/useDailyDiscoveries";
import { LiviAnnouncer } from "@/components/LiviAnnouncer";
import DjEndlessRadio from "@/components/DjEndlessRadio";
import { setLiviSpeechIssueNotifier } from "@/components/DjLivi";
import SearchAutocomplete from "@/components/SearchAutocomplete";
import Toaster from "@/components/Toaster";
import KeyboardShortcuts from "@/components/KeyboardShortcuts";
import { ApiError, fetcher, sp, swrDefaults } from "@/lib/api";
import { clearClientSession, useClientSession } from "@/lib/session-client";
import { useUnreadArtistNotificationCount } from "@/lib/artist-notification-state";
import { startMusicCloudAutoSync } from "@/lib/music-cloud-sync";
import { useMotionPreference } from "@/lib/motion-preference";
import { useOfflineIndex } from "@/lib/offline";
import { isOnline, useOnline } from "@/lib/connectivity";
import { isAndroid } from "@/lib/native";
import { initializeDownloads } from "@/lib/downloads";
import { WEEKLY_OFFLINE_SETTINGS_EVENT, clearWeeklyOfflineRefresh, refreshWeeklyOfflinePlaylist } from "@/lib/offline-weekly";
import ConfirmDialog from "@/components/ConfirmDialog";
import { setAndroidShellBackHandler } from "@/hooks/useAndroidBack";
import { getListeningHistory } from "@/lib/listening-history";
import { getListeningArchive } from "@/lib/listening-archive";
import { markAnnualWrappedSeen, shouldAutoShowAnnualWrapped, type AnnualWrappedStats } from "@/lib/annual-wrapped";
import { buildWrappedStats, markWrappedSeen, shouldAutoShowWrapped, type WrappedStats } from "@/lib/wrapped";
import { apiFetch } from "@/lib/backend";
import { getTasteScopeId, useTasteProfile } from "@/lib/taste-profile";
import { sharedTrackFromUrl } from "@/lib/public-web";
import { pickImage, toTrack, viewKey, type Paging, type SearchResults, type SpArtist, type SpTrack, type SpUser, type Track, type View } from "@/lib/types";
import { CardsSkeleton, Cover, PickerHost, TableSkeleton } from "@/components/ui";
import { DedicateHost } from "@/components/DedicateModal";
import { MailHistoryButton, MailHistoryHost } from "@/components/MailHistoryModal";
import { ChatButton, ChatHost } from "@/components/Chat";
import { ACCOUNT_DRAWER_CHANNELS, AccountDrawer, AccountDrawerButton } from "@/components/AccountDrawer";
import { isOn, useChannel } from "@/lib/channel";
import { PartyModeButton, PartyModeHost } from "@/components/PartyMode";
import { captureTasteTwinLink } from "@/components/TasteTwinPanel";
import { useAndroidBack } from "@/hooks/useAndroidBack";
import { SpotifyLogo } from "@/components/Login";
import { useWebDesktop } from "@/lib/surface";
import { usePageTitle } from "@/lib/page-title";
import dynamic from "@/lib/lazy-view"; // shell Vite: sin runtime Next
import JamManager from "@/components/Jam";
import { CreditsHost } from "@/components/CreditsSheet";
import PlayerBar from "@/components/PlayerBar";
import Sidebar from "@/components/Sidebar";
import GuidedTour, { GUIDED_TOUR_STORAGE_KEY } from "@/components/GuidedTour";

// Vistas y paneles: se descargan solo al abrirse (code-splitting por ruta).
const DjLiviView = dynamic(() => import("@/components/DjLivi"), {
  loading: () => <CardsSkeleton count={4} />,
});
const NowPlayingPanel = dynamic(() => import("@/components/NowPlayingPanel"));
const HomeView = dynamic(() => import("@/components/views/HomeView"), {
  loading: () => <CardsSkeleton />,
});
const MixerView = dynamic(() => import("@/components/views/MixerView"));
const ExploreView = dynamic(() => import("@/components/views/ExploreView"));
const BuzonPlayer = dynamic(() => import("@/components/BuzonPlayer"), {
  loading: () => <TableSkeleton />,
});
const ListeningHistoryView = dynamic(() => import("@/components/views/ListeningHistoryView"), {
  loading: () => <TableSkeleton />,
});
const ArtistNotificationsView = dynamic(() => import("@/components/views/ArtistNotificationsView"), {
  loading: () => <TableSkeleton />,
});
const SearchView = dynamic(() => import("@/components/views/SearchView"), {
  loading: () => <CardsSkeleton />,
});
// Wrapped mensual (historias): solo se carga si toca mostrarlo.
const WrappedStory = dynamic(() => import("@/components/WrappedStory"), { loading: () => null });
const PlaylistView = dynamic(() => import("@/components/views/PlaylistView"), {
  loading: () => <TableSkeleton />,
});
const AlbumView = dynamic(() => import("@/components/views/AlbumView"), {
  loading: () => <TableSkeleton />,
});
const ArtistView = dynamic(() => import("@/components/views/ArtistView"), {
  loading: () => <TableSkeleton />,
});
const LikedView = dynamic(() => import("@/components/views/LikedView"), {
  loading: () => <TableSkeleton />,
});
const MixView = dynamic(() => import("@/components/views/MixView"), {
  loading: () => <CardsSkeleton />,
});
const LibraryView = dynamic(() => import("@/components/views/LibraryView"), {
  loading: () => <CardsSkeleton count={4} />,
});
const OfflineView = dynamic(() => import("@/components/views/OfflineView"), {
  loading: () => <TableSkeleton />,
});
const QueueView = dynamic(() => import("@/components/views/QueueView"), {
  loading: () => <TableSkeleton />,
});
const TasteView = dynamic(() => import("@/components/views/TasteView"), {
  loading: () => <CardsSkeleton />,
});
const SettingsView = dynamic(() => import("@/components/views/SettingsView"), {
  loading: () => <CardsSkeleton count={2} />,
});
const LabView = dynamic(() => import("@/components/views/LabView"), {
  loading: () => <CardsSkeleton count={3} />,
});
const LabRuntime = dynamic(() => import("@/components/lab/LabRuntime"));
const TrashView = dynamic(() => import("@/components/views/TrashView"), {
  loading: () => <CardsSkeleton />,
});
const BuzonView = dynamic(() => import("@/components/views/BuzonView"), {
  loading: () => <CardsSkeleton />,
});

/** Precarga en segundo plano el código de las pantallas más usadas para que
    abrir una playlist, un álbum o un artista no espere a descargarlo. */
function preloadCommonViews(): void {
  void import("@/components/views/PlaylistView");
  void import("@/components/views/AlbumView");
  void import("@/components/views/ArtistView");
  void import("@/components/views/LikedView");
  void import("@/components/views/SearchView");
  void import("@/components/views/LibraryView");
  void import("@/components/NowPlayingPanel");
}

export default function MusicApp({ onSwitchAccount, startOffline = false }: { onSwitchAccount?: () => void; startOffline?: boolean }) {
  return (
    <SWRConfig value={{ fetcher, ...swrDefaults }}>
      <Boot onSwitchAccount={onSwitchAccount} startOffline={startOffline} />
    </SWRConfig>
  );
}

function Boot({ onSwitchAccount, startOffline }: { onSwitchAccount?: () => void; startOffline: boolean }) {
  const clientSession = useClientSession();
  const sessionKey = `${clientSession?.mode ?? "srv"}:${clientSession?.userId ?? clientSession?.userName ?? ""}`;
  const { data: me, error, mutate } = useSWR<SpUser>(`me:${sessionKey}`, () => sp<SpUser>("me"));
  const online = useOnline();
  const offlineEntries = useOfflineIndex();
  useEffect(() => {
    if (online && error) void mutate();
  }, [online, error, mutate]);
  const [offlineMode, setOfflineMode] = useState(() => startOffline || (!isOnline() && offlineEntries.length > 0));
  const exitedOffline = useRef(false);
  const motionPreference = useMotionPreference();
  const reducedMotion = motionPreference === "full" ? "never" : motionPreference === "reduced" ? "always" : "user";

  useEffect(() => {
    void initializeDownloads().catch((initError: unknown) => {
      console.warn("[downloads] no se pudo inicializar la cola:", initError);
    });
  }, []);

  useEffect(() => {
    document.documentElement.dataset.ondaMotion = motionPreference;
    return () => { delete document.documentElement.dataset.ondaMotion; };
  }, [motionPreference]);
  /* Arranque sin conexión con guardados: no pedir un toque extra — entra solo.
     También cubre el caso con sesión cuando `me` falla por la red (si el usuario
     salió a propósito, no se le regresa). */
  useEffect(() => {
    if (!offlineMode && !exitedOffline.current && offlineEntries.length > 0 && error && !isOnline()) {
      setOfflineMode(true);
    }
  }, [offlineMode, offlineEntries.length, error]);

  const handleLogout = () => {
    clearClientSession();
    if (isAndroid()) {
      // En el shell no navegamos fuera: cerramos sesión en el servidor y AppGate vuelve al login.
      void apiFetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    } else {
      window.location.href = "/api/auth/logout";
    }
    if (onSwitchAccount) onSwitchAccount();
  };

  // El modo offline va PRIMERO: sin internet `me` siempre termina en error y el
  // error taparía OfflineShell aunque el usuario pulsara «Entrar sin conexión»
  // (el estado subía pero la pantalla nunca cambiaba: parecía que no funcionaba).
  if (offlineMode) {
    return (
      <MotionConfig reducedMotion={reducedMotion}>
        <PlayerProvider>
          <OfflineShell count={offlineEntries.length} onExit={() => { exitedOffline.current = true; setOfflineMode(false); }} />
        </PlayerProvider>
      </MotionConfig>
    );
  }

  if (error) {
    const status = (error as ApiError).status;
    return (
      <div className="grid min-h-dvh place-items-center bg-canvas px-6">
        <div className="max-w-md text-center">
          <SpotifyLogo className="mx-auto mb-6 h-12 w-12 text-green" />
          <h1 className="mb-3 text-2xl font-extrabold">No pudimos conectar con Spotify</h1>
          <p className="mb-6 text-sm leading-relaxed text-sub">
            {!online
              ? "No hay conexión a internet. Conservamos tu sesión; ONDA intentará reconectarse automáticamente cuando vuelva la red."
              : status === 429
                ? "Spotify está limitando las peticiones temporalmente. Espera unos segundos y vuelve a intentar."
                : "No pudimos validar tu sesión por ahora. Conservamos tus datos de acceso y puedes volver a intentarlo sin iniciar sesión otra vez."}
          </p>
          {clientSession && (
            <button
              type="button"
              onClick={() => void mutate()}
              className="inline-flex h-12 items-center rounded-full bg-green px-8 font-bold text-black hover:bg-green-hi"
            >
              Reintentar conexión
            </button>
          )}
          <button
            type="button"
            onClick={handleLogout}
            className={`${clientSession ? "ml-2 border border-white/20 text-white hover:border-white" : "bg-green text-black hover:bg-green-hi"} inline-flex h-12 items-center rounded-full px-6 font-bold`}
          >
            {clientSession ? "Cambiar cuenta" : "Volver a iniciar sesión"}
          </button>
          {offlineEntries.length > 0 && (
            <button
              type="button"
              onClick={() => setOfflineMode(true)}
              className="ml-3 inline-flex h-12 items-center rounded-full border border-white/25 px-8 font-bold text-white hover:border-white"
            >
              Entrar sin conexión ({offlineEntries.length})
            </button>
          )}
        </div>
      </div>
    );
  }

  // Mientras llega el perfil mostramos el esqueleto de la app (sin mensajes ni spinners):
  // la transición es invisible y el contenido aparece ya listo.
  if (!me) {
    return (
      <div className="onda-shell flex h-dvh gap-2 overflow-hidden bg-canvas p-0 md:p-2">
        <div className="hidden w-[300px] shrink-0 flex-col gap-2 lg:flex xl:w-[340px]">
          <div className="rounded-lg bg-panel px-3 py-3">
            <div className="skeleton mb-2 h-7 w-24 rounded" />
            <div className="skeleton mb-1.5 h-9 w-full rounded" />
            <div className="skeleton h-9 w-full rounded" />
          </div>
          <div className="flex-1 rounded-lg bg-panel pt-4">
            <div className="skeleton mx-5 mb-3 h-5 w-28 rounded" />
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="flex items-center gap-3 px-3 py-2">
                <div className="skeleton h-12 w-12 rounded-[4px]" />
                <div className="flex-1 space-y-2">
                  <div className="skeleton h-3.5 w-2/3 rounded" />
                  <div className="skeleton h-3 w-1/3 rounded" />
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="min-w-0 flex-1 overflow-hidden rounded-lg bg-panel md:rounded-lg">
          <div className="px-6 pt-14">
            <div className="skeleton mb-6 h-8 w-64 rounded" />
            <div className="grid grid-cols-2 gap-2 xl:grid-cols-4">
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="rounded-lg bg-card p-3.5">
                  <div className="skeleton mb-3.5 aspect-square rounded-md" />
                  <div className="skeleton mb-2 h-4 w-3/4 rounded" />
                  <div className="skeleton h-3 w-1/2 rounded" />
                </div>
              ))}
            </div>
          </div>
        </div>
        <div className="h-[72px] shrink-0 bg-canvas md:h-[80px]" />
      </div>
    );
  }

  return (
    <MotionConfig reducedMotion={reducedMotion}>
      <PlayerProvider>
        <LiviAnnouncer />
        <DjEndlessRadio />
        <LabRuntime />
        <PickerHost />
        <DedicateHost />
        <MailHistoryHost />
        <ChatHost defaultName={me?.display_name} />
        <PartyModeHost />
        <Toaster />
        <KeyboardShortcuts />
        <Shell me={me} onSwitchAccount={onSwitchAccount} />
      </PlayerProvider>
    </MotionConfig>
  );
}

/** Un toque reanuda cuando el navegador bloqueó el autoplay (ya todo en caché). */
function ManualPlayPill() {
  const player = usePlayer();
  if (!player.manualPlaybackRequired) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-28 z-[60] flex justify-center px-4">
      <button
        type="button"
        onClick={() => player.toggle()}
        className="pointer-events-auto inline-flex items-center gap-2 rounded-full bg-green px-5 py-3 text-sm font-extrabold text-black shadow-2xl transition-transform hover:scale-105 active:scale-95"
      >
        <Play className="h-4 w-4 fill-current" />
        Toca para escuchar
      </button>
    </div>
  );
}

function OfflineShell({ count, onExit }: { count: number; onExit: () => void }) {
  const [showNp, setShowNp] = useState(false);
  return (
    <div className="onda-shell flex h-dvh flex-col gap-2 overflow-hidden bg-canvas p-0 md:p-2">
      <div className="flex min-h-0 flex-1 gap-2">
        <main className="relative min-w-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain bg-panel md:rounded-lg">
          <div className="sticky top-0 z-30 flex items-center gap-3 bg-panel/95 px-4 py-3 md:backdrop-blur-xl">
            <SpotifyLogo className="h-7 w-7 text-green" />
            <div className="min-w-0">
              <p className="text-sm font-extrabold">ONDA sin conexión</p>
              <p className="text-[11px] text-sub">
                {count} {count === 1 ? "guardada" : "guardadas"} en este dispositivo
              </p>
            </div>
            <button
              type="button"
              onClick={onExit}
              className="ml-auto rounded-full border border-white/25 px-4 py-1.5 text-xs font-bold text-white hover:border-white"
            >
              Salir
            </button>
          </div>
          <div className="pb-10">
            <OfflineView />
          </div>
        </main>
        {showNp && <NowPlayingPanel onClose={() => setShowNp(false)} />}
      </div>
      <ManualPlayPill />
      <div className="bg-canvas">
        <PlayerBar showNp={showNp} onToggleNp={() => setShowNp((s) => !s)} />
      </div>
    </div>
  );
}

/* ------------------------- Deep links (?p=?a=?ar=?liked=1) ------------------------- */
const VIEW_TYPES = new Set(["home", "search", "history", "notifications", "liked", "dj", "djmix", "explore", "buzon", "playlist", "album", "artist", "mix", "offline", "queue", "taste", "trash", "settings", "lab"]);

function isView(v: unknown): v is View {
  if (!v || typeof v !== "object") return false;
  const t = (v as { type?: unknown }).type;
  if (typeof t !== "string" || !VIEW_TYPES.has(t)) return false;
  if (t === "playlist" || t === "album" || t === "artist") return typeof (v as { id?: unknown }).id === "string";
  return true;
}

/** Query para la vista (null = la vista no es compartible). */
function urlForView(v: View): string | null {
  switch (v.type) {
    case "playlist":
      return `?p=${encodeURIComponent(v.id)}`;
    case "album":
      return `?a=${encodeURIComponent(v.id)}`;
    case "artist":
      return `?ar=${encodeURIComponent(v.id)}`;
    case "liked":
      return "?liked=1";
    case "buzon":
      return "?buzon=1";
    case "trash":
      return "?trash=1";
    default:
      return null;
  }
}

type OndaHistoryState = { onda?: { stack: View[]; index: number } };

function initialStackFromUrl(): View[] {
  if (typeof window === "undefined") return [{ type: "home" }];
  const q = new URLSearchParams(window.location.search);
  const p = q.get("p");
  const a = q.get("a");
  const ar = q.get("ar");
  if (p) return [{ type: "home" }, { type: "playlist", id: p }];
  if (a) return [{ type: "home" }, { type: "album", id: a }];
  if (ar) return [{ type: "home" }, { type: "artist", id: ar }];
  if (q.get("liked")) return [{ type: "home" }, { type: "liked" }];
  if (q.get("buzon")) return [{ type: "home" }, { type: "buzon" }];
  if (q.get("trash")) return [{ type: "home" }, { type: "trash" }];
  return [{ type: "home" }];
}

function Shell({ me, onSwitchAccount }: { me: SpUser; onSwitchAccount?: () => void }) {
  const online = useOnline();
  // Panel lateral de la cuenta en el teléfono: solo ONDA Test por ahora (ACCOUNT_DRAWER_CHANNELS).
  const accountDrawer = isOn(useChannel(), ACCOUNT_DRAWER_CHANNELS);
  const phoneHidden = accountDrawer ? "hidden md:contents" : "contents";
  const [stack, setStack] = useState<View[]>(initialStackFromUrl);
  const [index, setIndex] = useState(() => (initialStackFromUrl().length > 1 ? 1 : 0));
  const [showNp, setShowNp] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);
  const [tourStartToken, setTourStartToken] = useState(0);
  const tourShownRef = useRef(false);
  const tourOriginRef = useRef<{ stack: View[]; index: number } | null>(null);
  const [searchQ, setSearchQ] = useState("");
  /* Buscar estilo Spotify: mientras se ESCRIBE solo hay sugerencias; los
     resultados completos aparecen al CONFIRMAR (Enter / lupa del teclado). */
  const [searchSubmitted, setSearchSubmitted] = useState(false);
  /* Tres menús como Spotify: pestaña Buscar → exploración; tocar la CAJA
     («¿Qué quieres escuchar?») → pantalla completa de Recientes; escribir →
     sugerencias. La flecha «←» (o el botón atrás) vuelve a la exploración. */
  const [searchActive, setSearchActive] = useState(false);
  const webDesktop = useWebDesktop();
  const typeSearch = (q: string) => {
    setSearchQ(q);
    setSearchSubmitted(false);
    setSearchActive(true);
  };
  const submitSearch = (q: string) => {
    setSearchQ(q);
    setSearchSubmitted(true);
    setSearchActive(true);
  };
  const exitSearch = () => {
    setSearchActive(false);
    setSearchQ("");
    setSearchSubmitted(false);
  };
  /* Wrapped mensual: cada PRIMER día del mes se abre una vez, con el
     resumen del mes anterior. El resto del tiempo vive en «Tu historial». */
  const [wrapped, setWrapped] = useState<WrappedStats | AnnualWrappedStats | null>(null);
  useEffect(() => {
    const archive = getListeningArchive(getListeningHistory());
    const month = shouldAutoShowWrapped(archive);
    if (!month) return;
    const stats = buildWrappedStats(archive, month);
    if (!stats) return;
    markWrappedSeen(month);
    // Tras la animación de arranque, no encima de ella.
    const id = window.setTimeout(() => setWrapped(stats), 2_400);
    return () => window.clearTimeout(id);
  }, []);
  useEffect(() => {
    const archive = getListeningArchive(getListeningHistory());
    const stats = shouldAutoShowAnnualWrapped(archive);
    if (!stats) return;
    markAnnualWrappedSeen(stats.year);
    // El Wrapped anual se ofrece una vez el 31 de diciembre; se puede repetir ese día desde el historial.
    const id = window.setTimeout(() => setWrapped(stats), 2_400);
    return () => window.clearTimeout(id);
  }, []);
  const [djInitialPrompt, setDjInitialPrompt] = useState<string | null>(null);
  const [scrolled, setScrolled] = useState(false);
  // Título de la playlist en la barra de arriba al bajar por ella (como Spotify).
  const pageTitle = usePageTitle();
  const scrollRef = useRef<HTMLDivElement>(null);
  const player = usePlayer();
  const playerRef = useRef(player);
  playerRef.current = player;
  const sharedTrackRequestRef = useRef(0);
  const cloudSession = useClientSession();
  const view = stack[index];
  const [pendingSharedUrl, setPendingSharedUrl] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    try {
      const pending = sessionStorage.getItem("onda.pending.track");
      if (pending && sharedTrackFromUrl(pending)) {
        sessionStorage.removeItem("onda.pending.track");
        return pending;
      }
    } catch { /* sin storage disponible */ }
    return sharedTrackFromUrl(window.location.href) ? window.location.href : null;
  });

  useEffect(() => startMusicCloudAutoSync(), [cloudSession?.mode, cloudSession?.userId, cloudSession?.userName]);

  /* Al salir del buscador (cambio de pestaña/vista), la búsqueda se limpia:
     volver a Buscar siempre arranca en blanco, como espera cualquiera. */
  useEffect(() => {
    if (view.type !== "search") {
      setSearchQ((q) => (q ? "" : q));
      setSearchSubmitted(false);
      setSearchActive(false);
    }
  }, [view.type]);

  // Diagnóstico de voz del DJ: el aviso se registra en el shell, así sirve
  // también desde la tarjeta de Inicio y el anunciante, no solo del panel.
  const { flash } = player;
  useEffect(() => {
    setLiviSpeechIssueNotifier((message) => flash(message));
    return () => setLiviSpeechIssueNotifier(null);
  }, [flash]);

  const uk = me.id || "srv";
  const { data: topArtists } = useSWR(`top-artists:${uk}`, () =>
    sp<Paging<SpArtist>>("me/top/artists?limit=20&time_range=medium_term")
      .then((r) => r.items ?? [])
      .catch(() => [] as SpArtist[]),
  );
  const { data: topTracks } = useSWR(`top-tracks:${uk}`, () =>
    sp<Paging<SpTrack>>("me/top/tracks?limit=20&time_range=medium_term")
      .then((r) => r.items ?? [])
      .catch(() => [] as SpTrack[]),
  );

  const clientSession = useClientSession();
  const taste = useTasteProfile();
  const accountScope = getTasteScopeId();
  const dailySeedTracks = useMemo(() => {
    const seen = new Set<string>();
    return [...taste.favoriteTracks, ...(topTracks ?? []).map((track) => toTrack(track))]
      .filter((track) => {
        const key = track.spotifyId || track.key;
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 100);
  }, [taste.favoriteTracks, topTracks]);
  const dailySeedArtists = useMemo(() => {
    const byName = new Map<string, SpArtist>();
    for (const artist of topArtists ?? []) byName.set(artist.name.toLowerCase(), artist);
    for (const artist of taste.topArtists) {
      const key = artist.name.toLowerCase();
      if (byName.has(key)) continue;
      byName.set(key, {
        id: artist.id ?? "",
        uri: artist.id ? `spotify:artist:${artist.id}` : "",
        name: artist.name,
        images: artist.image ? [{ url: artist.image }] : [],
      });
    }
    return Array.from(byName.values()).slice(0, 12);
  }, [topArtists, taste.topArtists]);
  const daily = useDailyDiscoveries({
    userId: accountScope,
    seedTracks: dailySeedTracks,
    topArtists: dailySeedArtists,
    ready:
      topArtists !== undefined &&
      topTracks !== undefined &&
      (!clientSession?.userId || clientSession.userId === me.id),
  });
  // Cuenta regresiva: guarda en la biblioteca los lanzamientos que ya salieron.
  useEffect(() => {
    if (!online) return;
    void processDuePresaves((uri) => sp(`me/library?uris=${encodeURIComponent(uri)}`, { method: "PUT" })).then((saved) => {
      for (const item of saved) toast(`Ya salió «${item.name}» de ${item.artist}: está en tu biblioteca`);
    });
  }, [online]);

  // Descarga automática: mantiene descargadas las playlists marcadas (solo Wi-Fi, solo Android).
  const autoDownloadIds = useAutoDownloads();
  const { playlists: autoDownloadSource } = useLocalPlaylists();
  const autoDownloadSignature = autoDownloadSource
    .filter((playlist) => autoDownloadIds.includes(playlist.id))
    .map((playlist) => `${playlist.id}:${playlist.tracks.map((track) => track.key).join(",")}`)
    .join("|");
  useEffect(() => {
    if (!online || !isAndroid() || !autoDownloadSignature || onCellular()) return;
    const timer = window.setTimeout(() => {
      for (const playlist of autoDownloadSource) {
        if (!autoDownloadIds.includes(playlist.id) || playlist.tracks.length === 0) continue;
        void queueDownloads(playlist.tracks, { id: playlist.id, name: playlist.name, image: playlist.image }, { origin: "automatic" }).catch(() => undefined);
      }
    }, 4_000);
    return () => window.clearTimeout(timer);
    // La firma resume qué playlists y canciones hay que tener descargadas.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online, autoDownloadSignature]);

  // Radar de novedades y Descubrimiento semanal (se renuevan cada lunes).
  useWeeklyPlaylists({
    userId: accountScope,
    seedTracks: dailySeedTracks,
    topArtists: dailySeedArtists,
    dailyTracks: daily.tracks,
    ready:
      daily.status !== "waiting" && daily.status !== "loading" &&
      (!clientSession?.userId || clientSession.userId === me.id),
  });
  const offlineRecommendationsReady = topArtists !== undefined && topTracks !== undefined &&
    (!clientSession?.userId || clientSession.userId === me.id);
  // Pregunta antes de descargar «Sin conexión» si la descarga automática está apagada.
  useEffect(() => {
    const idle = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    if (idle) idle(preloadCommonViews, { timeout: 4000 });
    else window.setTimeout(preloadCommonViews, 2500);
  }, []);
  const [offlineConfirm, setOfflineConfirm] = useState<{ count: number; resolve: (ok: boolean) => void } | null>(null);
  // «Guardar y actualizar» en Configuración vuelve a armar «Sin conexión» al momento.
  const [offlineSettingsTick, setOfflineSettingsTick] = useState(0);
  useEffect(() => {
    const onSettings = (event: Event) => {
      if (!(event as CustomEvent<{ refreshNow?: boolean }>).detail?.refreshNow) return;
      clearWeeklyOfflineRefresh(accountScope);
      setOfflineSettingsTick((tick) => tick + 1);
    };
    window.addEventListener(WEEKLY_OFFLINE_SETTINGS_EVENT, onSettings);
    return () => window.removeEventListener(WEEKLY_OFFLINE_SETTINGS_EVENT, onSettings);
  }, [accountScope]);
  useEffect(() => {
    // «Sin conexión» es del teléfono: en la web (PC) no se descargan 30 canciones al
    // abrir la página, porque ocupaba la conexión justo al navegar y reproducir.
    if (!isAndroid() || !online || !offlineRecommendationsReady) return;
    let active = true;
    void refreshWeeklyOfflinePlaylist({
      userId: accountScope,
      seedTracks: dailySeedTracks,
      topArtists: dailySeedArtists,
      online,
      confirm: (count) => new Promise<boolean>((resolve) => setOfflineConfirm({ count, resolve })),
    }).then((result) => {
      if (!active) return;
      if (result.status === "updated") {
        playerRef.current.flash(`«Sin conexión» se actualizó con ${result.tracks.length} canciones para esta semana.`);
      } else if (result.status === "insufficient") {
        playerRef.current.flash(`Aún no pudimos reunir suficientes canciones para «Sin conexión» (${result.available ?? 0} disponibles). Conservamos lo anterior.`);
      }
    }).catch(() => {
      if (active) playerRef.current.flash("No se pudo completar la actualización de «Sin conexión». Revisa la cola de descargas.");
    });
    return () => { active = false; };
  }, [online, offlineRecommendationsReady, accountScope, dailySeedTracks, dailySeedArtists, offlineSettingsTick]);
  /* Sincroniza la navegacion con la URL (deep links) y el history del
     navegador: cada navigation es un pushState con el stack completo, y
     atras/adelante del browser restauran stack+index desde history.state. */
  const pushHistory = (s: View[], i: number) => {
    try {
      window.history.pushState({ onda: { stack: s, index: i } } satisfies OndaHistoryState, "", urlForView(s[i]) ?? window.location.pathname);
    } catch {
      /* iframes sin permisos de history: la app sigue navegando en memoria */
    }
  };
  // Biblioteca del teléfono: se pinta encima de la vista actual mientras está abierta.
  const [mobileLib, setMobileLib] = useState(false);
  const navigate = (v: View) => {
    // Ir a cualquier pantalla (desde el menú de la cuenta, la barra superior, un aviso…)
    // cierra la biblioteca; si no, la vista nueva quedaba tapada por ella.
    setMobileLib(false);
    const newStack = [...stack.slice(0, index + 1), v];
    const newIndex = index + 1;
    setStack(newStack);
    setIndex(newIndex);
    pushHistory(newStack, newIndex);
    scrollRef.current?.scrollTo({ top: 0 });
  };

  useEffect(() => {
    const onOpenTrack = (event: Event) => {
      const raw = (event as CustomEvent<string>).detail;
      if (typeof raw === "string") setPendingSharedUrl(raw);
    };
    window.addEventListener("onda:open-track", onOpenTrack);
    return () => window.removeEventListener("onda:open-track", onOpenTrack);
  }, []);

  useEffect(() => {
    if (!pendingSharedUrl) return;
    const shared = sharedTrackFromUrl(pendingSharedUrl);
    setPendingSharedUrl(null);
    if (!shared) return;

    const requestId = ++sharedTrackRequestRef.current;
    const openSharedTrack = async () => {
      if (shared.videoId) {
        const track: Track = {
          key: `yt:${shared.videoId}`,
          spotifyId: null,
          uri: null,
          title: shared.title || "YouTube",
          artists: shared.artist ? [{ id: null, name: shared.artist }] : [],
          album: null,
          image: null,
          durationMs: 0,
          explicit: false,
          videoId: shared.videoId,
          source: "youtube",
        };
        playerRef.current.play([track], 0, `shared:${track.key}`);
        setShowNp(true);
        return;
      }

      if (!shared.spotifyId || !shared.title) {
        playerRef.current.flash("Este enlace no incluye información suficiente para encontrar la canción.");
        return;
      }
      try {
        const query = [shared.title, shared.artist].filter(Boolean).join(" ");
        const results = await sp<SearchResults>(`search?q=${encodeURIComponent(query)}&type=track&limit=30&market=from_token`);
        if (requestId !== sharedTrackRequestRef.current) return;
        const match = results.tracks?.items.find((track) => track.id === shared.spotifyId);
        if (!match) {
          playerRef.current.flash("No encontramos esta canción en el catálogo. Inténtalo de nuevo más tarde.");
          return;
        }
        playerRef.current.play([toTrack(match)], 0, `shared:${shared.spotifyId}`);
        setShowNp(true);
      } catch {
        if (requestId === sharedTrackRequestRef.current) {
          playerRef.current.flash("No se pudo abrir la canción compartida. Comprueba tu conexión e inténtalo de nuevo.");
        }
      }
    };
    void openSharedTrack();
  }, [pendingSharedUrl]);

  const openDj = (prompt?: string) => {
    if (prompt) setDjInitialPrompt(prompt);
    navigate({ type: "dj" });
  };
  const go = (delta: number) => {
    const n = index + delta;
    if (n >= 0 && n < stack.length) {
      setIndex(n);
      pushHistory(stack, n);
      scrollRef.current?.scrollTo({ top: 0 });
    }
  };

  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      const s = (e.state as OndaHistoryState | null)?.onda;
      if (s && Array.isArray(s.stack) && s.stack.length > 0 && s.stack.every(isView) && typeof s.index === "number" && s.index >= 0 && s.index < s.stack.length) {
        setStack(s.stack);
        setIndex(s.index);
        scrollRef.current?.scrollTo({ top: 0 });
      }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // Botón/gesto de atrás de Android: la suscripción vive en mobile/main.tsx;
  // aquí solo apuntamos la pila de vistas (tras los modales, antes de minimizar).
  const backRef = useRef<() => boolean>(() => false);
  useEffect(() => {
    backRef.current = () => {
      if (index > 0) {
        go(-1);
        return true;
      }
      return false;
    };
  });
  useEffect(() => {
    setAndroidShellBackHandler(() => backRef.current());
    return () => setAndroidShellBackHandler(null);
  }, []);

  const mobileNav = [
    { type: "home" as const, label: "Inicio", Icon: Home },
    { type: "search" as const, label: "Buscar", Icon: Search },
    { type: "notifications" as const, label: "Novedades", Icon: Bell },
    { type: "dj" as const, label: "DJ Livi", Icon: Sparkles },
    { type: "library" as const, label: "Biblioteca", Icon: Library },
    { type: "offline" as const, label: "Offline", Icon: Download },
  ];
  const offlineCount = useOfflineIndex().length;
  const unreadNotifications = useUnreadArtistNotificationCount();

  const startGuidedTour = () => {
    tourShownRef.current = true;
    tourOriginRef.current = { stack: [...stack], index };
    setTourStartToken((token) => token + 1);
    setTourOpen(true);
  };
  const replaceTourHistory = (nextStack: View[], nextIndex: number) => {
    const nextView = nextStack[nextIndex];
    try {
      window.history.replaceState({ onda: { stack: nextStack, index: nextIndex } } satisfies OndaHistoryState, "", urlForView(nextView) ?? window.location.pathname);
    } catch {
      /* la navegación en memoria continúa si el navegador no permite replaceState */
    }
  };
  const navigateGuidedTour = (nextView: View) => {
    const nextStack = [...stack.slice(0, index + 1)];
    nextStack[index] = nextView;
    setStack(nextStack);
    setIndex(index);
    setMobileLib(false);
    replaceTourHistory(nextStack, index);
    scrollRef.current?.scrollTo({ top: 0 });
  };
  const closeGuidedTour = () => {
    setTourOpen(false);
    try { localStorage.setItem(GUIDED_TOUR_STORAGE_KEY, "done"); } catch { /* la guía sigue accesible desde Ayuda */ }
    const origin = tourOriginRef.current;
    tourOriginRef.current = null;
    if (origin) {
      setStack(origin.stack);
      setIndex(origin.index);
      replaceTourHistory(origin.stack, origin.index);
      scrollRef.current?.scrollTo({ top: 0 });
    }
  };
  const startTourRef = useRef(startGuidedTour);
  startTourRef.current = startGuidedTour;
  useEffect(() => {
    let completed = false;
    try { completed = localStorage.getItem(GUIDED_TOUR_STORAGE_KEY) === "done"; } catch { /* se puede iniciar manualmente */ }
    if (completed) return;
    const timer = window.setTimeout(() => {
      if (!tourShownRef.current) startTourRef.current();
    }, 1_600);
    return () => window.clearTimeout(timer);
  }, []);

  /* Atajos del launcher (onda://app/<vista>): main.tsx emite "onda:navigate" y,
     en arranque en frío, deja la vista en sessionStorage. Aquí navegamos. */
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  useEffect(() => {
    const apply = (type: string) => {
      if (!VIEW_TYPES.has(type) || type === "playlist" || type === "album" || type === "artist") return;
      setMobileLib(false);
      navigateRef.current({ type } as View);
    };
    try {
      const pending = sessionStorage.getItem("onda.pending.view");
      if (pending) {
        sessionStorage.removeItem("onda.pending.view");
        apply(pending);
      }
    } catch {
      /* sin storage disponible */
    }
    const onShortcut = (e: Event) => apply((e as CustomEvent<string>).detail);
    window.addEventListener("onda:navigate", onShortcut);
    return () => window.removeEventListener("onda:navigate", onShortcut);
  }, []);

  /* Regalo recibido por App Link (onda.pending.gift en frío o evento en caliente):
     se reproduce dentro de la app, a pantalla completa, sobre cualquier vista. */
  const [openGiftCode, setOpenGiftCode] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    try {
      const pending = sessionStorage.getItem("onda.pending.gift");
      if (pending) { sessionStorage.removeItem("onda.pending.gift"); return pending; }
    } catch { /* sin storage disponible */ }
    return null;
  });
  useEffect(() => {
    const onOpenGift = (e: Event) => setOpenGiftCode((e as CustomEvent<string>).detail || null);
    window.addEventListener("onda:open-gift", onOpenGift);
    return () => window.removeEventListener("onda:open-gift", onOpenGift);
  }, []);
  useAndroidBack(openGiftCode !== null, () => { setOpenGiftCode(null); return true; }, 75);
  /* Wrapped Party recibida por enlace: el quiz se juega dentro de la app. */
  const [openPartyCode, setOpenPartyCode] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    try {
      const pending = sessionStorage.getItem("onda.pending.party");
      if (pending) { sessionStorage.removeItem("onda.pending.party"); return pending; }
    } catch { /* sin storage disponible */ }
    return null;
  });
  useEffect(() => {
    const onOpenParty = (e: Event) => {
      try { sessionStorage.removeItem("onda.pending.party"); } catch { /* sin storage */ }
      setOpenPartyCode((e as CustomEvent<string>).detail || null);
    };
    window.addEventListener("onda:open-party", onOpenParty);
    return () => window.removeEventListener("onda:open-party", onOpenParty);
  }, []);
  useAndroidBack(openPartyCode !== null, () => { setOpenPartyCode(null); return true; }, 75);
  useAndroidBack(tourOpen, () => { closeGuidedTour(); return true; }, 110);
  // Atrás en el modo búsqueda (Recientes/sugerencias/resultados) → exploración.
  useAndroidBack(view.type === "search" && searchActive, () => { exitSearch(); return true; }, 40);

  // Enlace de «gemelo musical» (?gemelo=…): abre Tu perfil musical con la comparación lista.
  useEffect(() => {
    if (captureTasteTwinLink()) navigate({ type: "taste" });
    // Solo al abrir la app.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const topTools = (
    <div data-tour="community-tools" className="ml-auto flex items-center gap-2">
      {/* En el teléfono estos botones viven en el panel lateral (tu foto, a la izquierda);
          arriba solo quedan los avisos: actualización disponible y Jam en vivo. */}
      <span className={phoneHidden}>
      <button type="button" onClick={startGuidedTour} aria-label="Ayuda: abrir tutorial guiado" title="Abrir tutorial guiado" className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-white/10 text-white/60 transition hover:border-green/40 hover:bg-green/10 hover:text-green-hi focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green">
        <CircleHelp className="h-4.5 w-4.5" aria-hidden="true" />
      </button>
      </span>
      <UpdateAvailableButton />
      <span className={phoneHidden}>
        <PartyModeButton />
        <ChatButton />
        <MailHistoryButton />
      </span>
      <JamManager me={me} idleButtonClassName={accountDrawer ? "hidden md:inline-flex" : "inline-flex"} />
      <CreditsHost navigate={navigate} />
      <span className={phoneHidden}>
        <UserMenu me={me} onSwitchAccount={onSwitchAccount} navigate={navigate} onStartTutorial={startGuidedTour} />
      </span>
      {accountDrawer && <AccountDrawer me={me} navigate={navigate} onSwitchAccount={onSwitchAccount} onStartTutorial={startGuidedTour} />}
    </div>
  );
  const openWebSearch = () => {
    if (view.type !== "search") navigate({ type: "search" });
    setSearchActive(true);
  };

  return (
    <div
      data-surface={webDesktop ? "web" : "app"}
      className="onda-shell flex h-dvh flex-col gap-2 overflow-hidden bg-canvas p-0 md:p-2"
      // Evita el menú nativo del navegador en toda la app (como Spotify Desktop).
      // Los elementos con menú propio ya hacen stopPropagation.
      onContextMenu={(e) => {
        const target = e.target as HTMLElement;
        if (target.closest("input, textarea, [contenteditable='true'], a[href^='http']")) return;
        e.preventDefault();
      }}
    >
      {webDesktop && (
        /* Web de escritorio: barra global arriba con el buscador al centro, como Spotify web. */
        <header className="onda-web-topbar relative z-40 flex h-14 shrink-0 items-center gap-2 pl-3 pr-1">
          <button type="button" aria-label="ONDA: ir al inicio" onClick={() => { exitSearch(); navigate({ type: "home" }); }} className="grid h-10 w-10 shrink-0 place-items-center rounded-full transition-transform hover:scale-105">
            <SpotifyLogo className="h-8 w-8 text-white" />
          </button>
          <div className="flex items-center gap-1">
            <button type="button" aria-label="Atrás" onClick={() => go(-1)} disabled={index === 0} className="grid h-8 w-8 place-items-center rounded-full bg-black/60 text-white/80 transition-colors hover:text-white disabled:opacity-35">
              <ChevronLeft className="h-5 w-5" />
            </button>
            <button type="button" aria-label="Adelante" onClick={() => go(1)} disabled={index >= stack.length - 1} className="grid h-8 w-8 place-items-center rounded-full bg-black/60 text-white/80 transition-colors hover:text-white disabled:opacity-35">
              <ChevronRight className="h-5 w-5" />
            </button>
          </div>
          <div className="absolute left-1/2 flex w-[min(560px,42vw)] -translate-x-1/2 items-center gap-2">
            <button
              type="button"
              aria-label="Inicio"
              title="Inicio"
              onClick={() => { exitSearch(); navigate({ type: "home" }); }}
              className={`grid h-12 w-12 shrink-0 place-items-center rounded-full bg-[#1f1f1f] transition-transform hover:scale-105 ${view.type === "home" ? "text-white" : "text-white/60 hover:text-white"}`}
            >
              <Home className={`h-6 w-6 ${view.type === "home" ? "fill-current" : ""}`} />
            </button>
            <div data-tour="search" className="min-w-0 flex-1">
              <SearchAutocomplete
                variant="web"
                autoFocus={false}
                query={searchQ}
                onQueryChange={(q) => { typeSearch(q); if (view.type !== "search") navigate({ type: "search" }); }}
                onSubmit={(q) => { submitSearch(q); if (view.type !== "search") navigate({ type: "search" }); }}
                onFocus={openWebSearch}
              />
            </div>
          </div>
          {topTools}
        </header>
      )}

      <div className="flex min-h-0 flex-1 gap-2">
        <Sidebar view={view} onNavigate={navigate} />

        <main
          ref={scrollRef}
          onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 30)}
          className="relative min-w-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain bg-panel md:rounded-lg"
        >
          <PullToRefresh scrollRef={scrollRef} />
          {/* Barra superior (app y web estrecha; la web de escritorio usa la barra global) */}
          {!webDesktop && (
          <div
            className={`sticky top-0 z-30 flex flex-wrap items-center gap-x-3 gap-y-2.5 px-4 py-3 transition-colors ${scrolled || pageTitle ? "bg-panel/95 md:backdrop-blur-xl" : ""}`}
            style={pageTitle?.color && view.type !== "search" ? { backgroundColor: `color-mix(in srgb, ${pageTitle.color} 45%, #121212)` } : undefined}
          >
            <div className="hidden items-center gap-2 md:flex">
              <button type="button" aria-label="Atrás" onClick={() => go(-1)} disabled={index === 0} className="grid h-8 w-8 place-items-center rounded-full bg-black/70 disabled:opacity-40">
                <ChevronLeft className="h-5 w-5" />
              </button>
              <button type="button" aria-label="Adelante" onClick={() => go(1)} disabled={index >= stack.length - 1} className="grid h-8 w-8 place-items-center rounded-full bg-black/70 disabled:opacity-40">
                <ChevronRight className="h-5 w-5" />
              </button>
            </div>
            {/* Biblioteca móvil es un overlay; no superponerle el buscador. */}
            {view.type === "search" && !mobileLib ? (
              <>
                {!searchActive && (
                  <span className="flex items-center gap-3 md:hidden">
                    {accountDrawer ? <AccountDrawerButton me={me} /> : <SpotifyLogo className="h-7 w-7 text-green" />}
                    <span className="text-[22px] font-extrabold tracking-tight">Buscar</span>
                  </span>
                )}
                {/* En móvil la barra baja a su propia fila, como en Spotify. */}
                <div data-tour="search" className="order-last flex w-full min-w-0 items-center gap-1.5 md:order-none md:w-auto md:max-w-md md:flex-1">
                  {searchActive && (
                    <button
                      type="button"
                      aria-label="Cerrar búsqueda"
                      onClick={exitSearch}
                      className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-white transition-colors hover:bg-white/10"
                    >
                      <ArrowLeft className="h-6 w-6" />
                    </button>
                  )}
                  {/* min-w-0: con la flecha visible, la barra se encoge en
                      vez de empujar el borde fuera de la pantalla. */}
                  <div className="min-w-0 flex-1">
                    <SearchAutocomplete query={searchQ} onQueryChange={typeSearch} onSubmit={submitSearch} onFocus={() => setSearchActive(true)} />
                  </div>
                </div>
              </>
            ) : pageTitle ? (
              <p className="min-w-0 flex-1 truncate text-base font-extrabold animate-[fade-in_.18s_ease-out]" aria-hidden="true">
                {pageTitle.title}
              </p>
            ) : (
              accountDrawer
                ? <span className="md:hidden"><AccountDrawerButton me={me} /></span>
                : <SpotifyLogo className="h-7 w-7 text-green md:hidden" />
            )}
            {topTools}
          </div>
          )}

          {/* Sin esperar la animación de salida: la pantalla nueva se monta (y empieza
              a cargar) en el mismo clic, como Spotify; solo entra con un fundido corto. */}
          <motion.div
              key={mobileLib ? "mobile-lib" : viewKey(view)}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.16, ease: "easeOut" }}
              className="pb-10"
            >
              {mobileLib ? (
                <LibraryView
                  navigate={(v) => {
                    setMobileLib(false);
                    navigate(v);
                  }}
                />
              ) : (
                <>
                  {view.type === "home" && (
                    <HomeView
                      me={me}
                      navigate={navigate}
                      onOpenDj={openDj}
                      dailyTracks={daily.tracks}
                      dailyStatus={daily.status}
                      onRecognized={(query) => {
                        submitSearch(query);
                        navigate({ type: "search" });
                      }}
                    />
                  )}
                  {view.type === "search" && <SearchView query={searchQ} setQuery={submitSearch} typeQuery={typeSearch} submitted={searchSubmitted} active={searchActive} navigate={navigate} discoveries={daily.tracks} />}
                  {view.type === "history" && <ListeningHistoryView />}
                  {view.type === "notifications" && <ArtistNotificationsView navigate={navigate} />}
                  {view.type === "dj" && (
                    <DjLiviView
                      me={me}
                      favoriteArtists={topArtists ?? []}
                      favoriteTracks={(topTracks ?? []).map((t) => toTrack(t))}
                      initialPrompt={djInitialPrompt}
                      onClearInitialPrompt={() => setDjInitialPrompt(null)}
                      navigate={navigate}
                    />
                  )}
                  {view.type === "playlist" && <PlaylistView id={view.id} navigate={navigate} setQuery={submitSearch} />}
                  {view.type === "album" && <AlbumView id={view.id} navigate={navigate} />}
                  {view.type === "artist" && <ArtistView id={view.id} navigate={navigate} />}
                  {view.type === "liked" && <LikedView me={me} navigate={navigate} />}
                  {view.type === "mix" && <MixView view={view} navigate={navigate} />}
                  {view.type === "djmix" && <MixerView navigate={navigate} />}
                  {view.type === "explore" && <ExploreView navigate={navigate} />}
                  {view.type === "offline" && <OfflineView />}
                  {view.type === "buzon" && <BuzonView />}
                  {view.type === "queue" && <QueueView />}
                  {view.type === "taste" && <TasteView navigate={navigate} setQuery={submitSearch} />}
                  {view.type === "settings" && <SettingsView onStartTutorial={startGuidedTour} />}
                  {view.type === "trash" && <TrashView navigate={navigate} />}
                  {view.type === "lab" && <LabView />}
                </>
              )}
            </motion.div>
        </main>

        {showNp && <NowPlayingPanel onClose={() => setShowNp(false)} navigate={navigate} />}
      </div>

      <div className="bg-canvas">
        <PlayerBar
          showNp={showNp}
          onToggleNp={() => setShowNp((s) => !s)}
          onOpenDj={() => openDj()}
          navigate={navigate}
        />
        {/* Navegación inferior en móvil */}
        <nav data-tour="navigation" className="grid grid-cols-6 border-t border-white/5 pb-[env(safe-area-inset-bottom)] lg:hidden">
          {mobileNav.map(({ type, label, Icon }) => {
            const active = type === "library" ? mobileLib : !mobileLib && view.type === type;
            return (
              <button
                key={type}
                type="button"
                onClick={() => {
                  if (type === "library") setMobileLib(true);
                  else {
                    setMobileLib(false);
                    navigate({ type });
                  }
                }}
                className={`flex flex-col items-center gap-1 py-2 text-[11px] transition-[color,transform] duration-150 active:scale-90 ${active ? "font-bold text-white" : "text-sub"}`}
              >
                <span className="relative">
                  <Icon className="h-6 w-6" strokeWidth={active ? 2.4 : 1.8} />
                  {type === "offline" && offlineCount > 0 && (
                    <span className="absolute -right-2 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-green px-1 text-[11px] font-extrabold text-black">
                      {offlineCount > 99 ? "99+" : offlineCount}
                    </span>
                  )}
                  {type === "notifications" && unreadNotifications > 0 && (
                    <span className="absolute -right-2 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-green px-1 text-[11px] font-extrabold text-black">
                      {unreadNotifications > 99 ? "99+" : unreadNotifications}
                    </span>
                  )}
                </span>
                {label}
              </button>
            );
          })}
        </nav>
      </div>

      {wrapped && <WrappedStory stats={wrapped} onClose={() => setWrapped(null)} />}

      {openGiftCode !== null && (
        <div className="fixed inset-0 z-[80] overflow-y-auto bg-black">
          <button
            type="button"
            onClick={() => setOpenGiftCode(null)}
            aria-label="Cerrar regalo"
            title="Cerrar regalo"
            className="fixed right-4 top-4 z-[90] grid h-10 w-10 place-items-center rounded-full bg-black/70 text-white/85 backdrop-blur transition-colors hover:bg-white/10 hover:text-white"
            style={{ top: "max(1rem, env(safe-area-inset-top))" }}
          >
            <X className="h-5 w-5" />
          </button>
          <BuzonPlayer code={openGiftCode} />
        </div>
      )}

      {openPartyCode !== null && (
        <div className="fixed inset-0 z-[80] overflow-y-auto bg-black" onClickCapture={(event) => {
          // «Haz tu propio Wrapped» lleva al inicio: dentro de la app basta con cerrar el quiz.
          if ((event.target as Element | null)?.closest("a[href='/']")) { event.preventDefault(); setOpenPartyCode(null); }
        }}>
          <button
            type="button"
            onClick={() => setOpenPartyCode(null)}
            aria-label="Cerrar Wrapped Party"
            title="Cerrar Wrapped Party"
            className="fixed right-4 top-4 z-[90] grid h-10 w-10 place-items-center rounded-full bg-black/70 text-white/85 backdrop-blur transition-colors hover:bg-white/10 hover:text-white"
            style={{ top: "max(1rem, env(safe-area-inset-top))" }}
          >
            <X className="h-5 w-5" />
          </button>
          <WrappedPartyPlay code={openPartyCode} />
        </div>
      )}

      <ManualPlayPill />
      <ConfirmDialog
        open={Boolean(offlineConfirm)}
        danger={false}
        title="¿Actualizar «Sin conexión»?"
        message={`Hay ${offlineConfirm?.count ?? 30} canciones nuevas para tu playlist sin conexión de esta semana. Se descargarán en este dispositivo y reemplazarán las automáticas de la semana pasada (tus descargas manuales se conservan).`}
        confirmLabel="Descargar"
        cancelLabel="Ahora no"
        onConfirm={() => { offlineConfirm?.resolve(true); setOfflineConfirm(null); }}
        onCancel={() => { offlineConfirm?.resolve(false); setOfflineConfirm(null); }}
      />
      <GuidedTour open={tourOpen} onClose={closeGuidedTour} onNavigate={navigateGuidedTour} startToken={tourStartToken} />
      <AnimatePresence>
        {player.notice && (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            className="pointer-events-none fixed bottom-28 left-1/2 z-[60] -translate-x-1/2 rounded-lg bg-[#2e77d0] px-4 py-2.5 text-sm font-medium text-white shadow-2xl"
          >
            {player.notice}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function UserMenu({
  me,
  onSwitchAccount,
  navigate,
  onStartTutorial,
}: {
  me: SpUser;
  onSwitchAccount?: () => void;
  navigate: (v: View) => void;
  onStartTutorial?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const labAccess = useLabAccess();
  const labEnabled = labAccess !== "none";
  const carMode = useLabFeature("car-mode");
  const avatar = pickImage(me.images, "sm");

  const handleLogout = () => {
    setOpen(false);
    clearClientSession();
    if (onSwitchAccount) onSwitchAccount();
    if (isAndroid()) {
      void apiFetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    } else {
      apiFetch("/api/auth/logout").catch(() => null);
    }
  };

  return (
    <div className="relative">
      {open && <button type="button" aria-label="Cerrar" className="fixed inset-0 z-40 cursor-default" onClick={() => setOpen(false)} />}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-2 rounded-full bg-black/70 p-0.5 pr-2 hover:bg-black"
      >
        {avatar ? (
          <Cover src={avatar} alt={me.display_name ?? "Tú"} className="h-7 w-7" rounded="rounded-full" />
        ) : (
          <span className="grid h-7 w-7 place-items-center rounded-full bg-green text-xs font-bold text-black">
            {(me.display_name ?? "?")[0]?.toUpperCase()}
          </span>
        )}
        <span className="hidden max-w-[140px] truncate text-sm font-bold sm:block">{me.display_name}</span>
        <ChevronDown className="h-4 w-4 text-sub" />
      </button>
      {open && (
        <div className="absolute right-0 top-full z-50 mt-2 w-60 rounded-md bg-cardh p-1 text-left shadow-2xl">
          <p className="truncate px-3 py-2.5 text-xs text-sub">
            {me.id === "guest" ? "Modo sin cuenta" : `Conectado como ${me.display_name ?? me.id}`}
          </p>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              if (onSwitchAccount) onSwitchAccount();
            }}
            className="block w-full rounded px-3 py-2.5 text-left text-sm font-semibold text-green hover:bg-white/10"
          >
            {me.id === "guest" ? "Iniciar sesión con mi cuenta" : "Cambiar cuenta de Spotify"}
          </button>
          {isAndroid() && (
            <button
              type="button"
              onClick={() => { setOpen(false); window.dispatchEvent(new Event("onda:settings")); }}
              className="flex w-full items-center gap-2 rounded px-3 py-2.5 text-left text-sm hover:bg-white/10"
            >
              <Settings className="h-4 w-4" /> Ajustes del servidor
            </button>
          )}
          {me.id !== "guest" && (
            <a
              href={`https://open.spotify.com/user/${me.id}`}
              target="_blank"
              rel="noreferrer"
              className="block rounded px-3 py-2.5 text-sm hover:bg-white/10"
            >
              Ver perfil en Spotify
            </a>
          )}
          {onStartTutorial && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onStartTutorial();
              }}
              className="block w-full rounded px-3 py-2.5 text-left text-sm font-semibold text-green-hi hover:bg-white/10"
            >
              Volver a ver el tutorial
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              navigate({ type: "taste" });
            }}
            className="flex w-full items-center gap-2 rounded px-3 py-2.5 text-left text-sm hover:bg-white/10"
          >
            <BarChart3 className="h-4 w-4 text-green" />
            Mi perfil musical
          </button>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              navigate({ type: "settings" });
            }}
            className="flex w-full items-center gap-2 rounded px-3 py-2.5 text-left text-sm hover:bg-white/10"
          >
            <Settings2 className="h-4 w-4" />
            Configuraciones
          </button>
          {carMode && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setLabLive({ carModeOpen: true });
              }}
              className="flex w-full items-center gap-2 rounded px-3 py-2.5 text-left text-sm hover:bg-white/10"
            >
              <Car className="h-4 w-4 text-sky-300" />
              Modo coche
            </button>
          )}
          {labEnabled && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                navigate({ type: "lab" });
              }}
              className="flex w-full items-center gap-2 rounded px-3 py-2.5 text-left text-sm hover:bg-white/10"
            >
              <FlaskConical className="h-4 w-4 text-green" />
              {labAccess === "extras" ? "Extras" : "Laboratorio"}
            </button>
          )}
          <button
            type="button"
            onClick={handleLogout}
            className="flex w-full items-center gap-2 rounded px-3 py-2.5 text-left text-sm hover:bg-white/10"
          >
            <LogOut className="h-4 w-4" />
            Cerrar sesión
          </button>
        </div>
      )}
    </div>
  );
}
