/**
 * Tokens PO (Proof of Origin) para YouTube.
 *
 * Cuando la IP está marcada, el player responde LOGIN_REQUIRED a todos los
 * clientes. Un token PO atestigua cliente genuino (protocolo WebPO público)
 * y desbloquea la respuesta: va en `serviceIntegrityDimensions` del request
 * player y como `pot` en las URLs de GoogleVideo.
 *
 * Flujo: reto de la homepage → BotGuard (jsdom+canvas) → GenerateIT →
 * minter en caché → mint barato por binding (video_id o visitor_data).
 *
 * Todo fallo devuelve null: quien llama cae al comportamiento previo.
 * SOLO SERVIDOR (la ruta /api/yt/audio): jsdom/canvas no van al cliente.
 */
import type { WebPoMinter } from "bgutils-js/webpo";
import type { WebPoSignalOutput } from "bgutils-js/shared-types";
// Sin imports con carga: lo pesado se importa dinámicamente dentro de
// try/catch para que un fallo de módulo jamás tumbe la ruta (500).

/** Clave pública del endpoint de atestación (estable desde hace años). */
const REQUEST_KEY = "O43z0dpjhgX20SCx4KAo";
const TOKEN_TTL_MS = 6 * 3600_000;

let domReady = false;

/** DOM mínimo para BotGuard (una vez por instancia; usa canvas si está instalado). */
async function ensureDom(): Promise<void> {
  if (domReady) return;
  const { JSDOM, VirtualConsole } = await import("jsdom");
  const dom = new JSDOM(
    '<!DOCTYPE html><html lang="en"><head><title></title></head><body></body></html>',
    {
      url: "https://www.youtube.com/",
      referrer: "https://www.youtube.com/",
      virtualConsole: new VirtualConsole(),
    },
  );
  const g = globalThis as unknown as Record<string, unknown>;
  g.window = dom.window;
  g.document = dom.window.document;
  g.location = dom.window.location;
  g.origin = dom.window.origin;
  if (!("navigator" in globalThis)) {
    Object.defineProperty(globalThis, "navigator", { value: dom.window.navigator });
  }
  try {
    hasCanvas = dom.window.document.createElement("canvas").getContext("2d") !== null;
  } catch {
    hasCanvas = false;
  }
  domReady = true;
}

interface BgChallenge {
  program?: string;
  globalName?: string;
  interpreterUrl?: { privateDoNotAccessOrElseTrustedResourceUrlWrappedValue?: string };
}

let minter: { m: WebPoMinter; expiry: number } | null = null;
let minterInflight: Promise<WebPoMinter | null> | null = null;
const tokenCache = new Map<string, { token: string; at: number }>();
let visitorCache = { at: 0, data: "" };
let lastErr = "";
let hasCanvas = false;
/** Ultimo paso que fallo (codigo + detalle). Solo triage; se pisa entre llamadas. */
export function poLastError(): string {
  return lastErr;
}
export function poHasCanvas(): boolean {
  return hasCanvas;
}
function errShort(e: unknown): string {
  const m = e instanceof Error ? `${e.name} ${e.message}` : String(e);
  return m.replace(/\s+/g, " ").slice(0, 48);
}
function fail(code: string): null {
  lastErr = code;
  return null;
}

async function buildMinter(): Promise<WebPoMinter | null> {
  if (minter && Date.now() < minter.expiry) return minter.m;
  if (minterInflight) return minterInflight;
  minterInflight = (async () => {
    let step = "init";
    try {
      step = "load";
      await ensureDom();
      const [{ BotGuardClient }, { WebPoMinter: Minter }, { buildURL, getHeaders, parseLooseJSON, USER_AGENT }] =
        await Promise.all([
          import("bgutils-js/botguard"),
          import("bgutils-js/webpo"),
          import("bgutils-js/utils"),
        ]);
      step = "page";
      // 1. Reto vigente de la homepage (ytcfg + ytAtN van juntos).
      const page = await fetch("https://www.youtube.com", {
        headers: { "User-Agent": USER_AGENT, "Accept-Language": "en-US,en;q=0.7" },
        signal: AbortSignal.timeout(6000),
        cache: "no-store",
      });
      if (!page.ok) return fail(`page http${page.status}`);
      const html = await page.text();
      const ytcfg = html.match(/ytcfg\.set\(\s*(\{[\s\S]+?\})\s*\);/);
      if (ytcfg) {
        try {
          const o = { config_: JSON.parse(ytcfg[1]) as unknown };
          (globalThis as unknown as Record<string, unknown>).yt = o;
          const w = (globalThis as unknown as Record<string, unknown>).window as
            | Record<string, unknown>
            | undefined;
          if (w) w.yt = o;
        } catch {
          /* sin EVENT_ID: se intenta igual */
        }
      }
      step = "chall";
      const atn = html.match(/window\.ytAtN\(\s*(\{[\s\S]*?\})\s*\)/);
      const bg = (atn ? parseLooseJSON(atn[1])?.R?.bgChallenge : undefined) as
        | BgChallenge
        | undefined;
      const interpUrl = bg?.interpreterUrl?.privateDoNotAccessOrElseTrustedResourceUrlWrappedValue;
      if (!bg?.program || !interpUrl) return fail(`no-chal len${html.length}`);
      step = "interp";
      // 2. Intérprete de Google en el ámbito global.
      const jsRes = await fetch(`https:${interpUrl}`, {
        signal: AbortSignal.timeout(6000),
        cache: "no-store",
      });
      if (!jsRes.ok) return fail(`no-js http${jsRes.status}`);
      step = "eval";
      new Function(await jsRes.text())();
      step = "bg-new";
      // 3. Snapshot BotGuard.
      const bgClient = await BotGuardClient.create({
        program: bg.program,
        globalName: bg.globalName,
        globalObject: globalThis,
      });
      const webPoSignalOutput: WebPoSignalOutput = [];
      step = "bg-snap";
      const snap = await bgClient.snapshot({ webPoSignalOutput });
      step = "gen-it";
      // 4. Integrity token.
      const itRes = await fetch(buildURL("GenerateIT"), {
        method: "POST",
        headers: getHeaders(),
        body: JSON.stringify([REQUEST_KEY, snap]),
        signal: AbortSignal.timeout(10000),
        cache: "no-store",
      });
      if (!itRes.ok) return fail(`gen-it http${itRes.status}`);
      const [integrityToken, ttlSecs] = (await itRes.json()) as [string, number];
      if (!integrityToken) return fail("no-tok");
      step = "minter";
      const m = await Minter.create(
        { integrityToken, estimatedTtlSecs: ttlSecs },
        webPoSignalOutput,
      );
      minter = { m, expiry: Date.now() + (ttlSecs > 0 ? ttlSecs : 3600) * 1000 };
      return m;
    } catch (e) {
      return fail(`${step} ${errShort(e)}`);
    } finally {
      minterInflight = null;
    }
  })();
  return minterInflight;
}

/** Acuña (o reutiliza) un token PO para un binding. Null si no se pudo. */
export async function poToken(binding: string): Promise<string | null> {
  const hit = tokenCache.get(binding);
  if (hit && Date.now() - hit.at < TOKEN_TTL_MS) return hit.token;
  lastErr = "";
  try {
    const m = await buildMinter();
    if (!m) return null;
    const t = await m.mintAsWebsafeString(binding);
    if (!t) return fail("mint empty");
    if (tokenCache.size > 500) tokenCache.clear();
    tokenCache.set(binding, { token: t, at: Date.now() });
    return t;
  } catch (e) {
    return fail(lastErr || `mint ${errShort(e)}`);
  }
}

/** visitorData de sesión (binding GVS). "" si no se pudo. */
export async function poVisitorData(): Promise<string> {
  if (visitorCache.data && Date.now() - visitorCache.at < TOKEN_TTL_MS) return visitorCache.data;
  try {
    const { Innertube } = await import("youtubei.js");
    const tube = await Innertube.create({ retrieve_player: false });
    const vd = (
      tube as unknown as { session?: { context?: { client?: { visitorData?: unknown } } } }
    ).session?.context?.client?.visitorData;
    if (typeof vd === "string" && vd) {
      visitorCache = { at: Date.now(), data: vd };
      return vd;
    }
  } catch {
    /* noop */
  }
  return visitorCache.data;
}
