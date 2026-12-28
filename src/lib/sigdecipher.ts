/**
 * Descrifrador de firmas Innertube (solo servidor, Node).
 * Estrategia por EJECUCIÓN (no por análisis de operaciones): se extraen la
 * función de descrifrado + su objeto auxiliar del player JS de YouTube y se
 * ejecutan con `new Function` en un ámbito aislado. También se repara el
 * parámetro anti-throttling `n` cuando el player lo exige.
 * Cache 24h por URL del player (el JS cambia cada días/semanas).
 */

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const DAY = 24 * 3600_000;

const jsCache = new Map<string, { code: string; at: number }>();
const sigCache = new Map<string, { fn: (s: string) => string; at: number }>();
const nCache = new Map<string, { fn: (n: string) => string; at: number }>();

export function shortErr(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  if (/^player http\d{3}$/.test(m)) return m;
  if (/abort|timeout/i.test(m)) return "timeout";
  return m.slice(0, 24);
}

/** URL absoluta del player JS desde una respuesta Innertube (assets.js). */
export function playerJsUrl(data: unknown): string | null {
  const d = data as { assets?: { js?: string } };
  const js = d?.assets?.js;
  if (typeof js !== "string" || js.length === 0) return null;
  return js.startsWith("http") ? js : `https://www.youtube.com${js}`;
}

/** Balancea llaves desde openIdx (que apunta a `{`); ignora strings. */
function braceSpan(src: string, openIdx: number): [number, number] | null {
  let depth = 0;
  let quote: string | null = null;
  let esc = false;
  const end = Math.min(src.length, openIdx + 30000);
  for (let i = openIdx; i < end; i++) {
    const ch = src[i];
    if (quote) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return [openIdx, i + 1];
    }
  }
  return null;
}

async function playerCode(jsUrl: string): Promise<string> {
  const hit = jsCache.get(jsUrl);
  if (hit && Date.now() - hit.at < DAY) return hit.code;
  const res = await fetch(jsUrl, {
    headers: { "User-Agent": UA },
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) throw new Error(`js http${res.status}`);
  const code = await res.text();
  if (code.length < 1000) throw new Error("js too-short");
  if (jsCache.size > 20) jsCache.clear();
  jsCache.set(jsUrl, { code, at: Date.now() });
  return code;
}

const escName = (n: string) => n.replace(/\$/g, "\\$");

const stsCache = { at: 0, sts: null as string | null, jsUrl: null as string | null };

/** El reproductor de YouTube que leyó playerSts(): para clientes cuya respuesta no lo incluye. */
export function lastPlayerJsUrl(): string | null {
  return stsCache.jsUrl;
}

/** signatureTimestamp del player vigente (24h). Null = pedir sin sts. */
export async function playerSts(): Promise<string | null> {
  if (Date.now() - stsCache.at < DAY) return stsCache.sts;
  try {
    const emb = await (
      await fetch("https://www.youtube.com/embed/dQw4w9WgXcQ", {
        headers: { "User-Agent": UA },
        signal: AbortSignal.timeout(4000),
        cache: "no-store",
      })
    ).text();
    const m =
      emb.match(/"PLAYER_JS_URL"\s*:\s*"([^"]+)"/) ?? emb.match(/(\/s\/player\/[^"'\s]+\/base\.js)/);
    if (m) {
      const raw = m[1].replace(/\\\//g, "/");
      const jsUrl = raw.startsWith("http") ? raw : `https://www.youtube.com${raw}`;
      stsCache.jsUrl = jsUrl;
      const code = await playerCode(jsUrl);
      const st = code.match(/(?:signatureTimestamp|sts)\s*:\s*([0-9]{4,6})/);
      if (st) stsCache.sts = st[1];
    }
  } catch {
    /* sin sts: se pide igual */
  }
  stsCache.at = Date.now();
  return stsCache.sts;
}

/** Extrae y compila la función de descrifrado `s` (prueba de humo incluida). */
function extractSigFn(code: string): (s: string) => string {
  const pats = [
    /([A-Za-z0-9_$]{1,30})\s*=\s*function\(\s*a\s*\)\s*\{\s*a\s*=\s*a\.split\(\s*""\s*\)/,
    /function\s+([A-Za-z0-9_$]{1,30})\(\s*a\s*\)\s*\{\s*a\s*=\s*a\.split\(\s*""\s*\)/,
  ];
  let name = "";
  let matchIdx = -1;
  for (const p of pats) {
    const m = p.exec(code);
    if (m && m.index !== undefined) {
      name = m[1];
      matchIdx = m.index;
      break;
    }
  }
  if (!name || matchIdx < 0) throw new Error("signame not-found");
  const span = braceSpan(code, code.indexOf("{", matchIdx));
  if (!span) throw new Error("sigbody unbalanced");
  let decl = code.slice(matchIdx, span[1]);
  if (!decl.startsWith("function")) decl = `var ${decl}`;
  const helper = /([A-Za-z0-9_$]+)\.[A-Za-z0-9_$]+\s*\(\s*a\s*,/.exec(code.slice(span[0], span[1]));
  if (!helper) throw new Error("helper not-found");
  const om = new RegExp(`(?:var |let |const )?${escName(helper[1])}\\s*=\\s*\\{`).exec(code);
  if (!om || om.index === undefined) throw new Error("helper decl");
  const ospan = braceSpan(code, code.indexOf("{", om.index));
  if (!ospan) throw new Error("helper unbalanced");
  const factory = new Function(`${code.slice(om.index, ospan[1])};${decl};return ${name};`);
  const fn = factory() as (s: string) => string;
  const probe = fn("abcdefghijklmnopqrstuvwxyz0123456789");
  if (typeof probe !== "string" || probe.length === 0) throw new Error("sigexec empty");
  return fn;
}

/** Extrae y compila la función del parámetro `n` (anti-throttling). */
function extractNFn(code: string): (n: string) => string {
  const pats = [
    /\.get\("n"\)\)&&\([A-Za-z0-9$]+\)\.set\("n",([A-Za-z0-9$]+)\)/,
    /&&\([A-Za-z0-9$]+\)\.set\("n",([A-Za-z0-9$]+)\)/,
  ];
  let name = "";
  for (const p of pats) {
    const m = p.exec(code);
    if (m) {
      name = m[1];
      break;
    }
  }
  if (!name) throw new Error("nfunc not-found");
  const dm =
    new RegExp(`${escName(name)}\\s*=\\s*function\\s*\\(`).exec(code) ??
    new RegExp(`function\\s+${escName(name)}\\s*\\(`).exec(code);
  if (!dm || dm.index === undefined) throw new Error("nfunc decl");
  const span = braceSpan(code, code.indexOf("{", dm.index));
  if (!span) throw new Error("nfunc unbalanced");
  let decl = code.slice(dm.index, span[1]);
  if (!decl.startsWith("function")) decl = `var ${decl}`;
  const fn = new Function(`${decl};return ${name};`)() as (n: string) => string;
  const probe = fn("test-n-param");
  if (typeof probe !== "string" || probe.length === 0) throw new Error("nexec empty");
  return fn;
}

async function sigFn(jsUrl: string): Promise<(s: string) => string> {
  const hit = sigCache.get(jsUrl);
  if (hit && Date.now() - hit.at < DAY) return hit.fn;
  const fn = extractSigFn(await playerCode(jsUrl));
  if (sigCache.size > 20) sigCache.clear();
  sigCache.set(jsUrl, { fn, at: Date.now() });
  return fn;
}

async function nFn(jsUrl: string): Promise<(n: string) => string> {
  const hit = nCache.get(jsUrl);
  if (hit && Date.now() - hit.at < DAY) return hit.fn;
  const fn = extractNFn(await playerCode(jsUrl));
  if (nCache.size > 20) nCache.clear();
  nCache.set(jsUrl, { fn, at: Date.now() });
  return fn;
}

/**
 * Convierte un signatureCipher (`s=..&sp=..&url=..`) en URL final: descrifra
 * `s`, la pone en `sp` y repara `n` (best-effort). Lanza si no puede.
 */
export async function decipherCipher(jsUrl: string, signatureCipher: string): Promise<string> {
  const q = new URLSearchParams(signatureCipher);
  const s = q.get("s");
  const sp = q.get("sp") || "signature";
  const base = q.get("url");
  if (!s || !base) throw new Error("cipher fields");
  const clear = await (await sigFn(jsUrl))(s);
  if (typeof clear !== "string" || clear.length === 0) throw new Error("sigexec empty");
  const url = new URL(base);
  url.searchParams.set(sp, clear);
  const n = url.searchParams.get("n");
  if (n) {
    try {
      url.searchParams.set("n", await (await nFn(jsUrl))(n));
    } catch {
      /* sin n-fix: la verificación decide */
    }
  }
  return url.toString();
}

/** El último byte si el enlace declara su tamaño (`clen`); si no, el primero. */
function lastByteRange(url: string): string {
  const size = Number(new URL(url).searchParams.get("clen"));
  return Number.isSafeInteger(size) && size > 1 ? `bytes=${size - 1}-${size - 1}` : "bytes=0-0";
}

/**
 * GET de 1 byte: solo 200/206 cuenta como reproducible. Lanza si no. Se pide el último porque
 * YouTube entrega a veces enlaces que abren el principio y responden 403 en el resto.
 */
export async function verifyAudioUrl(url: string): Promise<void> {
  const res = await fetch(url, {
    method: "GET",
    headers: { "User-Agent": UA, Range: lastByteRange(url) },
    signal: AbortSignal.timeout(3500),
    redirect: "follow",
  });
  if (res.status !== 200 && res.status !== 206) throw new Error(`verify${res.status}`);
  try {
    await res.arrayBuffer();
  } catch {
    /* cuerpo drenado o abortado: el status ya decidió */
  }
}
