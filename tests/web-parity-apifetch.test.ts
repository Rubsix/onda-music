import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guardián del port aditivo web→app: las vistas y librerías que se comparten
 * entre la web y el shell Android NO pueden llamar a la API con rutas
 * relativas (`fetch("/api/...")`). Dentro del WebView el origen es
 * https://onda.local (el bundle local), así que esas llamadas nunca llegan al
 * backend y la función muere en silencio (sincronización «sin base de datos»,
 * «Mis dedicatorias» vacío, DJ Livi mudo...). Toda llamada debe usar
 * `apiFetch`, que prefija la URL del servidor en Android y respeta el
 * mismo-origen en la web.
 */

const root = process.cwd();
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

/** Archivos compartidos web/app que hablan con nuestra API. */
const SHARED_API_CALLERS = [
  "src/lib/music-cloud-sync.ts",
  "src/lib/lyrics-translate.ts",
  "src/components/MailHistoryModal.tsx",
  "src/components/DjLivi.tsx",
  "src/components/HomeExperiences.tsx",
  "src/components/BuzonPlayer.tsx",
  "src/components/DedicateModal.tsx",
  "src/components/MusicApp.tsx",
  "src/components/views/SearchView.tsx",
  "src/components/views/SearchSuggestions.tsx",
  "src/components/TurnPlaylist.tsx",
  "src/hooks/useLocalPlaylists.ts",
];

describe("paridad web→app: nada de fetch relativo a /api en el shell compartido", () => {
  for (const file of SHARED_API_CALLERS) {
    it(`${file} usa apiFetch para toda llamada a /api`, () => {
      const source = read(file);
      // fetch( "/api/..." ) directo (sin importar comillas o template literals)
      const plainCall = /[^A-Za-z]fetch\(\s*[`"']\/api\//.test(source) ||
        /[^A-Za-z]fetch\(\s*`\/api\//.test(source);
      expect(plainCall).toBe(false);
      expect(source).toContain('from "@/lib/backend"');
    });
  }

  it("«Pasa el control» llega al backend desde el APK (apiFetch + origen shell admitido)", () => {
    const component = read("src/components/TurnPlaylist.tsx");
    expect(component).toContain('apiFetch("/api/turn-playlist"');
    expect(component).toContain("apiFetch(`/api/spotify/search");
    const route = read("src/app/api/turn-playlist/route.ts");
    expect(route).toContain('import { hasSameOrigin } from "@/lib/request-security"');
    expect(route).toContain("if (!hasSameOrigin(request))");
    // La lista de orígenes de la app vive solo en cors.ts y la validación la usa.
    expect(read("src/lib/request-security.ts")).toContain("return isNativeRequest(request);");
    expect(read("src/lib/cors.ts")).toContain('DEFAULT_NATIVE_ORIGINS = ["https://onda.local"]');
  });

  it("el origen de invitaciones Jam es el dominio verificable (assetlinks publicado)", () => {
    const links = read("src/lib/jam-links.ts");
    expect(links).toContain(
      'JAM_APP_LINK_ORIGIN = "https://spotv3.vercel.app"',
    );
    // Compatibilidad con invitaciones viejas del alias de la rama «arena».
    expect(links).toContain('"spotv3-git-arena-5ef6b9d3-spotv3-rubsix.vercel.app"');
  });

  it("el manifiesto declara App Links verificables para el dominio de invitación", () => {
    const manifest = read("android/app/src/main/AndroidManifest.xml");
    expect(manifest).toContain('android:autoVerify="true"');
    expect(manifest).toContain('android:host="spotv3.vercel.app"');
    // El esquema propio sigue admitido como respaldo.
    expect(manifest).toContain('android:scheme="onda" android:host="jam"');
  });

  it("public/ expone assetlinks.json con el paquete de la app", () => {
    const assetlinks = read("public/.well-known/assetlinks.json");
    expect(assetlinks).toContain("app.onda.music");
    expect(assetlinks).toContain("delegate_permission/common.handle_all_urls");
  });

  it("los enlaces del regalo usan el dominio público, nunca el origen local del WebView", () => {
    for (const file of ["src/components/DedicateModal.tsx", "src/components/MailHistoryModal.tsx"]) {
      const source = read(file);
      expect(source).toContain('from "@/lib/public-web"');
      // window.location.origin dentro de la app es https://onda.local: regalo roto.
      expect(source).not.toContain("window.location.origin}/buzon");
      expect(source).not.toContain("href={`/buzon/");
    }
    const publicWeb = read("src/lib/public-web.ts");
    expect(publicWeb).toContain(
      'PUBLIC_WEB_ORIGIN = "https://spotv3.vercel.app"',
    );
  });

  it("la invitación Jam salta a la app ANTES del portón de login", () => {
    const gate = read("src/components/AppGate.tsx");
    expect(gate).toContain("buildJamAppIntentUri");
    expect(gate).toContain("useJamInviteAppJump");
  });

  it("el regalo se reproduce dentro de la app (BuzonPlayer portable + App Link /buzon/)", () => {
    const player = read("src/components/BuzonPlayer.tsx");
    // Sin dependencias Next: el reproductor del regalo corre en el shell Vite del APK.
    expect(player).not.toMatch(/from ["']next\//);
    expect(player).toContain("ExternalScript");

    const app = read("src/components/MusicApp.tsx");
    expect(app).toContain('import("@/components/BuzonPlayer")');
    expect(app).toContain('"onda:open-gift"');
    expect(app).toContain('"onda.pending.gift"');

    const main = read("mobile/main.tsx");
    expect(main).toContain("giftCodeFromAndroidUrl");

    const parser = read("src/lib/public-web.ts");
    expect(parser).toContain("giftCodeFromAndroidUrl");
    expect(parser).toContain('"spotv3.vercel.app"');

    const manifest = read("android/app/src/main/AndroidManifest.xml");
    expect(manifest).toContain('android:pathPrefix="/buzon/"');
    // dominio de la app + dominio raíz, cada uno con su filtro
    expect(manifest.match(/android:pathPrefix="\/buzon\//g) ?? []).toHaveLength(2);
  });

  it("assetlinks.json declara la huella de la firma debug persistente (secret)", () => {
    // Si la huella no coincide con el cert que firma el APK, Google no verifica
    // los App Links y cada actualización exigiría desinstalar.
    const assetlinks = read("public/.well-known/assetlinks.json");
    expect(assetlinks).toContain(
      "D3:CB:BB:BC:42:E1:13:04:8B:CA:96:63:42:EF:01:12:2A:BE:A0:41:1E:4C:D0:3D:8E:CE:9B:B6:6A:C9:63:37",
    );
  });

  it("la página pública del regalo salta a la app (onda://gift) sin depender de verificación", () => {
    const page = read("src/app/buzon/[code]/page.tsx");
    expect(page).toContain("GiftAppJump");
    const jump = read("src/components/GiftAppJump.tsx");
    expect(jump).toContain("buildGiftAppIntentUri");
    expect(jump).toContain("jamAppOpenAlreadyFellBack");
    const open = read("src/lib/jam-app-open.ts");
    expect(open).toContain("intent://gift");
    const manifest = read("android/app/src/main/AndroidManifest.xml");
    expect(manifest).toContain('android:scheme="onda" android:host="gift"');
    const parser = read("src/lib/public-web.ts");
    expect(parser).toContain('url.protocol === "onda:" && url.hostname === "gift"');
  });

  it("cada dominio App Link tiene su propio intent-filter verificable", () => {
    const manifest = read("android/app/src/main/AndroidManifest.xml");
    const filters = manifest.split('<intent-filter android:autoVerify="true">').length - 1;
    expect(filters).toBeGreaterThanOrEqual(2);
  });

  it("serializa el Jam y no reinicia audio por jitter de red", () => {
    const jam = read("src/components/Jam.tsx");
    expect(jam).toContain("document.hidden ? JAM_BACKGROUND_SYNC_INTERVAL_MS : JAM_VISIBLE_SYNC_INTERVAL_MS");
    const sync = read("src/lib/jam-playback-sync.ts");
    expect(sync).toContain("JAM_VISIBLE_SYNC_INTERVAL_MS = 1_000");
    // Por debajo de 1 s ya no se salta: se acelera o frena un poco (sin cortes).
    expect(sync).toContain("JAM_POSITION_DRIFT_THRESHOLD_MS = 1_000");
    expect(sync).toContain("JAM_NUDGE_DEADBAND_MS = 60");
    expect(jam.match(/if \(stop \|\| inFlight\) return;/g)?.length).toBeGreaterThanOrEqual(2);
    expect(jam).not.toContain("setInterval(beat,");
    expect(jam).not.toContain("setInterval(poll,");
    expect(jam).not.toContain("p.toggle()");
    expect(jam).toContain("p.setPlaybackPaused(desiredPaused)");
    // planJamCorrection decide entre no tocar, ajustar la velocidad o saltar (con shouldHardSyncJamPosition).
    expect(jam).toContain("planJamCorrection");
    expect(sync).toContain("shouldHardSyncJamPosition(localPositionMs, targetPositionMs");
    const service = read("android/app/src/main/java/app/onda/music/OndaPlaybackService.java");
    expect(service).toContain("JAM_HEARTBEAT_INTERVAL_MS = 1_500L");
  });
});
