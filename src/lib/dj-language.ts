"use client";

import { useSyncExternalStore } from "react";

const STORAGE_KEY = "onda.dj_language_v1";
const MAX_ENTRIES = 300;
const DECAY_MS = 45 * 24 * 60 * 60 * 1000; // 45 días

/**
 * Aprendizaje de lenguaje del DJ: captura las expresiones, modismos y
 * regionalismos que usa cada usuario y los convierte en sinónimos activos
 * para que DJ Livi entienda cada vez mejor su forma particular de hablar.
 */
export interface LearnedTerm {
  /** Expresión que el usuario usó literalmente (ej: "ponte", "échale", "ponte los beatles") */
  phrase: string;
  /** Intención detectada (ej: "play", "replace", "append", "chill", "energía") */
  intent: string;
  /** Veces que el usuario la usó */
  count: number;
  /** Última vez */
  lastUsed: number;
  /** Contexto adicional (género/mood asociado si lo hay) */
  context?: string;
}

interface LanguageStore {
  terms: Record<string, LearnedTerm>;
  /** Alias personalizados que el usuario enseñó: "ponte los beatles" -> "the beatles" */
  aliases: Record<string, string>;
}

let store: LanguageStore = { terms: {}, aliases: {} };
let hydrated = false;
let version = 0;
const listeners = new Set<() => void>();

function normKey(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function emit() {
  version++;
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

function hydrate() {
  if (hydrated || typeof window === "undefined") return;
  hydrated = true;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Partial<LanguageStore>;
    store = {
      terms: parsed.terms ?? {},
      aliases: parsed.aliases ?? {},
    };
  } catch {
    /* ignore */
  }
}

function persist() {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    /* ignore */
  }
}

/**
 * Determina la intención de una expresión corta basándose en su similitud con
 * palabras clave ya conocidas. Sirve para que el DJ entienda expresiones nuevas
 * que aún no están en el diccionario base.
 */
function inferIntent(phrase: string): string | null {
  const t = normKey(phrase);

  if (/^(pon|ponme|dame|echa|echale|toca|suena|reproduce|play|escucha|para|meter|mete|inserta|programa|coloca|programame|prende|play)/.test(t)) return "play";
  if (/^(cambia|cambialo|cambiale|ahora|ya no|mejor|en cambio|reemplaza|switch|otra cosa|otro|otra|saca|quita|ya no quiero|no quiero)/.test(t)) return "replace";
  if (/^(agrega|agregale|sume|sumale|anade|anadele|incluye|tambien|junta|junto|mezcla|mezclale|combina|metele|ademas de)/.test(t)) return "append";
  if (/^(solo|solamente|puro|puros|nada mas|exclusivamente|solo de|solamente de)/.test(t)) return "strict";
  if (/(pausa|pausala|sigue|siguiente|anterior|volumen|subele|bajale|aleatorio|shuffle|repite|bucle|desde el principio|otra vez|autoplay|reproduce|continua)/.test(t)) return "control";
  if (/(dale like|ponle like|me gusta esta|guardala|guarda esta|corazon a esta)/.test(t)) return "like";
  if (/(que suena|que esta sonando|que es esto|como se llama|quien canta|que sigue|que viene|proxima cancion)/.test(t)) return "info";
  if (/(guarda esta sesion|hazme una playlist|crea una playlist|haz una playlist|guardame esto|convierte esto en playlist)/.test(t)) return "save";
  if (/(mi top|mis mas escuchadas|lo que mas escucho|como siempre|lo de siempre|mis preferidas)/.test(t)) return "top";
  if (/(mis me gusta|mis likes|mis guardadas|mis favoritas|que me gustan|mi biblioteca|tengo guardado)/.test(t)) return "liked";
  if (/(lo mas nuevo|lo nuevo|nueva musica|estrenos?|novedades|ultimo disco|ultimo album|nuevo disco|nuevo single|que ha sacado)/.test(t)) return "new_releases";
  if (/(lo mejor de|exitos de|las mas sonadas|las mas pegadas|las mas famosas|greatest hits|lo mas pegado de)/.test(t)) return "artist_top";
  if (/(parecid|similares|mas como esta|como esta|radio de esta|algo parecido|del mismo estilo|mas asi)/.test(t)) return "similar";
  if (/(descubreme|quiero descubrir|algo nuevo|que no haya escuchado|que no conozca|artistas nuevos|recomiendame|sorprendeme.*diferente)/.test(t)) return "discover";
  if (/(exitos del momento|exitos actuales|lo mas sonado|esta pegando|lo mas pegado|top global|charts|hits del momento|viral|tendencia|lo mas escuchado|top 40|top 50|top 100|tiktok)/.test(t)) return "charts";
  if (/(setentas|ochentas|noventas|dosmiles|de los 70|de los 80|de los 90|de los 2000|de 199|de 200|de 201|viejitas|oldies|de antano)/.test(t)) return "decade";
  if (/(para esta tarde|para esta noche|para esta manana|para entrenar|para correr|para trabajar|para estudiar|para dormir|para manejar|para cocinar|para limpiar|para la fiesta|para el fin de semana)/.test(t)) return "context";
  if (/(en ingles|en espanol|en portugues|en frances|en italiano)/.test(t)) return "language";
  if (/(quien es|hablame de|cuentame de|info de|informacion de|bio de)/.test(t)) return "artist_info";
  if (/(a la cola|en la cola|despues|a continuacion|que siga|para despues|encola)/.test(t)) return "queue_add";
  if (/(ayuda|que puedes hacer|que sabes hacer|comandos|que te puedo pedir)/.test(t)) return "help";
  if (/(triste|trist|pena|melancol|deprimid|llorar|lagrima|bajon|morir|dolor|trsite|penita|mal|fatal|horrible|miserable|feo)/.test(t)) return "sad";
  if (/(lluvia|lluvioso|rain|nublado|gris|llover|lloviendo|gotas|lluvia)/.test(t)) return "rainy";
  if (/(feliz|alegre|contento|animado|happy|positivo|buen rollo|genial|feliz)/.test(t)) return "happy";
  if (/(energia|energia|hype|gym|entrenar|correr|cardio|motivacion|fuerte|intenso|brutal|pesado|duro|salvaje|perreo)/.test(t)) return "energy";
  if (/(chill|relax|calma|tranquilo|suave|flojito|despacio|buenas vibras|zen|paz|suavecito|lento)/.test(t)) return "sunset";
  if (/(noche|nocturno|manejar|carretera|viaje|madrugada|insomnio|trasnochar)/.test(t)) return "night";
  if (/(desamor|cortavenas|corazon roto|ruptura|olvidar|extra|morir de amor|pena de amor|ex)/.test(t)) return "heartbreak";
  if (/(amor|romantic|enamorado|cita|novia|novio|te amo|carino|querer|amor)/.test(t)) return "romantic";
  if (/(nostalgia|recuerdos|viejo|clasico|retro|ochentas|noventas|antes|infancia|cuando era)/.test(t)) return "nostalgia";
  if (/(rabia|enojo|furia|coraje|molesto|agresivo|furia|descargar)/.test(t)) return "angry";
  if (/(fiesta|bailar|baile|perreo|club|antro|joda|rumba|parranda|pachanga)/.test(t)) return "party";
  if (/(estudiar|programar|trabajar|concentrar|foco|leer|lofi|lo-fi|productivo)/.test(t)) return "focus";
  if (/(rock|metal|punk|distorsion|guitarr)/.test(t)) return "rock";
  if (/(reggaeton|regueton|perreo|dembow|trap latino)/.test(t)) return "reggaeton";
  if (/(pop|comercial|radio|top 40|hit)/.test(t)) return "pop";
  if (/(jazz|blues|sax|saxofon|piano bar)/.test(t)) return "jazz";
  if (/(electronica|edm|house|techno|rave|dj set)/.test(t)) return "electronica";
  if (/(salsa|cumbia|bachata|vallenato|tropical|caribe)/.test(t)) return "tropical";
  if (/(corridos|banda|norte|regional|mariachi|ranchera)/.test(t)) return "regional";
  if (/(hip hop|rap|trap|freestyle|beat)/.test(t)) return "hip-hop";
  if (/(klassica|clasica|orchestral|opera|sinfonica|piano|violin|cello)/.test(t)) return "clasica";
  if (/(indie|alternativo|underground|lo-fi|bedroom pop)/.test(t)) return "indie";
  if (/(kpop|k-pop|korea|kpop)/.test(t)) return "k-pop";
  if (/(20|30|50|100|una|dos|tres|cinco|diez|veinte|media|pocas|muchas|bastantes|todas|todos|una pura|un par|un chorro|un chingo|un buen|varios|varias|todo el catalogue)/.test(t)) return "quantity";
  if (/(sorprendeme|sorprende|elige tu|tu decides|dale tu|random|cualquier cosa|lo que sea|cualquier cosa)/.test(t)) return "greeting";
  if (/(hola|buenas|hey|que tal|que onda|saludos|que hay|buenos dias|buenas tardes|buenas noches)/.test(t)) return "greeting";

  return null;
}

/** Detecta y extrae una cantidad expresada en letras o números. */
function extractQtyWords(phrase: string): number | null {
  const t = normKey(phrase);
  const m = t.match(/(\d{1,4})\s*(canciones|temas|pistas|rolas|canción|canciones|tracks|de|del|de la)/);
  if (m) return parseInt(m[1], 10);

  const words: Record<string, number> = {
    una: 1, "un": 1, "una pura": 1, "una sola": 1,
    dos: 2, "un par": 2, "un par de": 2,
    tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10,
    once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16,
    diecisiete: 17, dieciocho: 18, diecinueve: 19, veinte: 20, treinta: 30,
    cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90,
    cien: 100, ciento: 100, "cien canciones": 100, docena: 12, doscientos: 200, doscientas: 200,
    "un chorro": 100, "un chingo": 100, "un buen": 100, "un monton": 100,
  };
  for (const [k, v] of Object.entries(words)) {
    if (t.includes(k)) return v;
  }
  if (/(muchas|muchisimas|bastantes|todas|todos|varias|varios|demasiadas|un monton)/.test(t)) return 60;
  if (/(pocas|poquitas|unas cuantas|algunas)/.test(t)) return 8;
  if (/(media|medio)/.test(t)) return 50;
  if (/(un chorro|un chingo|un buen|un monton|un buen monton|todo el catalogue|varias horas|toda la tarde|toda la noche)/.test(t)) return 100;
  return null;
}

/**
 * Registra una expresión que el usuario usó, junto con la intención que el
 * parser le asignó. Sirve para reconocer su vocabulario personal la próxima vez.
 */
export function recordUserExpression(
  rawPhrase: string,
  intent: string,
  context?: string,
) {
  hydrate();
  const phrase = rawPhrase.trim();
  if (phrase.length < 3 || phrase.length > 60) return;

  const key = normKey(phrase);
  if (!key || key.length < 3) return;

  const existing = store.terms[key];
  if (existing) {
    existing.count++;
    existing.lastUsed = Date.now();
    if (context) existing.context = context;
  } else {
    store.terms[key] = {
      phrase,
      intent,
      count: 1,
      lastUsed: Date.now(),
      context,
    };
    if (Object.keys(store.terms).length > MAX_ENTRIES) {
      // Conservar las más usadas
      const sorted = Object.values(store.terms).sort((a, b) => b.count - a.count);
      const keep = new Set(sorted.slice(0, MAX_ENTRIES).map((t) => normKey(t.phrase)));
      for (const k of Object.keys(store.terms)) {
        if (!keep.has(k)) delete store.terms[k];
      }
    }
  }

  persist();
  emit();
}

/**
 * Registra un alias personalizado: el usuario asocia una expresión a un
 * artista o género concreto (ej: "ponte los morat" -> "morat").
 */
export function recordUserAlias(phrase: string, target: string) {
  hydrate();
  const key = normKey(phrase);
  const val = target.trim();
  if (!key || key.length < 2 || val.length < 2) return;

  store.aliases[key] = val;
  persist();
  emit();
}

/**
 * Busca el vocabulario aprendido que aplica a un texto.
 * Devuelve una lista de intenciones conocidas para el usuario.
 */
export function matchLearnedLanguage(text: string): {
  intent: string;
  context?: string;
  matchedPhrase: string;
  count: number;
}[] {
  hydrate();
  const t = normKey(text);
  const results: { intent: string; context?: string; matchedPhrase: string; count: number }[] = [];

  // 1) Coincidencia exacta
  const exact = store.terms[t];
  if (exact && Date.now() - exact.lastUsed < DECAY_MS) {
    results.push({
      intent: exact.intent,
      context: exact.context,
      matchedPhrase: exact.phrase,
      count: exact.count,
    });
  }

  // 2) Coincidencia parcial (frases aprendidas que aparecen en el texto)
  for (const [k, v] of Object.entries(store.terms)) {
    if (k === t) continue;
    if (Date.now() - v.lastUsed > DECAY_MS) continue;
    if (k.length >= 4 && (t.includes(k) || k.includes(t))) {
      results.push({ intent: v.intent, context: v.context, matchedPhrase: v.phrase, count: v.count });
    }
  }

  return results.slice(0, 5);
}

/** Devuelve los alias personales aplicables a un texto. */
export function matchUserAliases(text: string): { matched: string; target: string }[] {
  hydrate();
  const t = normKey(text);
  const out: { matched: string; target: string }[] = [];
  for (const [k, v] of Object.entries(store.aliases)) {
    if (k.length >= 3 && (t.includes(k) || k.includes(t)) && out.length < 5) {
      out.push({ matched: k, target: v });
    }
  }
  return out;
}

/** Verifica si una expresión nueva puede ser inferida por similitud. */
export function inferIntentFromText(text: string): string | null {
  return inferIntent(text);
}

/** Estima la cantidad pedida a partir del lenguaje natural. */
export function inferQuantity(text: string): number | null {
  return extractQtyWords(text);
}

/** Devuelve un resumen del vocabulario aprendido. */
export function getLearnedVocabulary(): { terms: LearnedTerm[]; aliases: Record<string, string> } {
  hydrate();
  const terms = Object.values(store.terms).sort((a, b) => b.count - a.count);
  return { terms: terms.slice(0, 50), aliases: store.aliases };
}

/** Hook para suscribirse a cambios en el vocabulario. */
export function useLearnedLanguage() {
  hydrate();
  useSyncExternalStore(subscribe, () => version, () => 0);
  return getLearnedVocabulary();
}
