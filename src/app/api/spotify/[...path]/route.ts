import { NextRequest, NextResponse } from "next/server";
import { hasSameOrigin } from "@/lib/request-security";
import { addSpotifyPlaylistItems, createSpotifyPlaylist, createSpotifyPlaylistInvite, removePlaylistFromLibrary, removeSpotifyPlaylistItems, replaceSpotifyPlaylistItems, updateSpotifyPlaylist } from "@/lib/spotify-writes";
import {
  resolveSpotuiSession,
  spotuiAreInLibrary,
  spotuiGetAlbum,
  spotuiGetArtistOverview,
  spotuiGetHomeFeed,
  spotuiGetLikedTracks,
  spotuiGetLyrics,
  spotuiGetMe,
  spotuiGetMostPlayedTracks,
  spotuiGetMyAlbums,
  spotuiGetMyArtists,
  spotuiGetMyPlaylists,
  spotuiGetPlaylist,
  spotuiGetPlaylistItems,
  spotuiGetYourEpisodes,
  spotuiGetRecentlyPlayed,
  spotuiGetTopArtists,
  spotuiGetTopTracks,
  spotuiGetTrackCredits,
  spotuiGetTrackRadio,
  spotuiModifyLibrary,
  spotuiSearch,
} from "@/lib/spotui-engine";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ path: string[] }> };

/** Se activa al primer 429 de la REST para no volver a llamarla en esta instancia. */
let restQuotaBlocked = false;

/** Caché corta de búsquedas para que cambiar de canción no espere. */
const searchCache = new Map<string, { at: number; data: unknown }>();

function jsonRes(data: unknown, status = 200): NextResponse {
  return NextResponse.json(data, {
    status,
    headers: { "cache-control": "no-store" },
  });
}

async function handle(req: NextRequest, ctx: Ctx): Promise<NextResponse> {
  if (req.method !== "GET" && !hasSameOrigin(req)) {
    return jsonRes({ error: { message: "Solicitud de otro origen rechazada." } }, 403);
  }

  const { path } = await ctx.params;
  const route = path.join("/");
  const sp = req.nextUrl.searchParams;
  const limit = Math.min(100, Math.max(1, Number(sp.get("limit") ?? 50)));
  const offset = Math.max(0, Number(sp.get("offset") ?? 0));

  let session;
  try {
    session = await resolveSpotuiSession(req.headers);
  } catch (e) {
    return jsonRes({ error: { message: (e as Error).message || "token_error" } }, 503);
  }

  try {
    // 1. Perfil de usuario
    if (req.method === "GET" && route === "me") {
      return jsonRes(await spotuiGetMe(session));
    }

    // 2. Feed Home real de Spotify (GQL home: Daily Mix, Discover Weekly, etc.)
    if (req.method === "GET" && route === "home") {
      return jsonRes(await spotuiGetHomeFeed(session.token));
    }

    // 3. Biblioteca del usuario y Top (GQL libraryV3 / fetchLibraryTracks / user-profile-view)
    if (req.method === "GET" && route === "me/playlists") {
      return jsonRes(await spotuiGetMyPlaylists(session, limit, offset));
    }
    if (req.method === "POST" && route === "me/playlists") {
      if (session.mode !== "sp_dc" && session.mode !== "oauth") {
        return jsonRes({ error: { message: "Tu sesión puede leer Spotify, pero para crear playlists en tu cuenta necesitas conectarla con el método Spotui completo." } }, 403);
      }
      const body = (await req.json().catch(() => ({}))) as {
        name?: string;
        description?: string;
        public?: boolean;
        collaborative?: boolean;
      };
      const created = await createSpotifyPlaylist(
        session.token,
        body.name?.trim() || "Mi Playlist",
        body.description?.trim() || "",
        { collaborative: body.collaborative === true },
      );
      return jsonRes(created, 201);
    }
    if (req.method === "GET" && route === "me/albums") {
      return jsonRes(await spotuiGetMyAlbums(session, limit, offset));
    }
    if (req.method === "GET" && route === "me/following") {
      return jsonRes(await spotuiGetMyArtists(session, limit, offset));
    }
    if (req.method === "GET" && route === "me/tracks") {
      return jsonRes(await spotuiGetLikedTracks(session, limit, offset));
    }
    if (req.method === "GET" && route === "me/top/artists") {
      return jsonRes(await spotuiGetTopArtists(session));
    }
    if (req.method === "GET" && route === "me/top/tracks") {
      if (sp.get("aggregate") === "1") {
        const top = await spotuiGetMostPlayedTracks(session, limit);
        if (top.quotaExceeded) restQuotaBlocked = true;
        return jsonRes(top);
      }
      return jsonRes(await spotuiGetTopTracks(session));
    }
    if (req.method === "GET" && route === "me/player/recently-played") {
      return jsonRes(await spotuiGetRecentlyPlayed(session));
    }

    // 4. Guardar / quitar de la biblioteca (GQL addToLibrary / removeFromLibrary)
    if ((req.method === "PUT" || req.method === "DELETE") && (route === "me/library" || route === "me/tracks")) {
      const urisParam = sp.get("uris") ?? "";
      const idsParam = sp.get("ids") ?? "";
      const uris = urisParam
        ? urisParam.split(",").filter(Boolean)
        : idsParam
          ? idsParam.split(",").filter(Boolean).map((id) => `spotify:track:${id}`)
          : [];
      if (uris.length > 0) {
        if (req.method === "DELETE") {
          // Las playlists se quitan de la biblioteca con un delta REM sobre el
          // rootlist; removeFromLibrary no las deslista.
          const playlistsUris = uris.filter((u) => u.startsWith("spotify:playlist:"));
          const otherUris = uris.filter((u) => !u.startsWith("spotify:playlist:"));
          await Promise.all([
            ...playlistsUris.map((uri) => removePlaylistFromLibrary(session.token, uri).catch(() => null)),
            ...(otherUris.length ? [spotuiModifyLibrary(session, otherUris, false).catch(() => false)] : []),
          ]);
        } else {
          await spotuiModifyLibrary(session, uris, true).catch(() => false);
        }
      }
      return new NextResponse(null, { status: 204 });
    }

    // 4.5 "Tus episodios": colección especial de Spotify (no es una playlist real).
    if (req.method === "GET" && path[0] === "playlists" && path[1] === "your-episodes" && path.length === 2) {
      const page = await spotuiGetYourEpisodes(session, 1, 0);
      return jsonRes({
        id: "your-episodes",
        name: "Tus episodios",
        uri: "spotify:user:collection:your-episodes",
        description: "Los episodios que guardas en tu cuenta de Spotify.",
        images: [],
        owner: { id: "tu", display_name: "Tú" },
        collaborative: false,
        tracks: { total: page.total },
        items: { total: page.total },
      });
    }
    if (
      req.method === "GET" &&
      path[0] === "playlists" &&
      path[1] === "your-episodes" &&
      path.length === 3 &&
      (path[2] === "items" || path[2] === "tracks")
    ) {
      return jsonRes(await spotuiGetYourEpisodes(session, limit, offset));
    }

    // 5. Playlists (GQL fetchPlaylist: funciona incluso con Daily Mix y editoriales 37i9dQZF1...)
    if (req.method === "GET" && path[0] === "playlists" && path.length === 2) {
      return jsonRes(await spotuiGetPlaylist(session.token, path[1]));
    }
    if (req.method === "POST" && path[0] === "playlists" && path.length === 3 && path[2] === "invite") {
      if (session.mode !== "sp_dc" && session.mode !== "oauth") {
        return jsonRes({ error: { message: "Esta sesión es de solo lectura. Para invitar colaboradores, conecta la cuenta completa con Spotui." } }, 403);
      }
      const inviteUrl = await createSpotifyPlaylistInvite(session.token, path[1]);
      return jsonRes({ inviteUrl }, 201);
    }
    if (
      req.method === "GET" &&
      path[0] === "playlists" &&
      path.length === 3 &&
      (path[2] === "items" || path[2] === "tracks")
    ) {
      return jsonRes(await spotuiGetPlaylistItems(session.token, path[1], limit, offset));
    }
    if (
      req.method === "POST" &&
      path[0] === "playlists" &&
      path.length === 3 &&
      (path[2] === "items" || path[2] === "tracks")
    ) {
      if (session.mode !== "sp_dc" && session.mode !== "oauth") {
        return jsonRes({ error: { message: "Esta sesión es de solo lectura. Para modificar Spotify, conecta la cuenta completa con Spotui." } }, 403);
      }
      const body = (await req.json().catch(() => ({}))) as { uris?: string[] };
      await addSpotifyPlaylistItems(session.token, path[1], body.uris ?? []);
      return new NextResponse(null, { status: 201 });
    }
    if (
      req.method === "DELETE" &&
      path[0] === "playlists" &&
      path.length === 3 &&
      (path[2] === "items" || path[2] === "tracks")
    ) {
      if (session.mode !== "sp_dc" && session.mode !== "oauth") {
        return jsonRes({ error: { message: "Esta sesión es de solo lectura. Para modificar Spotify, conecta la cuenta completa con Spotui." } }, 403);
      }
      const body = (await req.json().catch(() => ({}))) as {
        items?: { uri?: string }[];
        uris?: string[];
        tracks?: { uri?: string }[];
      };
      const uris = [
        ...(body.uris ?? []),
        ...(body.items ?? []).map((item) => item.uri ?? ""),
        ...(body.tracks ?? []).map((item) => item.uri ?? ""),
      ].filter(Boolean);
      await removeSpotifyPlaylistItems(session.token, path[1], uris);
      return new NextResponse(null, { status: 200 });
    }
    if (
      req.method === "PUT" &&
      path[0] === "playlists" &&
      path.length === 3 &&
      (path[2] === "items" || path[2] === "tracks")
    ) {
      if (session.mode !== "sp_dc" && session.mode !== "oauth") {
        return jsonRes({ error: { message: "Esta sesión es de solo lectura. Para renovar Spotify, conecta la cuenta completa con Spotui." } }, 403);
      }
      const body = (await req.json().catch(() => ({}))) as { uris?: string[] };
      await replaceSpotifyPlaylistItems(session.token, path[1], (body.uris ?? []).slice(0, 1_000));
      return new NextResponse(null, { status: 200 });
    }
    if (req.method === "PUT" && path[0] === "playlists" && path.length === 2) {
      if (session.mode !== "sp_dc" && session.mode !== "oauth") {
        return jsonRes({ error: { message: "Esta sesión es de solo lectura. Para editar Spotify, conecta la cuenta completa con Spotui." } }, 403);
      }
      const body = (await req.json().catch(() => ({}))) as { name?: string; description?: string };
      await updateSpotifyPlaylist(session.token, path[1], body.name, body.description);
      return new NextResponse(null, { status: 200 });
    }

    // 6. Álbumes (GQL getAlbum)
    if (req.method === "GET" && path[0] === "albums" && path.length === 2) {
      return jsonRes(await spotuiGetAlbum(session.token, path[1]));
    }

    // 7. Artistas (GQL queryArtistOverview: perfil, top tracks, discografía, relacionados)
    if (req.method === "GET" && path[0] === "artists" && path.length === 2) {
      return jsonRes(await spotuiGetArtistOverview(session.token, path[1]));
    }
    if (req.method === "GET" && path[0] === "artists" && path.length === 3 && path[2] === "albums") {
      const groups = new Set(["album", "single", "compilation", "appears_on"]);
      const includeGroups = [...new Set(
        (sp.get("include_groups") ?? "album,single,compilation")
          .split(",")
          .map((group) => group.trim())
          .map((group) => group === "ep" ? "single" : group)
          .filter((group) => groups.has(group)),
      )].join(",") || "album,single,compilation";

      // El queryArtistOverview de Spotui sirve para el resumen, pero su lista
      // de discografía está limitada y puede omitir lanzamientos históricos.
      // El catálogo de álbumes es público: consultar REST independientemente
      // de la cuota de endpoints personales (que puede bloquearse desde otra vista)
      // y del modo de sesión, también para cuentas invitadas/perfiles.
      if (session.token) {
        const params = new URLSearchParams({
          include_groups: includeGroups,
          limit: String(Math.min(50, limit)),
          offset: String(offset),
        });
        const market = sp.get("market");
        if (market && market !== "from_token" && /^[A-Za-z]{2}$/.test(market)) {
          params.set("market", market.toUpperCase());
        }
        const target = `https://api.spotify.com/v1/artists/${encodeURIComponent(path[1])}/albums?${params}`;
        try {
          const upstream = await fetch(target, {
            headers: {
              Authorization: `Bearer ${session.token}`,
              "User-Agent":
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
              "app-platform": "WebPlayer",
              Origin: "https://open.spotify.com",
              Referer: "https://open.spotify.com/",
            },
            cache: "no-store",
          });
          if (upstream.ok) return jsonRes(await upstream.json());
          if (upstream.status === 429) restQuotaBlocked = true;
        } catch {
          // Degradar a la discografía GQL si la REST no responde.
        }
      }

      // Respaldo del overview si la REST está limitada o no disponible.
      const ov = await spotuiGetArtistOverview(session.token, path[1]);
      const items = ov.albums.slice(offset, offset + Math.min(50, limit));
      return jsonRes({ items, total: ov.albums.length, limit: Math.min(50, limit), offset, next: null });
    }
    if (req.method === "GET" && path[0] === "artists" && path.length === 3 && path[2] === "top-tracks") {
      const ov = await spotuiGetArtistOverview(session.token, path[1]);
      return jsonRes({ tracks: ov.topTracks });
    }
    if (req.method === "GET" && path[0] === "artists" && path.length === 3 && path[2] === "related-artists") {
      const ov = await spotuiGetArtistOverview(session.token, path[1]);
      return jsonRes({ artists: ov.relatedArtists });
    }

    // 8. Búsqueda (GQL searchDesktop: sin límites 429)
    if (req.method === "GET" && route === "search") {
      const q = (sp.get("q") ?? "").trim();
      if (!q) {
        return jsonRes({
          tracks: { items: [], total: 0, limit, next: null },
          albums: { items: [], total: 0, limit, next: null },
          artists: { items: [], total: 0, limit, next: null },
          playlists: { items: [], total: 0, limit, next: null },
        });
      }
      // Caché en memoria: las búsquedas repetidas (volver atrás, reescribir la
      // misma palabra) responden al instante sin volver a pegarle a Spotify.
      const cacheKey = `${q.toLowerCase()}|${limit}|${offset}`;
      const cached = searchCache.get(cacheKey);
      if (cached && Date.now() - cached.at < 10 * 60_000) {
        return jsonRes(cached.data);
      }
      const result = await spotuiSearch(session.token, q, limit, offset);
      if (searchCache.size > 120) searchCache.clear();
      searchCache.set(cacheKey, { at: Date.now(), data: result });
      return jsonRes(result);
    }

    // 9. Radio / Recomendaciones reales de Spotify (inspiredby-mix + internalLinkRecommenderTrack)
    if (req.method === "GET" && path[0] === "track-radio" && path[1]) {
      const tracks = await spotuiGetTrackRadio(session.token, path[1]);
      return jsonRes({ tracks });
    }

    // 9b. Créditos de la canción (spclient track-credits-view)
    if (req.method === "GET" && path[0] === "track-credits" && path[1]) {
      return jsonRes(await spotuiGetTrackCredits(session.token, path[1]));
    }

    // 10. Letras sincronizadas oficiales de Spotify (spclient color-lyrics)
    if (req.method === "GET" && path[0] === "lyrics" && path[1]) {
      try {
        return jsonRes(await spotuiGetLyrics(session.token, path[1]));
      } catch {
        return jsonRes({ synced: false, lines: [] }, 404);
      }
    }

    // 11. Estado "guardado" por GQL (el REST está bloqueado por cuota)
    if (req.method === "GET" && route.endsWith("contains")) {
      const raw = sp.get("uris") ?? sp.get("ids") ?? "";
      const ids = raw.split(",").filter(Boolean);
      if (!ids.length) return jsonRes([]);
      const uris = (sp.get("uris") ? ids : ids.map((id) => `spotify:track:${id}`));
      return jsonRes(await spotuiAreInLibrary(session.token, uris));
    }

    // 12. Endpoints REST de usuario (recently-played, top)
    if (!restQuotaBlocked && (session.mode === "sp_dc" || session.mode === "oauth")) {
      const target = `https://api.spotify.com/v1/${path.map(encodeURIComponent).join("/")}${req.nextUrl.search}`;
      const upstream = await fetch(target, {
        method: req.method,
        headers: {
          Authorization: `Bearer ${session.token}`,
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
          "app-platform": "WebPlayer",
          Origin: "https://open.spotify.com",
          Referer: "https://open.spotify.com/",
        },
        cache: "no-store",
      });
      if (upstream.ok) {
        if (upstream.status === 204) return new NextResponse(null, { status: 204 });
        const data = await upstream.json();
        return jsonRes(data);
      }
      if (upstream.status === 429) {
        // La REST de Spotify aplica cuota al token de web player: dejar de
        // insistir evita esperas inútiles en cada pantalla.
        restQuotaBlocked = true;
      }
    }

    // Respuesta vacía tolerante para que ninguna vista falle si Spotify limita la REST
    return jsonRes({ items: [], total: 0, limit, next: null });
  } catch (e) {
    return jsonRes({ error: { message: (e as Error).message || "spotify_error" } }, 500);
  }
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const DELETE = handle;
