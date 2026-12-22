/**
 * NLU (Natural Language Understanding) de DJ Livi en español.
 * Interpreta peticiones en lenguaje natural para armar sesiones musicales:
 * artistas específicos (uno o varios), combinaciones de artistas,
 * sentimientos/ambientes, géneros musicales, fusiones, expresiones de reemplazo
 * («ahora de X», «cámbialo a Y») y CANTIDADES («dame 100 canciones de rock»).
 */

export type DjIntent =
  | { kind: "song"; songQuery: string; songArtist?: string; operators: DjOperators; quantity: number }
  | { kind: "artist"; artists: string[]; operators: DjOperators; quantity: number }
  | { kind: "artist_all"; artist: string }
  | { kind: "artists_mix"; artists: string[]; operators: DjOperators; quantity: number }
  | { kind: "mood"; mood: MoodKey; operators: DjOperators; quantity: number }
  | { kind: "moods_mix"; moods: MoodKey[]; operators: DjOperators; quantity: number }
  | { kind: "genre"; genres: string[]; operators: DjOperators; quantity: number; lang?: LanguageKey }
  | {
      kind: "hybrid";
      artists: string[];
      moods: MoodKey[];
      genres: string[];
      operators: DjOperators;
      quantity: number;
    }
  | { kind: "top"; scope: "tracks" | "artists"; quantity: number }
  | { kind: "liked"; quantity: number }
  | { kind: "context"; context: ContextKey; quantity: number }
  | { kind: "new_releases"; artists: string[]; quantity: number }
  | { kind: "artist_top"; artists: string[]; quantity: number }
  | { kind: "similar"; songQuery: string | null; quantity: number }
  | { kind: "discover"; quantity: number }
  | { kind: "decade"; decades: DecadeKey[]; quantity: number }
  | { kind: "charts"; quantity: number }
  | { kind: "language"; lang: LanguageKey; quantity: number }
  | { kind: "artist_info"; artists: string[] }
  | { kind: "queue_add"; songQuery: string; quantity: number }
  | { kind: "control"; action: ControlAction; value?: number }
  | { kind: "like_current" }
  | { kind: "info"; about: "current" | "queue" }
  | { kind: "help" }
  | {
      kind: "hours";
      hours: number;
      artists: string[];
      moods: MoodKey[];
      genres: string[];
      /** Momentos/actividades («para dormir», «para entrenar») dentro de la sesión larga. */
      contexts: ContextKey[];
      /** Petición sin la duración («música de los 90»), para búsquedas temáticas. */
      subject: string;
      /** El usuario pidió una lista/playlist: se guarda en ONDA, no solo suena. */
      playlist: boolean;
      operators: DjOperators;
      quantity: number;
    }
  | { kind: "playlist_save"; name: string | null }
  | {
      kind: "playlist_create";
      source: "top_tracks" | "dj_request";
      prompt?: string;
      name: string | null;
      quantity: number;
      refreshDays: number | null;
    }
  | { kind: "playlist_schedule"; intervalDays: number; playlistName: string | null }
  | { kind: "greeting"; quantity: number }
  /** «quita las canciones de X», «no me pongas a X», «sin reggaetón»: se resuelve en el teléfono. */
  | { kind: "exclude"; artists: string[]; genres: string[] }
  /** «algo más movido», «otra más tranquila»: ajusta la sesión que suena (o un ánimo si no hay). */
  | { kind: "refine"; refinement: "calmer" | "upbeat" | "older" | "recent" | "new" }
  /** «lo que escuché ayer»: canciones de tu historial, en el teléfono. */
  | { kind: "history"; range: "today" | "yesterday" | "week" | "recent" }
  /** «música de la película Encanto», «soundtrack de Interstellar». */
  | { kind: "soundtrack"; title: string; quantity: number }
  | { kind: "unknown"; operators: DjOperators; quantity: number };

export interface DjOperators {
  /** El usuario pidió reemplazar la sesión actual (ej: "ahora de rihanna") */
  replace: boolean;
  /** El usuario pidió agregar a la sesión actual (ej: "agrégale bad bunny") */
  append: boolean;
  /** El usuario pidió que sea estrictamente de ese/ese artista(s), sin mezclar otros */
  strictOnly: boolean;
  /** El usuario pidió recomendaciones/descubrimientos (ej: "recomiéndame rock") */
  discover: boolean;
}

/** Cantidad pedida en la cola (10..200; 24 por defecto). */
export const DEFAULT_QUANTITY = 24;
export const MIN_QUANTITY = 10;
export const MAX_QUANTITY = 200;

/* ---------------- Sesiones por DURACIÓN («pon 30 horas de feid») ---------- */

/** Duración mínima y máxima aceptada en una petición por horas. */
export const MIN_HOURS = 0.25; // 15 minutos
export const MAX_HOURS = 168; // una semana entera

/** Duración media asumida por canción cuando la pista no trae duración real. */
export const DEFAULT_TRACK_MS = 240_000; // 4:00

/** Canciones aproximadas para cubrir `hours` horas (media de 4 minutos por pista). */
export function estimateTracksForHours(hours: number, avgTrackMs = DEFAULT_TRACK_MS): number {
  if (!Number.isFinite(hours) || hours <= 0) return 0;
  return Math.max(1, Math.ceil((hours * 3_600_000) / Math.max(60_000, avgTrackMs)));
}

/** Structured route modes bypass free-text parsing for the sound-route cards. */
export function resolveDjSongRouteIntent(mode: unknown): DjIntent | null {
  if (mode === "unexpected") return { kind: "discover", quantity: DEFAULT_QUANTITY };
  if (mode === "influence") return { kind: "similar", songQuery: null, quantity: DEFAULT_QUANTITY };
  return null;
}

export type MoodKey =
  | "sad"
  | "rainy"
  | "heartbreak"
  | "night"
  | "energy"
  | "focus"
  | "party"
  | "sunset"
  | "happy"
  | "romantic"
  | "nostalgia"
  | "angry";

/** Momentos del día y actividades («para esta tarde», «para entrenar»…). */
export type ContextKey =
  | "morning"
  | "afternoon"
  | "evening"
  | "dawn"
  | "workout"
  | "study"
  | "work"
  | "sleep"
  | "drive"
  | "cook"
  | "clean"
  | "weekend"
  | "kids"
  | "meditate";

/** Décadas musicales («de los 90», «ochentas»…). */
export type DecadeKey = "70s" | "80s" | "90s" | "2000s" | "2010s" | "2020s";

/** Idiomas («música en inglés»…). */
export type LanguageKey = "en" | "es" | "pt" | "fr" | "it";

/** Acciones de reproducción que el cliente ejecuta al instante (sin servidor). */
export type ControlAction =
  | "pause"
  | "resume"
  | "next"
  | "previous"
  | "volume_up"
  | "volume_down"
  | "volume_set"
  | "restart"
  | "repeat"
  | "shuffle_off"
  | "shuffle_on"
  | "shuffle_smart"
  | "shuffle_thematic"
  | "shuffle_fullrandom"
  | "autoplay_on"
  | "autoplay_off";

export interface MoodDefinition {
  key: MoodKey;
  label: string;
  emoji: string;
  patterns: RegExp;
  queries: string[];
  description: string;
}

/** Sentimientos / ambientes que DJ Livi entiende. */
export const MOODS: MoodDefinition[] = [
  {
    key: "sad",
    label: "Día triste",
    emoji: "🌧️",
    patterns: /\b(triste|tristeza|trist[eé]|melanc[oó]lic[oa]s?|deprimid[oa]s?|depresi[oó]n|desanimad[oa]s?|llorar|l[aá]grimas|baj[oó]n|pena)\b/i,
    queries: ["sad songs melancholic piano", "canciones tristes balada", "melancholic indie slow", "sad acoustic ballad"],
    description: "baladas sinceras y melodías que acompañan la tristeza",
  },
  {
    key: "rainy",
    label: "Día lluvioso",
    emoji: "☔",
    patterns: /\b(lluvi[ao]|lluvioso|rain|rainy|nublado|tormenta|gris|gotas|llovizna)\b/i,
    queries: ["rainy day acoustic chill", "songs for rainy day", "soft indie rain", "piano rain calm"],
    description: "guitarras acústicas y calidez para ver llover",
  },
  {
    key: "heartbreak",
    label: "Desamor / Cortavenas",
    emoji: "💔",
    patterns: /\b(desamor|cortavenas|coraz[oó]n roto|ruptura|extra[nñ]o|extra[nñ]ar|dolor de amor|olvidarla|olvidarlo|mi ex|el ex|la ex|termin[oó])(?![a-záéíóúñü0-9_])/i,
    queries: ["heartbreak songs ballad", "canciones de desamor", "sad breakup songs", "baladas cortavenas"],
    description: "letras intensas para procesar un desamor",
  },
  {
    key: "night",
    label: "Noche / Manejo nocturno",
    emoji: "🚗",
    patterns: /\b(noche|nocturn|manejar|manejando|carretera|viaje en la noche|midnight|night drive|synthwave|ne[oó]n|madrugada)\b/i,
    queries: ["night drive synthwave", "late night electronic", "midnight r&b", "nocturnal indie"],
    description: "sintetizadores y pulso nocturno de carretera",
  },
  {
    key: "energy",
    label: "Energía / Hype",
    emoji: "⚡",
    patterns: /\b(energ[ií]a|hype|gym|gimnasio|entrenar|correr|cardio|motivaci[oó]n|power|workout|fuerte|intenso|adrenalina|bombardeo)\b/i,
    queries: ["hype workout energy", "high energy electro", "pump up rock", "gym trap bangers"],
    description: "ritmos explosivos para subir las pulsaciones",
  },
  {
    key: "focus",
    label: "Concentración / Lo-Fi",
    emoji: "☕",
    patterns: /\b(estudiar|estudio|programar|trabajar|foco|concentraci[oó]n|lofi|lo-fi|leer|lectura|café|relax mental|productiv)\b/i,
    queries: ["lofi study beats", "chillhop instrumental focus", "ambient piano study", "deep focus jazzhop"],
    description: "beats limpios para concentrarse sin distracciones",
  },
  {
    key: "party",
    label: "Fiesta / Baile",
    emoji: "🎉",
    patterns: /\b(fiesta|bailar|baile|perreo|reggaet[oó]n|antro|club|cumbia|parranda|joda|rumba|prenda)\b/i,
    queries: ["fiesta latina hits", "party dance anthems", "reggaeton perreo", "cumbia bailable"],
    description: "himnos para bailar toda la noche",
  },
  {
    key: "sunset",
    label: "Atardecer Chill",
    emoji: "🌅",
    patterns: /\b(atardecer|sunset|playa|verano|brisa|domingo|tarde tranquila|golden hour)\b/i,
    queries: ["sunset chill acoustic", "golden hour indie", "bossa sunset", "warm afternoon grooves"],
    description: "grooves cálidos y melodías luminosas",
  },
  {
    key: "happy",
    label: "Alegría / Feel Good",
    emoji: "😊",
    patterns: /\b(feliz|alegr|content|happy|sonrisa|optimista|feel good|buen humor|animarme|alegrar)\b/i,
    queries: ["feel good happy songs", "uplifting pop hits", "canciones alegres", "sunshine indie pop"],
    description: "canciones que suben el ánimo al instante",
  },
  {
    key: "romantic",
    label: "Romántico",
    emoji: "💜",
    patterns: /\b(rom[aá]ntic[oa]s?|romance|amor|enamorado|pareja|cita|san valent[ií]n|dedicar)\b/i,
    queries: ["romantic love songs", "baladas romanticas", "r&b romantic slow", "love indie acoustic"],
    description: "canciones dedicadas al amor",
  },
  {
    key: "nostalgia",
    label: "Nostalgia / Recuerdos",
    emoji: "📻",
    patterns: /\b(nostalgia|nost[aá]lgic|recuerdos|viejo|cl[aá]sico|retro|90s|80s|70s|infancia|aquellos)\b/i,
    queries: ["nostalgic classic hits", "80s retro classics", "90s throwback", "oldies but goodies"],
    description: "joyas del pasado que traen recuerdos",
  },
  {
    key: "angry",
    label: "Rabia / Descarga",
    emoji: "🔥",
    patterns: /\b(rabia|enojo|enfadado|molesto|furia|descargar|coraje|agresiv[oa]s?|heavy)\b/i,
    queries: ["angry heavy rock", "hard rap aggressive", "metal rage", "hardcore distortion"],
    description: "guitarras distorsionadas y baterías para descargar la rabia",
  },
];

export interface ContextDefinition {
  key: ContextKey;
  label: string;
  emoji: string;
  patterns: RegExp;
  queries: string[];
  description: string;
}

/** Momentos del día y actividades que DJ Livi entiende («para esta tarde»…). */
export const CONTEXTS: ContextDefinition[] = [
  {
    key: "morning",
    label: "Mañana",
    emoji: "🌤️",
    patterns: /\b(esta\s+mañana|para\s+la\s+mañana|por\s+la\s+mañana|de\s+mañana|al\s+despertar|para\s+despertar|despertando|morning\s+vibes)\b/i,
    queries: ["morning acoustic coffee", "wake up chill songs", "morning jazz bossa", "buenos dias musica alegre"],
    description: "acústicos luminosos y café para empezar el día",
  },
  {
    key: "afternoon",
    label: "Tarde",
    emoji: "🌇",
    patterns: /\b(esta\s+tarde|para\s+la\s+tarde|por\s+la\s+tarde|de\s+tarde|toda\s+la\s+tarde|afternoon\s+chill)\b/i,
    queries: ["afternoon chill grooves", "laid back afternoon indie", "tardes de verano musica", "soft afternoon pop"],
    description: "grooves relajados para dejar pasar la tarde",
  },
  {
    key: "evening",
    label: "Noche",
    emoji: "🌙",
    patterns: /\b(esta\s+noche|para\s+la\s+noche|por\s+la\s+noche|de\s+noche|para\s+la\s+cena|a\s+la\s+hora\s+de\s+la\s+cena|evening\s+chill)\b/i,
    queries: ["evening acoustic dinner", "chill night r&b", "musica para la noche tranquila", "dinner jazz soul"],
    description: "calidez nocturna para cenar o cerrar el día",
  },
  {
    key: "dawn",
    label: "Madrugada",
    emoji: "🌌",
    patterns: /\b(de\s+madrugada|en\s+la\s+madrugada|trasnochando|para\s+trasnochar|insomnio|sin\s+sueño|late\s+night\s+chill)\b/i,
    queries: ["late night lofi calm", "3am sad chill", "madrugada tranquila piano", "insomnia soft indie"],
    description: "sonidos íntimos para las horas sin sueño",
  },
  {
    key: "workout",
    label: "Entrenamiento",
    emoji: "🏋️",
    patterns: /\b(para\s+entrenar|para\s+hacer\s+ejercicio|para\s+el\s+gym|para\s+el\s+gimnasio|para\s+correr|para\s+hacer\s+deporte|mientras\s+entreno|workout\s+music)\b/i,
    queries: ["workout reggaeton hits", "gym motivation 2026", "running upbeat mix", "entrenar perreo intenso"],
    description: "golpe y BPM alto para no parar",
  },
  {
    key: "study",
    label: "Estudio",
    emoji: "📚",
    patterns: /\b(para\s+estudiar|para\s+concentrarme|para\s+el\s+estudio|para\s+leer|mientras\s+estudio|para\s+hacer\s+tareas?)\b/i,
    queries: ["study lofi beats", "instrumental focus piano", "musica para estudiar concentracion", "chillhop reading"],
    description: "fondo limpio que no roba atención",
  },
  {
    key: "work",
    label: "Trabajo",
    emoji: "💼",
    patterns: /\b(para\s+trabajar|para\s+el\s+trabajo|para\s+la\s+oficina|mientras\s+trabajo|mientras\s+programo|para\s+programar|oficina\s+chill)\b/i,
    queries: ["office chill background", "work jazz focus", "musica para trabajar concentrado", "deep work instrumental"],
    description: "ritmo parejo para rendir sin distraerse",
  },
  {
    key: "sleep",
    label: "Dormir",
    emoji: "😴",
    patterns: /\b(para\s+dormir|antes\s+de\s+dormir|para\s+conciliar\s+el\s+sueño|para\s+descansar|para\s+relajarme|hora\s+de\s+dormir|sleep\s+music)\b/i,
    queries: ["sleep piano calm", "musica para dormir profunda", "ambient sleep sounds", "soft night acoustic"],
    description: "tempo lento para bajar revoluciones",
  },
  {
    key: "drive",
    label: "Manejo / Viaje",
    emoji: "🛣️",
    patterns: /\b(para\s+manejar|para\s+el\s+carro|para\s+el\s+auto|para\s+el\s+viaje|para\s+la\s+carretera|viaje\s+en\s+carro|road\s+trip|mientras\s+manejo)\b/i,
    queries: ["road trip hits", "driving sing along", "musica para manejar alegre", "viaje carretera rock pop"],
    description: "himnos cantables para el camino",
  },
  {
    key: "cook",
    label: "Cocina",
    emoji: "🍳",
    patterns: /\b(para\s+cocinar|mientras\s+cocino|a\s+la\s+hora\s+de\s+cocinar|cooking\s+music)\b/i,
    queries: ["cooking jazz bossa", "cocinar musica alegre", "kitchen soul funk", "tarde de cocina latina"],
    description: "sabor y ritmo para la cocina",
  },
  {
    key: "clean",
    label: "Aseo",
    emoji: "🧹",
    patterns: /\b(para\s+limpiar|para\s+hacer\s+el\s+aseo|para\s+el\s+aseo|mientras\s+limpio|para\s+ordenar\s+la\s+casa|cleaning\s+music)\b/i,
    queries: ["cleaning upbeat hits", "aseo musica movida", "limpiar casa reggaeton pop", "feel good cleaning"],
    description: "energía movida para terminar rápido",
  },
  {
    key: "weekend",
    label: "Fin de semana",
    emoji: "🎈",
    patterns: /\b(para\s+el\s+fin\s+de\s+semana|para\s+el\s+finde|fin\s+de\s+semana|de\s+domingo|los\s+domingos|domingo\s+en\s+casa|para\s+el\s+s[aá]bado|weekend\s+vibes)\b/i,
    queries: ["weekend vibes chill", "domingo relajado musica", "fin de semana latino", "sunday morning acoustic"],
    description: "buen ánimo sin prisa",
  },
  {
    key: "kids",
    label: "Niños",
    emoji: "🧒",
    patterns: /\b(para\s+niños|para\s+los\s+niños|para\s+ni[nñ]os|m[uú]sica\s+infantil|para\s+beb[eé]s|para\s+mis\s+hijos|kids\s+songs)\b/i,
    queries: ["musica infantil alegre", "kids party songs", "canciones para niños", "baby shark style kids"],
    description: "alegría sana para los peques",
  },
  {
    key: "meditate",
    label: "Meditación",
    emoji: "🧘",
    patterns: /\b(para\s+meditar|para\s+(hacer\s+)?yoga|para\s+respirar|mindfulness|para\s+calmar\s+la\s+mente)\b/i,
    queries: ["meditation ambient calm", "yoga flow music", "musica para meditar", "zen bowls relax"],
    description: "atmósferas quietas para respirar",
  },
];

/** Décadas musicales con búsquedas efectivas en Spotify. */
export const DECADES: Record<DecadeKey, { label: string; emoji: string; queries: string[] }> = {
  "70s": { label: "70s", emoji: "🕺", queries: ["70s hits", "70s rock classics", "disco 70s fever"] },
  "80s": { label: "80s", emoji: "📼", queries: ["80s hits", "80s pop rock", "rock en español 80s"] },
  "90s": { label: "90s", emoji: "📻", queries: ["90s hits", "90s latin pop", "rock en español 90s"] },
  "2000s": { label: "2000s", emoji: "💿", queries: ["2000s hits", "2000s reggaeton", "2000s pop punk"] },
  "2010s": { label: "2010s", emoji: "📱", queries: ["2010s hits", "2010s pop", "2010s edm party"] },
  "2020s": { label: "2020s", emoji: "🚀", queries: ["top hits 2026", "2020s latin hits", "viral 2025 2026"] },
};

/** Idiomas con búsquedas efectivas en Spotify. */
export const LANGUAGES: Record<LanguageKey, { label: string; emoji: string; queries: string[] }> = {
  en: { label: "en inglés", emoji: "🌍", queries: ["english hits 2026", "top english pop", "best english songs"] },
  es: { label: "en español", emoji: "🌎", queries: ["música en español 2026", "pop en español", "rock en español"] },
  pt: { label: "en portugués", emoji: "🇧🇷", queries: ["musica brasileira hits", "bossa nova", "funk brasileiro"] },
  fr: { label: "en francés", emoji: "🇫🇷", queries: ["french pop hits", "chanson française", "france top musique"] },
  it: { label: "en italiano", emoji: "🇮🇹", queries: ["italian pop hits", "musica italiana", "sanremo hits"] },
};

/** Géneros musicales reconocidos con búsquedas efectivas en Spotify. */
export const GENRE_MAP: Record<string, { label: string; queries: string[] }> = {
  rock: { label: "Rock", queries: ["rock classics", "rock hits", "alternative rock"] },
  metal: { label: "Metal", queries: ["heavy metal", "metal classics", "thrash metal"] },
  pop: { label: "Pop", queries: ["pop hits", "top pop", "dance pop"] },
  "hip-hop": { label: "Hip-Hop", queries: ["hip hop classics", "rap hits", "boom bap"] },
  hiphop: { label: "Hip-Hop", queries: ["hip hop classics", "rap hits"] },
  rap: { label: "Rap", queries: ["rap hits", "trap rap", "latin rap"] },
  trap: { label: "Trap", queries: ["trap bangers", "latin trap", "trap beats"] },
  reggaeton: { label: "Reggaetón", queries: ["reggaeton clasico", "perreo", "reggaeton viejo"] },
  regueton: { label: "Reggaetón", queries: ["reggaeton clasico", "perreo"] },
  electronica: { label: "Electrónica", queries: ["electronic dance", "edm hits", "electro house"] },
  house: { label: "House", queries: ["deep house", "house music", "tech house"] },
  techno: { label: "Techno", queries: ["techno peak time", "melodic techno", "minimal techno"] },
  jazz: { label: "Jazz", queries: ["jazz classics", "smooth jazz", "jazz standards"] },
  blues: { label: "Blues", queries: ["blues classics", "delta blues", "electric blues"] },
  salsa: { label: "Salsa", queries: ["salsa clasica", "salsa dura", "salsa romantica"] },
  cumbia: { label: "Cumbia", queries: ["cumbia clasica", "cumbia sonidera", "cumbia colombiana"] },
  bachata: { label: "Bachata", queries: ["bachata romantica", "bachata clasica"] },
  vallenato: { label: "Vallenato", queries: ["vallenato clasico", "vallenato romantico"] },
  corridos: { label: "Corridos", queries: ["corridos tumbados", "corridos belicos"] },
  regional: { label: "Regional Mexicano", queries: ["regional mexicano", "banda sinaloense"] },
  banda: { label: "Banda", queries: ["banda sinaloense", "banda clasicos"] },
  mariachi: { label: "Mariachi", queries: ["mariachi clasicos", "mariachi mexicano"] },
  rnb: { label: "R&B", queries: ["r&b classics", "contemporary r&b", "neo soul"] },
  soul: { label: "Soul", queries: ["soul classics", "motown soul"] },
  funk: { label: "Funk", queries: ["funk classics", "p-funk grooves"] },
  disco: { label: "Disco", queries: ["disco classics", "disco fever"] },
  indie: { label: "Indie", queries: ["indie hits", "indie rock", "indie folk"] },
  punk: { label: "Punk", queries: ["punk classics", "hardcore punk"] },
  lofi: { label: "Lo-Fi", queries: ["lofi beats", "lofi hip hop"] },
  clasica: { label: "Clásica", queries: ["classical piano", "orchestral classics"] },
  clasico: { label: "Clásica", queries: ["classical piano", "orchestral classics"] },
  instrumental: { label: "Instrumental", queries: ["instrumental acoustic", "instrumental study"] },
  reggae: { label: "Reggae", queries: ["reggae classics", "roots reggae"] },
  kpop: { label: "K-Pop", queries: ["k-pop hits", "korean pop"] },
  flamenco: { label: "Flamenco", queries: ["flamenco clasico", "flamenco fusion"] },
  bossa: { label: "Bossa Nova", queries: ["bossa nova", "bossa jazz"] },
  tango: { label: "Tango", queries: ["tango clasico", "tango argentino"] },
  ambient: { label: "Ambient", queries: ["ambient chill", "ambient soundscape"] },
  synthwave: { label: "Synthwave", queries: ["synthwave retro", "outrun electronic"] },
  afrobeats: { label: "Afrobeats", queries: ["afrobeats hits", "afro pop"] },
  country: { label: "Country", queries: ["country classics", "country hits"] },
  gospel: { label: "Cristiana", queries: ["música cristiana", "alabanza y adoración", "worship songs", "gospel classics"] },
  dembow: { label: "Dembow", queries: ["dembow dominicano", "dembow 2026", "perreo dembow"] },
  merengue: { label: "Merengue", queries: ["merengue clasico", "merengue 90s", "merengue electronico"] },
  bolero: { label: "Bolero", queries: ["boleros clasicos", "bolero romantico", "trio boleros"] },
  "son cubano": { label: "Son Cubano", queries: ["son cubano", "buena vista social club", "son montuno"] },
  timba: { label: "Timba", queries: ["timba cubana", "salsa timba dura"] },
  guaracha: { label: "Guaracha", queries: ["guaracha colombiana", "guaracha electronica", "zapateo guaracha"] },
  sierreno: { label: "Sierreño", queries: ["sierreno", "requinto sierreno", "corridos sierrenos"] },
  norteno: { label: "Norteño", queries: ["norteno clasicas", "musica nortena", "norteno sax"] },
  drill: { label: "Drill", queries: ["drill 2026", "drill espanol", "uk drill"] },
  phonk: { label: "Phonk", queries: ["phonk drift", "phonk house", "phonk brasileno"] },
  dubstep: { label: "Dubstep", queries: ["dubstep classics", "dubstep 2026", "brostep bangers"] },
  trance: { label: "Trance", queries: ["trance classics", "uplifting trance", "psytrance"] },
  dnb: { label: "Drum & Bass", queries: ["drum and bass", "liquid dnb", "dnb 2026"] },
  grunge: { label: "Grunge", queries: ["grunge 90s", "grunge classics", "seattle grunge"] },
  emo: { label: "Emo", queries: ["emo classics", "emo 2000s", "midwest emo"] },
  ska: { label: "Ska", queries: ["ska classics", "ska punk", "ska mexicano"] },
  folk: { label: "Folk", queries: ["folk acoustic", "indie folk", "folk latinoamericano"] },
  trova: { label: "Trova", queries: ["trova cubana", "nueva trova", "silvio rodriguez pablo milanes"] },
  "rumba flamenca": { label: "Rumba Flamenca", queries: ["rumba flamenca", "rumba catalana", "gipsy kings rumba"] },
  fado: { label: "Fado", queries: ["fado portugues", "mariza fado", "fado clasico"] },
  samba: { label: "Samba", queries: ["samba brasil", "samba raiz", "pagode samba"] },
  sertanejo: { label: "Sertanejo", queries: ["sertanejo universitario", "sertanejo 2026", "modao sertanejo"] },
  forro: { label: "Forró", queries: ["forro das antigas", "forro pe de serra", "forro universitario"] },
  dancehall: { label: "Dancehall", queries: ["dancehall jamaica", "dancehall 2026", "bashment"] },
  amapiano: { label: "Amapiano", queries: ["amapiano hits", "amapiano 2026", "afro house piano"] },
  kuduro: { label: "Kuduro", queries: ["kuduro angola", "buraka som sistema", "kuduro 2026"] },
  kizomba: { label: "Kizomba", queries: ["kizomba romantica", "kizomba 2026", "tarraxinha kizomba"] },
  jpop: { label: "J-Pop", queries: ["j-pop hits", "jpop anime", "japanese city pop"] },
  anime: { label: "Anime", queries: ["anime openings", "anison hits", "anime songs"] },
  "city pop": { label: "City Pop", queries: ["city pop japan", "japanese city pop 80s", "future funk"] },
  "sped up": { label: "Sped Up", queries: ["sped up songs", "sped up viral", "nightcore"] },
  slowed: { label: "Slowed", queries: ["slowed reverb songs", "slowed down viral"] },
  hyperpop: { label: "Hyperpop", queries: ["hyperpop", "digicore hyperpop", "glitchcore"] },
  shoegaze: { label: "Shoegaze", queries: ["shoegaze classics", "shoegaze 2026", "dreampop shoegaze"] },
  dreampop: { label: "Dream Pop", queries: ["dream pop", "ethereal dreampop"] },
  postpunk: { label: "Post-Punk", queries: ["post-punk classics", "post punk 2026", "coldwave"] },
  prog: { label: "Prog", queries: ["progressive rock", "prog metal", "art rock prog"] },
  stoner: { label: "Stoner", queries: ["stoner rock", "desert rock", "stoner doom"] },
  "nu metal": { label: "Nu Metal", queries: ["nu metal 2000s", "nu metal classics"] },
  "pop punk": { label: "Pop Punk", queries: ["pop punk 2000s", "pop punk 2026"] },
  hardcore: { label: "Hardcore", queries: ["hardcore punk", "hardcore 2026", "beatdown hardcore"] },
  metalcore: { label: "Metalcore", queries: ["metalcore 2026", "metalcore classics"] },
  hardstyle: { label: "Hardstyle", queries: ["hardstyle 2026", "hardstyle classics", "rawstyle"] },
  "uk garage": { label: "UK Garage", queries: ["uk garage", "speed garage", "bassline"] },
  "trip-hop": { label: "Trip-Hop", queries: ["trip-hop classics", "trip hop 90s"] },
  balada: { label: "Balada", queries: ["baladas 80s 90s", "baladas romanticas", "balada pop"] },
  "salsa choke": { label: "Salsa Choke", queries: ["salsa choke cali", "salsa choke 2026"] },
  champeta: { label: "Champeta", queries: ["champeta cartagena", "champeta 2026"] },
  carranga: { label: "Carranga", queries: ["carranga colombiana", "jorge velosa carranga"] },
  currulao: { label: "Currulao", queries: ["currulao marimba", "musica del pacifico colombiano"] },
  tropipop: { label: "Tropipop", queries: ["tropipop colombiano", "tropipop 2000s"] },
  chicha: { label: "Chicha", queries: ["chicha peruana", "cumbia amazonica"] },
  villera: { label: "Cumbia Villera", queries: ["cumbia villera", "villera clasica"] },
  "cumbia 420": { label: "Cumbia 420", queries: ["cumbia 420", "rkt argentino"] },
  cuarteto: { label: "Cuarteto", queries: ["cuarteto cordobes", "cuarteto 2026"] },
  chamame: { label: "Chamamé", queries: ["chamame argentino"] },
  folklore: { label: "Folklore", queries: ["folklore argentino", "folklore latinoamericano", "zamba chacarera"] },
  huayno: { label: "Huayno", queries: ["huayno peruano"] },
  "musica criolla": { label: "Música Criolla", queries: ["musica criolla peruana", "vals peruano", "marinera"] },
  "musica boliviana": { label: "Música Boliviana", queries: ["musica boliviana", "caporales saya"] },
  bambuco: { label: "Bambuco", queries: ["bambuco colombiano", "pasillo andino"] },
  joropo: { label: "Joropo", queries: ["joropo venezolano", "musica llanera"] },
  gaita: { label: "Gaita", queries: ["gaita zuliana", "gaitas de navidad"] },
  tejano: { label: "Tejano", queries: ["musica tejana", "conjunto tejano"] },
  quebradita: { label: "Quebradita", queries: ["quebradita 90s", "duranguense"] },
  rockabilly: { label: "Rockabilly", queries: ["rockabilly classics", "psychobilly"] },
  "surf rock": { label: "Surf Rock", queries: ["surf rock", "surf guitar classics"] },
  "doo wop": { label: "Doo Wop", queries: ["doo wop 50s", "doo wop classics"] },
  "italo disco": { label: "Italo Disco", queries: ["italo disco 80s", "italo classics"] },
  eurodance: { label: "Eurodance", queries: ["eurodance 90s", "eurodance classics"] },
  freestyle: { label: "Freestyle", queries: ["freestyle latino 80s", "latin freestyle"] },
  crunk: { label: "Crunk", queries: ["crunk 2000s", "crunk classics"] },
  bounce: { label: "Bounce", queries: ["bounce music", "new orleans bounce"] },
  footwork: { label: "Footwork", queries: ["footwork juke", "chicago footwork"] },
  grime: { label: "Grime", queries: ["grime uk", "grime 2026"] },
  "emo rap": { label: "Emo Rap", queries: ["emo rap", "sad rap 2026"] },
  "chopped and screwed": { label: "Chopped & Screwed", queries: ["chopped and screwed", "slowed chopped houston"] },
  "jersey club": { label: "Jersey Club", queries: ["jersey club", "jersey club 2026"] },
  gqom: { label: "Gqom", queries: ["gqom durban", "gqom 2026"] },
  "afro house": { label: "Afro House", queries: ["afro house 2026", "afro house mix"] },
  tribal: { label: "Tribal", queries: ["tribal house", "tribal guarachero", "latin tribal"] },
  "big room": { label: "Big Room", queries: ["big room edm", "festival big room"] },
  "future bass": { label: "Future Bass", queries: ["future bass", "future bass 2026"] },
  "future house": { label: "Future House", queries: ["future house", "bass house"] },
  riddim: { label: "Riddim", queries: ["riddim dubstep", "riddim 2026"] },
  "new wave": { label: "New Wave", queries: ["new wave 80s", "new wave classics"] },
  synthpop: { label: "Synthpop", queries: ["synthpop 80s", "synthpop 2026"] },
  indietronica: { label: "Indietrónica", queries: ["indietronica", "indie electronic"] },
  chillwave: { label: "Chillwave", queries: ["chillwave", "chillwave 2026"] },
  darksynth: { label: "Darksynth", queries: ["darksynth", "dark synthwave"] },
  ebm: { label: "EBM", queries: ["ebm industrial", "industrial ebm classics"] },
  industrial: { label: "Industrial", queries: ["industrial 90s", "industrial metal"] },
  darkwave: { label: "Darkwave", queries: ["darkwave 2026", "coldwave darkwave"] },
  goth: { label: "Goth", queries: ["goth rock classics", "gothic rock"] },
  grindcore: { label: "Grindcore", queries: ["grindcore", "powerviolence fast"] },
  cybergrind: { label: "Cybergrind", queries: ["cybergrind"] },
  noise: { label: "Noise", queries: ["harsh noise", "noise wall", "power electronics"] },
  "power electronics": { label: "Power Electronics", queries: ["power electronics"] },
  "death industrial": { label: "Death Industrial", queries: ["death industrial"] },
  neofolk: { label: "Neofolk", queries: ["neofolk", "dark folk"] },
  "freak folk": { label: "Freak Folk", queries: ["freak folk", "freak folk 2000s"] },
  antifolk: { label: "Antifolk", queries: ["antifolk"] },
  "slacker rock": { label: "Slacker Rock", queries: ["slacker rock", "jangle pop 90s"] },
  "jangle pop": { label: "Jangle Pop", queries: ["jangle pop", "jangle 80s"] },
  "power pop": { label: "Power Pop", queries: ["power pop classics", "power pop 2026"] },
  britpop: { label: "Britpop", queries: ["britpop 90s", "oasis blur pulp"] },
  deathrock: { label: "Deathrock", queries: ["deathrock 80s"] },
  "dance-punk": { label: "Dance-Punk", queries: ["dance punk"] },
  "new rave": { label: "New Rave", queries: ["new rave 2000s"] },
  bloghouse: { label: "Bloghouse", queries: ["bloghouse 2008", "french electro 2008"] },
  wonky: { label: "Wonky", queries: ["wonky beats", "wonky 2008"] },
  "future garage": { label: "Future Garage", queries: ["future garage"] },
  "baltimore club": { label: "Baltimore Club", queries: ["baltimore club"] },
  mashup: { label: "Mashup", queries: ["mashup party", "mashup 2026"] },
  remix: { label: "Remixes", queries: ["edm remixes", "remix 2026"] },
  bootleg: { label: "Bootleg", queries: ["bootleg remix", "bootleg edm"] },
  covers: { label: "Covers", queries: ["acoustic covers hits", "cover versions"] },
  unplugged: { label: "Unplugged", queries: ["unplugged acoustic", "mtv unplugged style"] },
  acustico: { label: "Acústico", queries: ["acustico covers", "sesiones acusticas"] },
  "en vivo": { label: "En Vivo", queries: ["concierto en vivo", "live versions hits"] },
  "a capella": { label: "A Capella", queries: ["a capella covers"] },
  gregorian: { label: "Gregoriano", queries: ["gregorian chant", "gregorian monks"] },
  barbershop: { label: "Barbershop", queries: ["barbershop quartet"] },
  "sea shanty": { label: "Sea Shanty", queries: ["sea shanties", "shanty folk"] },
  handpan: { label: "Handpan", queries: ["handpan chill", "hang drum"] },
  kalimba: { label: "Kalimba", queries: ["kalimba covers", "kalimba chill"] },
  ukulele: { label: "Ukelele", queries: ["ukulele chill", "ukulele covers"] },
  "music box": { label: "Caja Musical", queries: ["music box lullaby", "caja musical"] },
  lullaby: { label: "Canciones de Cuna", queries: ["lullabies", "lullaby piano"] },
  villancicos: { label: "Villancicos", queries: ["villancicos navidad", "villancicos colombianos"] },
  christmas: { label: "Navidad", queries: ["christmas hits", "navidad clasicos"] },
  halloween: { label: "Halloween", queries: ["halloween party"] },
  carnaval: { label: "Carnaval", queries: ["carnaval barranquilla", "carnaval hits"] },
  vals: { label: "Vals", queries: ["vals vienes", "strauss waltz"] },
  polka: { label: "Polka", queries: ["polka classics", "polka party"] },
  opera: { label: "Ópera", queries: ["opera arias", "opera classics"] },
  requiem: { label: "Réquiem", queries: ["mozart requiem", "requiem classics"] },
  choir: { label: "Coro", queries: ["choir classics", "sacred harp singing"] },
  thrash: { label: "Thrash", queries: ["thrash metal", "big 4 thrash"] },
  "groove metal": { label: "Groove Metal", queries: ["groove metal"] },
  "death metal": { label: "Death Metal", queries: ["death metal classics", "old school death metal"] },
  "black metal": { label: "Black Metal", queries: ["black metal classics", "atmospheric black metal"] },
  "folk metal": { label: "Folk Metal", queries: ["folk metal", "pagan folk metal"] },
  "power metal": { label: "Power Metal", queries: ["power metal", "european power metal"] },
  "tech death": { label: "Tech Death", queries: ["technical death metal", "tech death 2026"] },
  melodeath: { label: "Melodeath", queries: ["melodic death metal", "melodeath classics"] },
  djent: { label: "Djent", queries: ["djent progressive", "djent 2026"] },
  deathcore: { label: "Deathcore", queries: ["deathcore 2026", "deathcore classics"] },
  mathcore: { label: "Mathcore", queries: ["mathcore"] },
  screamo: { label: "Screamo", queries: ["screamo 2000s", "real screamo"] },
  powerviolence: { label: "Powerviolence", queries: ["powerviolence fast"] },
  beatdown: { label: "Beatdown", queries: ["beatdown hardcore"] },
  "kawaii metal": { label: "Kawaii Metal", queries: ["kawaii metal"] },
  "pirate metal": { label: "Pirate Metal", queries: ["pirate metal"] },
  glam: { label: "Glam", queries: ["glam metal 80s", "hair metal", "glam rock"] },
  "southern rock": { label: "Southern Rock", queries: ["southern rock"] },
  americana: { label: "Americana", queries: ["americana folk rock", "alt country americana"] },
  bluegrass: { label: "Bluegrass", queries: ["bluegrass classics", "bluegrass 2026"] },
  "honky tonk": { label: "Honky Tonk", queries: ["honky tonk", "honky tonk classics"] },
  rocksteady: { label: "Rocksteady", queries: ["rocksteady jamaica", "rocksteady classics"] },
  "lovers rock": { label: "Lovers Rock", queries: ["lovers rock reggae"] },
  dub: { label: "Dub", queries: ["dub reggae", "dub classics"] },
  calypso: { label: "Calypso", queries: ["calypso classics", "calypso carnival"] },
  soca: { label: "Soca", queries: ["soca carnival", "soca 2026"] },
  zouk: { label: "Zouk", queries: ["zouk love", "lambada 90s", "kizomba zouk"] },
  soukous: { label: "Soukous", queries: ["soukous", "ndombolo", "congolese rumba"] },
  highlife: { label: "Highlife", queries: ["highlife ghana", "highlife classics"] },
  azonto: { label: "Azonto", queries: ["azonto ghana"] },
  alte: { label: "Alté", queries: ["alte nigeria", "alte 2026"] },
  asakaa: { label: "Asakaa", queries: ["asakaa ghana drill"] },
  gengetone: { label: "Gengetone", queries: ["gengetone kenya"] },
  "bongo flava": { label: "Bongo Flava", queries: ["bongo flava tanzania"] },
  singeli: { label: "Singeli", queries: ["singeli tanzania"] },
  taarab: { label: "Taarab", queries: ["taarab zanzibar"] },
  sega: { label: "Sega", queries: ["sega maurice", "maloya reunion"] },
  "ethio-jazz": { label: "Ethio-Jazz", queries: ["ethio-jazz"] },
  morna: { label: "Morna", queries: ["morna cabo verde"] },
  bhangra: { label: "Bhangra", queries: ["bhangra punjabi", "bhangra 2026"] },
  bollywood: { label: "Bollywood", queries: ["bollywood hits", "bollywood 2026"] },
  hindustani: { label: "Hindostaní", queries: ["hindustani classical", "morning raga"] },
  raga: { label: "Raga", queries: ["raga classical", "morning raga"] },
  sufi: { label: "Sufí", queries: ["sufi music", "sufi 2026"] },
  gamelan: { label: "Gamelán", queries: ["gamelan java", "gamelan bali"] },
  dangdut: { label: "Dangdut", queries: ["dangdut indonesia"] },
  "luk thung": { label: "Luk Thung", queries: ["luk thung thailand"] },
  "v-pop": { label: "V-Pop", queries: ["v-pop vietnam"] },
  opm: { label: "OPM", queries: ["opm classics", "pinoy pop"] },
  bagpipes: { label: "Gaitas", queries: ["bagpipes scotland"] },
  celtic: { label: "Celta", queries: ["celtic music", "celtic folk"] },
  "celtic punk": { label: "Celtic Punk", queries: ["celtic punk"] },
  joik: { label: "Joik", queries: ["sami joik"] },
  "hunnu rock": { label: "Hunnu Rock", queries: ["mongolian rock", "the hu style"] },
  "shibuya-kei": { label: "Shibuya-kei", queries: ["shibuya-kei"] },
  enka: { label: "Enka", queries: ["enka japan"] },
  kayokyoku: { label: "Kayokyoku", queries: ["kayokyoku 80s"] },
  vocaloid: { label: "Vocaloid", queries: ["vocaloid", "hatsune miku"] },
  eurobeat: { label: "Eurobeat", queries: ["eurobeat", "initial d eurobeat"] },
  "j-rock": { label: "J-Rock", queries: ["j-rock", "one ok rock style"] },
  "visual kei": { label: "Visual Kei", queries: ["visual kei"] },
  mandopop: { label: "Mandopop", queries: ["mandopop hits"] },
  cantopop: { label: "Cantopop", queries: ["cantopop classics"] },
  "k-hiphop": { label: "K-HipHop", queries: ["k-hiphop", "korean rnb"] },
  "turkish psych": { label: "Psych Turco", queries: ["turkish psych 70s", "anatolian rock"] },
  rebetiko: { label: "Rebetiko", queries: ["rebetiko greece"] },
  klezmer: { label: "Klezmer", queries: ["klezmer"] },
  baladi: { label: "Baladi", queries: ["baladi egypt", "baladi dance"] },
  khaleeji: { label: "Khaleeji", queries: ["khaleeji music"] },
  shaabi: { label: "Shaabi", queries: ["shaabi egypt", "mahraganat"] },
  dabke: { label: "Dabke", queries: ["dabke lebanon", "dabka dance"] },
  chaabi: { label: "Chaabi", queries: ["chaabi morocco"] },
  gnawa: { label: "Gnawa", queries: ["gnawa morocco", "gnawa fusion"] },
  "desert blues": { label: "Desert Blues", queries: ["desert blues", "tinariwen style"] },
  wassoulou: { label: "Wassoulou", queries: ["wassoulou mali"] },
  mbalax: { label: "Mbalax", queries: ["mbalax senegal"] },
  makossa: { label: "Makossa", queries: ["makossa cameroun"] },
  duduk: { label: "Duduk", queries: ["duduk armenia"] },
  "persian pop": { label: "Pop Persa", queries: ["persian pop"] },
  plugg: { label: "Plugg", queries: ["plugg beats", "plugg 2026"] },
  pluggnb: { label: "Pluggnb", queries: ["pluggnb", "pluggnb 2026"] },
  "jazz rap": { label: "Jazz Rap", queries: ["jazz rap", "jazz hop"] },
  "nu jazz": { label: "Nu Jazz", queries: ["nu jazz", "future jazz", "broken beat"] },
  "acid jazz": { label: "Acid Jazz", queries: ["acid jazz", "jazz funk acid"] },
  "jazz fusion": { label: "Jazz Fusion", queries: ["jazz fusion", "fusion 70s"] },
  "jazz-funk": { label: "Jazz-Funk", queries: ["jazz funk", "jazz-funk 70s"] },
  bebop: { label: "Bebop", queries: ["bebop classics", "bebop 50s"] },
  "cool jazz": { label: "Cool Jazz", queries: ["cool jazz"] },
  "free jazz": { label: "Free Jazz", queries: ["free jazz"] },
  "spiritual jazz": { label: "Spiritual Jazz", queries: ["spiritual jazz"] },
  acid: { label: "Acid", queries: ["acid house", "acid techno"] },
  balearic: { label: "Balear", queries: ["balearic chill", "balearic house"] },
  "nu-disco": { label: "Nu-Disco", queries: ["nu-disco", "nu disco 2026"] },
  "hi-nrg": { label: "Hi-NRG", queries: ["hi-nrg 80s", "hi nrg classics"] },
  "new jack swing": { label: "New Jack Swing", queries: ["new jack swing"] },
  "quiet storm": { label: "Quiet Storm", queries: ["quiet storm rnb"] },
  "trap soul": { label: "Trap Soul", queries: ["trap soul"] },
  "alt rnb": { label: "Alt R&B", queries: ["alt rnb", "alt r&b 2026"] },
  chicano: { label: "Chicano Rap", queries: ["chicano rap"] },
  nerdcore: { label: "Nerdcore", queries: ["nerdcore hip hop"] },
  "memphis rap": { label: "Memphis Rap", queries: ["memphis rap 90s", "phonk memphis"] },
  "uk rap": { label: "UK Rap", queries: ["uk rap 2026"] },
  deutschrap: { label: "Deutschrap", queries: ["deutschrap", "german hip hop"] },
  "french rap": { label: "Rap Francés", queries: ["rap francais", "french hip hop"] },
  "g-funk": { label: "G-Funk", queries: ["g-funk classics", "g funk 90s"] },
  hyphy: { label: "Hyphy", queries: ["hyphy bay area", "hyphy 2000s"] },
  "miami bass": { label: "Miami Bass", queries: ["miami bass", "miami bass 90s"] },
  "2step": { label: "2-Step", queries: ["2step garage", "2 step uk"] },
  bassline: { label: "Bassline", queries: ["bassline uk", "bassline 2000s"] },
  gabber: { label: "Gabber", queries: ["gabber", "uptempo gabber", "dutch gabber"] },
  frenchcore: { label: "Frenchcore", queries: ["frenchcore", "frenchcore 2026"] },
  uptempo: { label: "Uptempo", queries: ["uptempo hardcore", "uptempo 2026"] },
  speedcore: { label: "Speedcore", queries: ["speedcore terror"] },
  breakcore: { label: "Breakcore", queries: ["breakcore", "breakcore 2026"] },
  idm: { label: "IDM", queries: ["idm braindance", "idm classics"] },
  "deconstructed club": { label: "Club Deconstruido", queries: ["deconstructed club"] },
  glitchcore: { label: "Glitchcore", queries: ["glitchcore", "glitchcore 2026"] },
  sigilkore: { label: "Sigilkore", queries: ["sigilkore", "sigilkore 2026"] },
  hexd: { label: "Hexd", queries: ["hexd", "hexd 2026"] },
  dariacore: { label: "Dariacore", queries: ["dariacore"] },
  hardwave: { label: "Hardwave", queries: ["hardwave"] },
  glitch: { label: "Glitch", queries: ["glitch idm", "glitch hop"] },
  "dungeon synth": { label: "Dungeon Synth", queries: ["dungeon synth"] },
  "berlin school": { label: "Berlin School", queries: ["berlin school synth"] },
  krautrock: { label: "Krautrock", queries: ["krautrock classics"] },
  "math rock": { label: "Math Rock", queries: ["math rock", "math rock 2026"] },
  slowcore: { label: "Slowcore", queries: ["slowcore", "slowcore 2026"] },
  "chamber pop": { label: "Chamber Pop", queries: ["chamber pop", "baroque pop"] },
  "east coast": { label: "East Coast", queries: ["east coast 90s", "boom bap east"] },
  "west coast": { label: "West Coast", queries: ["west coast classics", "west coast 90s"] },
  "dirty south": { label: "Dirty South", queries: ["dirty south classics", "dirty south 2000s"] },
  "progressive house": { label: "Progressive House", queries: ["progressive house"] },
  "dub techno": { label: "Dub Techno", queries: ["dub techno"] },
  "minimal techno": { label: "Minimal", queries: ["minimal techno", "rominimal groove"] },
  "lofi house": { label: "LoFi House", queries: ["lofi house"] },
  taiko: { label: "Taiko", queries: ["taiko drums japan"] },
  steelpan: { label: "Steelpan", queries: ["steelpan caribbean"] },
  capoeira: { label: "Capoeira", queries: ["capoeira berimbau"] },
  batucada: { label: "Batucada", queries: ["batucada brasil", "batucada carnaval"] },
  axe: { label: "Axé", queries: ["axe brasil", "axé carnaval"] },
  "funk carioca": { label: "Funk Carioca", queries: ["funk carioca", "baile funk carioca"] },
  brega: { label: "Brega", queries: ["brega funk", "brega 2026"] },
  arrocha: { label: "Arrocha", queries: ["arrocha brasil"] },
  copla: { label: "Copla", queries: ["copla espanola", "copla clasica"] },
  pasodoble: { label: "Pasodoble", queries: ["pasodoble espanol"] },
  sevillanas: { label: "Sevillanas", queries: ["sevillanas feria", "sevillanas clasicas"] },
  pimba: { label: "Pimba", queries: ["pimba portugal"] },
  huapango: { label: "Huapango", queries: ["huapango mexicano"] },
  "son jarocho": { label: "Son Jarocho", queries: ["son jarocho", "fandango jarocho"] },
  grupero: { label: "Grupero", queries: ["grupero 90s", "grupero romantico"] },
  tropical: { label: "Tropical", queries: ["musica tropical bailable", "tropical latin mix"] },
  "tropical house": { label: "Tropical House", queries: ["tropical house"] },
  gagaku: { label: "Gagaku", queries: ["gagaku japan"] },
  "musica china": { label: "Música China", queries: ["musica tradicional china", "erhu pipa guzheng"] },
};

/** Diccionario de sinónimos coloquiales de ARTISTAS en español. */
export const ARTIST_NICKNAMES: Record<string, string> = {
  "the weekend": "the weeknd",
  weekend: "the weeknd",
  weeknd: "the weeknd",
  "the weeknd": "the weeknd",
  "one direction": "one direction",
  "twenty one pilots": "twenty one pilots",
  "imagine dragons": "imagine dragons",
  "mago de oz": "mago de oz",
  "heroes del silencio": "héroes del silencio",
  "los de adentro": "los de adentro",
  "de la soul": "de la soul",
  "bad bunny": "bad bunny",
  conejo: "bad bunny",
  "san benito": "bad bunny",
  "el conejo malo": "bad bunny",
  feid: "feid",
  ferxxo: "feid",
  taylor: "taylor swift",
  "taylor swift": "taylor swift",
  soda: "soda stereo",
  "soda stereo": "soda stereo",
  dua: "dua lipa",
  "dua lipa": "dua lipa",
  bruno: "bruno mars",
  "bruno mars": "bruno mars",
  gaga: "lady gaga",
  "lady gaga": "lady gaga",
  eminem: "eminem",
  "slim shady": "eminem",
  "marshall mathers": "eminem",
  queen: "queen",
  coldplay: "coldplay",
  "daft punk": "daft punk",
  kanye: "kanye west",
  "kanye west": "kanye west",
  ye: "kanye west",
  drake: "drake",
  "champagne papi": "drake",
  rihanna: "rihanna",
  riri: "rihanna",
  shakira: "shakira",
  "karol g": "karol g",
  bichota: "karol g",
  "la bichota": "karol g",
  "j balvin": "j balvin",
  balvin: "j balvin",
  ozuna: "ozuna",
  anuel: "anuel aa",
  "anuel aa": "anuel aa",
  morat: "morat",
  camilo: "camilo",
  "peso pluma": "peso pluma",
  "fuerza regida": "fuerza regida",
  "travis scott": "travis scott",
  "lana del rey": "lana del rey",
  lana: "lana del rey",
  billie: "billie eilish",
  "billie eilish": "billie eilish",
  rosalia: "rosalía",
  "rosalía": "rosalía",
  "arctic monkeys": "arctic monkeys",
  "the strokes": "the strokes",
  radiohead: "radiohead",
  nirvana: "nirvana",
  "pink floyd": "pink floyd",
  "led zeppelin": "led zeppelin",
  beatles: "the beatles",
  "the beatles": "the beatles",
  "michael jackson": "michael jackson",
  mj: "michael jackson",
  prince: "prince",
  "bob marley": "bob marley",
  "frank ocean": "frank ocean",
  kendrick: "kendrick lamar",
  "kendrick lamar": "kendrick lamar",
  sza: "sza",
  "doja cat": "doja cat",
  metallica: "metallica",
  "iron maiden": "iron maiden",
  "black sabbath": "black sabbath",
  acdc: "ac/dc",
  "ac/dc": "ac/dc",
  sting: "sting",
  "the police": "the police",
  caifanes: "caifanes",
  heroes: "héroes del silencio",
  "héroes del silencio": "héroes del silencio",
  "enanitos verdes": "enanitos verdes",
  "hombres g": "hombres g",
  "miguel bose": "miguel bosé",
  "jose jose": "josé josé",
  "luis miguel": "luis miguel",
  "juan gabriel": "juan gabriel",
  chente: "vicente fernández",
  "vicente fernandez": "vicente fernández",
  "the neighbourhood": "the neighbourhood",
  "kings of leon": "kings of leon",
  "red hot chili peppers": "red hot chili peppers",
  "foo fighters": "foo fighters",
  "linkin park": "linkin park",
  "guns n roses": "guns n' roses",
  milo: "milo j",
  "milo j": "milo j",
  "marc segui": "marc seguí",
  "marc seguí": "marc seguí",
  "rauw alejandro": "rauw alejandro",
  rauw: "rauw alejandro",
  u2: "u2",
  "blink 182": "blink-182",
  "blink-182": "blink-182",
  "sum 41": "sum 41",
  "maroon 5": "maroon 5",
  "la rosalia": "rosalía",
  motomami: "rosalía",
  aitana: "aitana",
  "manuel turizo": "manuel turizo",
  turizo: "manuel turizo",
  "sebastian yatra": "sebastián yatra",
  yatra: "sebastián yatra",
  "daddy yankee": "daddy yankee",
  yankee: "daddy yankee",
  "el cangri": "daddy yankee",
  "don omar": "don omar",
  "el don": "don omar",
  "wisin y yandel": "wisin & yandel",
  wisin: "wisin & yandel",
  yandel: "yandel",
  "plan b": "plan b",
  "arcangel": "arcángel",
  "arcángel": "arcángel",
  "la maravilla": "arcángel",
  "de la ghetto": "de la ghetto",
  "jowell y randy": "jowell & randy",
  "nikki nicole": "nicki nicole",
  "nicki nicole": "nicki nicole",
  "bizarrap": "bizarrap",
  "biza": "bizarrap",
  "duki": "duki",
  "el duko": "duki",
  "trueno": "trueno",
  "wos": "wos",
  "abel pintos": "abel pintos",
  "fito paez": "fito páez",
  "charly garcia": "charly garcía",
  "spinetta": "luis alberto spinetta",
  "los fabulosos cadillacs": "los fabulosos cadillacs",
  "los auténticos decadentes": "los auténticos decadentes",
  "la renga": "la renga",
  "los redondos": "patricio rey y sus redonditos de ricota",
  "callejeros": "callejeros",
  "airbag": "airbag",
  "tini": "tini",
  "lali": "lali",
  "emilia": "emilia",
  "maria becerra": "maría becerra",
  "rusherking": "rusherking",
  "luck ra": "luck ra",
  "ysy a": "ysy a",
  "beele": "beéle",
  "kapo": "kapo",
  "pirlo": "pirlo",
  "blas": "blas",
  "dani": "dani",
  "alvaro diaz": "álvaro díaz",
  "elsa y elmar": "elsa y elmar",
  "carin leon": "carín león",
  "natanael cano": "natanael cano",
  "junior h": "junior h",
  "gabito ballesteros": "gabito ballesteros",
  "tito double p": "tito double p",
  "xavi": "xavi",
  "christian nodal": "christian nodal",
  "nodal": "christian nodal",
  "angela aguilar": "ángela aguilar",
  "yuridia": "yuridia",
  "mon laferte": "mon laferte",
  "los bunkers": "los bunkers",
  "los prisioneros": "los prisioneros",
  "gepe": "gepe",
  "jordan 23": "jordan 23",
  "floyymenor": "floyymenor",
  "pablito": "pablito",
  "cris mj": "cris mj",
  "standly": "standly",
  "feid mora": "feid",
  "myke towers": "myke towers",
  "eladio carrion": "eladio carrión",
  "brytiago": "brytiago",
  "lyanno": "lyanno",
  "darell": "darell",
  "sech": "sech",
  "dalex": "dalex",
  "lenny tavarez": "lenny tavárez",
  "justin quiles": "justin quiles",
  "chocquibtown": "chocquibtown",
  "jessi uribe": "jessi uribe",
  "pipe bueno": "pipe bueno",
  "yeison jimenez": "yeison jiménez",
  "arelis henao": "arelis henao",
  "francine": "francine",
  "silvestre dangond": "silvestre dangond",
  "diomedes": "diomedes díaz",
  "diomedes diaz": "diomedes díaz",
  "el cacique": "diomedes díaz",
  "rafael orozco": "rafael orozco",
  "binominio de oro": "binomio de oro",
  "los diablitos": "los diablitos",
  "peter manjarres": "peter manjarrés",
  "martin elias": "martín elías",
  "vallenato king": "carlos vives",
  "carlos vives": "carlos vives",
  "juanes": "juanes",
  "fonseca": "fonseca",
  "andres cepeda": "andrés cepeda",
  "santiago cruz": "santiago cruz",
  "maia": "maía",
  "goyo": "goyo",
  "herencia de timbiqui": "herencia de timbiquí",
  "grupo niche": "grupo niche",
  "guayacan": "guayacán orquesta",
  "joe arroyo": "joe arroyo",
  "el joe": "joe arroyo",
  "hector lavoe": "héctor lavoe",
  "willie colon": "willie colón",
  "ruben blades": "rubén blades",
  "marc anthony": "marc anthony",
  "victor manuelle": "víctor manuelle",
  "gilberto santa rosa": "gilberto santa rosa",
  "el caballero de la salsa": "gilberto santa rosa",
  "oscar de leon": "oscar d'león",
  "la sonora poncena": "la sonora ponceña",
  "el gran combo": "el gran combo de puerto rico",
  "frankie ruiz": "frankie ruiz",
  "tito nieves": "tito nieves",
  "la india": "la india",
  "celia cruz": "celia cruz",
  "azucar": "celia cruz",
  "romeo santos": "romeo santos",
  "el rey de la bachata": "romeo santos",
  "aventura": "aventura",
  "prince royce": "prince royce",
  "anthony santos": "anthony santos",
  "el mayimbe": "anthony santos",
  "zacarías ferreira": "zacarías ferreira",
  "hector acosta": "héctor acosta",
  "el torito": "héctor acosta",
  "elvis martinez": "elvis martínez",
  "el camarón": "elvis martínez",
  "jandy feliz": "jandy félix",
  "los toros band": "los toros band",
  "toño rosario": "toño rosario",
  "sergio vargas": "sergio vargas",
  "el negrito de villa": "sergio vargas",
  "eddy herrera": "eddy herrera",
  "fernando villalona": "fernando villalona",
  "el mayimbe de la salsa": "fernando villalona",
  "juan luis guerra": "juan luis guerra",
  "jlg": "juan luis guerra",
  "milly quezada": "milly quezada",
  "la reina del merengue": "milly quezada",
  "manny cruz": "manny cruz",
  "los hermanos rosario": "los hermanos rosario",
  "orquesta de juan luis": "juan luis guerra",
  "los tigres del norte": "los tigres del norte",
  "intocable": "intocable",
  "pesado": "pesado",
  "la arrolladora": "la arrolladora banda el limón",
  "ms": "banda ms",
  "banda ms": "banda ms",
  "la ms": "banda ms",
  "calibre 50": "calibre 50",
  "gerardo ortiz": "gerardo ortíz",
  "el komander": "el komander",
  "alfredo olivas": "alfredo olivas",
  "el fantasma": "el fantasma",
  "los dos carnales": "los dos carnales",
  "marca registrada": "marca registrada",
  "codigo fn": "código fn",
  "alejandro fernandez": "alejandro fernández",
  "el potrillo": "alejandro fernández",
  "pepe aguilar": "pepe aguilar",
  "marco antonio solis": "marco antonio solís",
  "el buki": "marco antonio solís",
  "joan sebastian": "joan sebastian",
  "el rey del jaripeo": "joan sebastian",
  "ana gabriel": "ana gabriel",
  "paquita la del barrio": "paquita la del barrio",
  "jenni rivera": "jenni rivera",
  "la diva de la banda": "jenni rivera",
  "lupillo rivera": "lupillo rivera",
  "el toro del corrido": "lupillo rivera",
  "intocable mx": "intocable",
  "reik": "reik",
  "sin bandera": "sin bandera",
  "camila": "camila",
  "jesse y joy": "jesse & joy",
  "haash": "ha*ash",
  "ha-ash": "ha*ash",
  "alex syntek": "alex syntek",
  "aleks syntek": "alex syntek",
  "moenia": "moenia",
  "zoe": "zoé",
  "cafe tacvba": "café tacvba",
  "molotov": "molotov",
  "panteon rococo": "panteón rococó",
  "el tri": "el tri",
  "mana": "maná",
  "maná": "maná",
  "fer de mana": "maná",
  "jaguares": "jaguares",
  "caifanes mx": "caifanes",
  "maldita vecindad": "maldita vecindad",
  "viva suecia": "viva suecia",
  "vetusta morla": "vetusta morla",
  "love of lesbian": "love of lesbian",
  "amaral": "amaral",
  "la oreja de van gogh": "la oreja de van gogh",
  "lodvg": "la oreja de van gogh",
  "melendi": "melendi",
  "estopa": "estopa",
  "pereza": "pereza",
  "leiva": "leiva",
  "quique gonzalez": "quique gonzález",
  "ivan ferreiro": "iván ferreiro",
  "los piratas": "los piratas",
  "heroes espana": "héroes del silencio",
  "bunbury": "bunbury",
  "alejandro sanz": "alejandro sanz",
  "david bisbal": "david bisbal",
  "pablo alboran": "pablo alborán",
  "manuel carrasco": "manuel carrasco",
  "vanesa martin": "vanesa martín",
  "india martinez": "india martínez",
  "niña pastori": "niña pastori",
  "ketama": "ketama",
  "camarón": "camarón de la isla",
  "camarón de la isla": "camarón de la isla",
  "paco de lucia": "paco de lucía",
  "tomatito": "tomatito",
  "diego el cigala": "diego el cigala",
  "el cigala": "diego el cigala",
  "jesse baez": "jesse baez",
  "cuco": "cuco",
  "omar apollo": "omar apollo",
  "kali uchis": "kali uchis",
  "amakara": "amakara",
  "the marias": "the marías",
  "alaina castillo": "alaina castillo",
  "amber lucia": "amber lucía",
  "ed maverick": "ed maverick",
  "kevin kaarl": "kevin kaarl",
  "humbe": "humbe",
  "lasso": "lasso",
  "micro tdh": "micro tdh",
  "big Soto": "big soto",
  "akapellah": "akapellah",
  "lil supa": "lil supa",
  "rkm y ken-y": "rkm & ken-y",
  "j alvarez": "j álvarez",
  "farruko": "farruko",
  "farru": "farruko",
  "cosculluela": "cosculluela",
  "el principe": "cosculluela",
  "tempo": "tempo",
  "voltio": "voltio",
  "tego calderon": "tego calderón",
  "el abayarde": "tego calderón",
  "vico c": "vico c",
  "el filosofo del rap": "vico c",
  "residente": "residente",
  "calle 13": "calle 13",
  "ile": "ilé",
  "cultura profetica": "cultura profética",
  "los cafres": "los cafres",
  "dread mar i": "dread mar-i",
  "los pericos": "los pericos",
  "los amigos invisibles": "los amigos invisibles",
  "los mesoneros": "los mesoneros",
  "caramelos de cianuro": "caramelos de cianuro",
  "desorden publico": "desorden público",
  "king chango": "king changó",
  "servando y florentino": "servando y florentino",
  "salserin": "salserín",
  "adolescentes": "adolescent's orquesta",
  "dimelo flow": "dímelo flow",
  "sean paul": "sean paul",
  "shaggy": "shaggy",
  "damian marley": "damian marley",
  "ziggy marley": "ziggy marley",
  "stephen marley": "stephen marley",
  "buju banton": "buju banton",
  "beenie man": "beenie man",
  "vybz kartel": "vybz kartel",
  "popcaan": "popcaan",
  "shenseea": "shenseea",
  "spice": "spice",
  "koffee": "koffee",
  "ding dong": "ding dong",
  "aloe blacc": "aloe blacc",
  "ziggy": "ziggy",
  "alborosie": "alborosie",
  "gentleman": "gentleman",
  "matisyahu": "matisyahu",
  "stick figure": "stick figure",
  "rebelution": "rebelution",
  "steel pulse": "steel pulse",
  "third world": "third world",
  "inner circle": "inner circle",
  "ub40": "ub40",
  "bob marley hijos": "damian marley",
};

/** Sinónimos de sentimientos / ambientes (expresiones coloquiales). */
const MOOD_SYNONYMS: [RegExp, MoodKey][] = [
  [/\b(nostalgic|nostalgia|recuerdos|del pasado|de antes|de antes añejo|cl[aá]sicos viejos|retro|throwback|oldschool|old school|back in the day|cuando era ni[nñ]o|infancia|adolescencia)\b/i, "nostalgia"],
  [/\b(amor|romantic|rom[aá]ntic[oa]s?|enamorado|para dedicar|dedicatoria|san valent[ií]n|con la pareja|cita rom[aá]ntica)\b/i, "romantic"],
  [/\b(feliz|alegre|alegr[ií]a|happy|contento|optimista|feel good|buen humor|para sonreír|subir[aá]nimo|animarme)\b/i, "happy"],
  [/\b(rabia|furia|enojo|enfadado|molesto|coraje|descarga|agresiv[oa]s?|heavy|odio|romper cosas)\b/i, "angry"],
  [/\b(relax|relajado|relajante|tranquil[oa]s?|calma|calmad[oa]s?|chill|suave|suavecito|zen|espiritual|paz)\b/i, "focus"],
  [/\b(sad|triste|tristeza|melancol[ií]a|depre|deprimido|baj[oó]n|pena|llorar|llorando|l[aá]grimas|desanimad[oa]s?)\b/i, "sad"],
  [/\b(lluvia|lluvioso|rain|rainy|nublado|tormenta|gotas|llovizna|oto[nñ]o|fr[ií]o y lluvia)\b/i, "rainy"],
  [/\b(desamor|cortavenas|coraz[oó]n roto|ruptura|terminamos|mi ex|extra[nñ]ando|olvidar[lai]a|dolor de amor)\b/i, "heartbreak"],
  [/\b(noche|nocturno|nocturna|manejar|manejando|carretera|viaje|madrugada|night drive|de noche)\b/i, "night"],
  [/\b(energ[ií]a|energético|hype|gym|gimnasio|entrenar|correr|cardio|motivaci[oó]n|workout|fuerte|intenso|adrenalina|subir el ritmo)\b/i, "energy"],
  [/\b(estudiar|estudiando|programar|programando|trabajar|trabajando|foco|concentrarme|concentraci[oó]n|lofi|lo-fi|leer|lectura|café|productividad)\b/i, "focus"],
  [/\b(fiesta|fiest[aá]|bailar|baile|perreo|antro|club|cumbia|parranda|joda|rumba|prenda|de fiesta)\b/i, "party"],
  [/\b(atardecer|sunset|golden hour|playa|verano|brisa|domingo tranquil[oa]?|tarde tranquil[oa]?)\b/i, "sunset"],
  [/\b(tusa|despecho|cachos?|infiel|infidelidad|traici[oó]n|me\s+terminaron?|me\s+dej[oó]|despechad[oa]|con\s+el\s+coraz[oó]n\s+partido)\b/i, "heartbreak"],
  [/\b(arrech[oa]|emperrad[oa]|que\s+rabia|mal\s+genio|estoy\s+bravo|putead[oa]|con\s+rabia)\b/i, "angry"],
  [/\b(modo\s*bestia|modo\s*guerra|con\s+toda|pre\s*(entreno|workout)|al\s*100|al\s*cien|hiit|spinning|boxeo|marat[oó]n|crossfit)\b/i, "energy"],
  [/\b(fiest[oó]n|fiest[aá]n|bellak\w*|maleanteo|jolgorio|perrear|prenderla|a\s+bailar|todos\s+a\s+bailar|pista\s*de\s*baile)\b/i, "party"],
  [/\b(hora\s*dorada|atardeceres|tardes\s*de\s*verano|chiringuito|terraza|en\s*la\s*piscina|pool\s*party|alberca|asado|parrillada|bbq)\b/i, "sunset"],
  [/\b(ne[oó]n|after(\s*party)?|luces\s*de\s*la\s*ciudad|ciudad\s*de\s*noche)\b/i, "night"],
  [/\b(oto[nñ]al|autumn|tardes\s*grises)\b/i, "rainy"],
  [/\b(ando\s*(triste|bajonead[oa])|estoy\s*bajonead[oa]|achicopalad[oa]|aguitad[oa]|con\s*depre|bajonead[oa])\b/i, "sad"],
  [/\b(antiestr[eé]s|desestresante|spa|masajes?|relajaci[oó]n|descansar\s*la\s*mente)\b/i, "focus"],
  [/\b(tbt|jueves\s*de\s*tbt|de\s*mis\s*tiempos|cuando\s*estaba\s*joven|m[uú]sica\s*de\s*viejos|de\s*la\s*vieja\s*escuela|old\s*school|de\s*mi\s*[eé]poca)\b/i, "nostalgia"],
  [/\b(para\s*mi\s*(novia|novio|esposa|esposo|pareja)|aniversario|cursi|baladas?\s*de\s*amor|para\s*enamorar|dedicar\s*a)\b/i, "romantic"],
  [/\b(de\s*buen\s*humor|para\s*re[ií]r|divertida|buena\s*onda|buena\s*vibra|feelgood)\b/i, "happy"],
];

/** Sinónimos de géneros (expresiones coloquiales + subgéneros). */
const GENRE_SYNONYMS: [RegExp, string][] = [
  [/\b(rock\s+en\s+espa[nñ]ol|rock\s+latino|rock\s+hispano)\b/i, "rock"],
  [/\b(hip\s*hop|hiphop|rap\s+espa[nñ]ol|rap\s+latino|boom\s*bap)\b/i, "hip-hop"],
  [/\b(r\s*&\s*b|rnb|arnandbi|neo\s*soul|soul\s+moderno)\b/i, "rnb"],
  [/\b(lo\s*fi|lofi|lo-?fi\s+beats|beats\s+para\s+estudiar)\b/i, "lofi"],
  [/\b(k\s*-?\s*pop|kpop|m[uú]sica\s+coreana)\b/i, "kpop"],
  [/\b(m[uú]sica\s+cl[aá]sica|piano\s+cl[aá]sico|orquestal|sinf[oó]nic)\b/i, "clasica"],
  [/\b(reggaet[oó]n|reggueton|regget[oó]n|perreo)\b/i, "reggaeton"],
  [/\b(techno\s+mel[oó]dico|techno\s+berl[ií]n)\b/i, "techno"],
  [/\b(EDM|electronic\s+dance|dance\s+electr[oó]nic|electr[oó]nica\s+de\s+baile)\b/i, "electronica"],
  [/\b(m[uú]sica\s+regional|regional\s+mexicano|banda\s+sinaloense|m[uú]sica\s+de\s+banda)\b/i, "regional"],
  [/\b(cumbia\s+sonidera|cumbia\s+colombiana|cumbia\s+cl[aá]sica)\b/i, "cumbia"],
  [/\b(salsa\s+brava|salsa\s+dura|salsa\s+cl[aá]sica|salsa\s+rom[aá]ntica)\b/i, "salsa"],
  [/\b(dream\s*pop|indie\s*pop|indie\s*folk)\b/i, "indie"],
  [/\b(synth\s*wave|retro\s*wave|outrun|vaporwave)\b/i, "synthwave"],
  [/\b(afro\s*beats|afrobeat|afro\s*pop)\b/i, "afrobeats"],
  [/\b(boom\s*bap|rap\s*consciente|conscious\s*(rap|hip\s*hop)|flint\s*rap|detroit\s*rap)\b/i, "hip-hop"],
  [/\b(trap\s*argentino|trap\s*mexicano|rage\s*beats|festival\s*trap|hybrid\s*trap)\b/i, "trap"],
  [/\b(trap\s*latino|trapeo\s*latino)\b/i, "trap"],
  [/\b(neo\s*soul|nuevo\s*soul)\b/i, "rnb"],
  [/\b(motown|psychedelic\s*soul|soul\s*psicod[eé]lico)\b/i, "soul"],
  [/\b(p\s*funk|minneapolis\s*sound)\b/i, "funk"],
  [/\b(disco\s*house|filter\s*house|french\s*touch|jackin(\s*house)?|tech\s*house|chicago\s*house|latin\s*house)\b/i, "house"],
  [/\b(detroit\s*techno|hard\s*groove|schranz|raw\s*techno|deep\s*tech|hard\s*techno|melodic\s*house)\b/i, "techno"],
  [/\b(hard\s*trance|goa(\s*trance)?)\b/i, "trance"],
  [/\b(drift\s*phonk|house\s*phonk|phonk\s*brasile[nñ]o)\b/i, "phonk"],
  [/\b(uk\s*drill|brooklyn\s*drill|chicago\s*drill|nyc?\s*drill|spanish\s*drill|sample\s*drill)\b/i, "drill"],
  [/\b(brostep|melodic\s*dubstep|color\s*bass|chillstep)\b/i, "dubstep"],
  [/\b(bashment)\b/i, "dancehall"],
  [/\b(sonidera|cumbia\s*rebajada|tecnocumbia|cumbia\s*pop)\b/i, "cumbia"],
  [/\b(cumbia\s*amazonica)\b/i, "chicha"],
  [/\b(salsa\s*gorda|guaguanc[oó])\b/i, "salsa"],
  [/\b(merengue\s*mambo|mambo\s*de\s*merengue)\b/i, "merengue"],
  [/\b(bachata\s*sensual|bachata\s*urbana)\b/i, "bachata"],
  [/\b(bolero\s*ranchero)\b/i, "bolero"],
  [/\b(nueva\s*trova|canto\s*nuevo)\b/i, "trova"],
  [/\b(rumba\s*catalana)\b/i, "rumba flamenca"],
  [/\b(nuevo\s*flamenco)\b/i, "flamenco"],
  [/\b(pagode)\b/i, "samba"],
  [/\b(corridos\s*tumbados|corridos\s*b[eé]licos|corrido\s*b[eé]lico|b[eé]lico)\b/i, "corridos"],
  [/\b(ranchera|mariachi\s*ranchero)\b/i, "regional"],
  [/\b(duranguense)\b/i, "quebradita"],
  [/\b(tamborazo)\b/i, "banda"],
  [/\b(conjunto(\s*norte[nñ]o|\s*tejano)?)\b/i, "tejano"],
  [/\b(son\s*huasteco)\b/i, "huapango"],
  [/\b(balada\s*pop|balada\s*rock|baladas\s*inmortales)\b/i, "balada"],
  [/\b(pop\s*latino|electropop|dance\s*pop|teen\s*pop|bubblegum(\s*pop)?)\b/i, "pop"],
  [/\b(bedroom\s*pop|k\s*indie|twee(\s*pop)?|c86|baggy|madchester)\b/i, "indie"],
  [/\b(rock\s*urbano(\s*mexicano)?|heartland\s*rock)\b/i, "rock"],
  [/\b(speed\s*metal|nwobhm|nueva\s*ola\s*del\s*metal)\b/i, "metal"],
  [/\b(brutal\s*death(\s*metal)?)\b/i, "death metal"],
  [/\b(viking\s*metal|pagan\s*metal)\b/i, "folk metal"],
  [/\b(rap\s*metal)\b/i, "nu metal"],
  [/\b(trad\s*ska|2\s*tone|two\s*tone)\b/i, "ska"],
  [/\b(street\s*punk|crust(\s*punk)?|horror\s*punk|d\s*beat)\b/i, "punk"],
  [/\b(metallic\s*hardcore|tough\s*guy)\b/i, "hardcore"],
  [/\b(skramz|emoviolence)\b/i, "screamo"],
  [/\b(midwest\s*emo)\b/i, "emo"],
  [/\b(sadcore)\b/i, "slowcore"],
  [/\b(baroque\s*pop)\b/i, "chamber pop"],
  [/\b(art\s*rock)\b/i, "prog"],
  [/\b(hair\s*metal|sleaze(\s*rock)?|glam\s*rock)\b/i, "glam"],
  [/\b(psychobilly)\b/i, "rockabilly"],
  [/\b(outrun|retrowave|vaporwave|mallsoft)\b/i, "synthwave"],
  [/\b(future\s*funk)\b/i, "city pop"],
  [/\b(citypop)\b/i, "city pop"],
  [/\b(coldwave|minimal\s*wave|batcave)\b/i, "darkwave"],
  [/\b(post\s*punk)\b/i, "postpunk"],
  [/\b(dream\s*pop)\b/i, "dreampop"],
  [/\b(dance\s*punk)\b/i, "dance-punk"],
  [/\b(j\s*pop)\b/i, "jpop"],
  [/\b(c\s*pop)\b/i, "mandopop"],
  [/\b(k\s*rnb|korean\s*rnb)\b/i, "k-hiphop"],
  [/\b(k\s*hip\s*hop|khiphop)\b/i, "k-hiphop"],
  [/\b(hi\s*nrg)\b/i, "hi-nrg"],
  [/\b(alt\s*r\s*&\s*b)\b/i, "alt rnb"],
  [/\b(miami\s*freestyle|latin\s*freestyle)\b/i, "freestyle"],
  [/\b(hands\s*up|handz\s*up)\b/i, "eurodance"],
  [/\b(space\s*disco|cosmic\s*disco)\b/i, "italo disco"],
  [/\b(nu\s*disco)\b/i, "nu-disco"],
  [/\b(disco\s*edits)\b/i, "nu-disco"],
  [/\b(g\s*funk|gfun+k)\b/i, "g-funk"],
  [/\b(2\s*step)\b/i, "2step"],
  [/\b(speed\s*garage)\b/i, "uk garage"],
  [/\b(juke|juke\s*chicago)\b/i, "footwork"],
  [/\b(jersey(\s*club\s*sound)?)\b/i, "jersey club"],
  [/\b(snap(\s*music)?|snap\s*rap)\b/i, "crunk"],
  [/\b(booty\s*bass)\b/i, "miami bass"],
  [/\b(smooth\s*jazz)\b/i, "jazz"],
  [/\b(hard\s*bop)\b/i, "bebop"],
  [/\b(broken\s*beat|bruk)\b/i, "nu jazz"],
  [/\b(jazz\s*funk)\b/i, "jazz-funk"],
  [/\b(chillhop|study\s*beats|jazzhop)\b/i, "lofi"],
  [/\b(braindance)\b/i, "idm"],
  [/\b(digicore|bubblegum\s*bass|pc\s*music)\b/i, "hyperpop"],
  [/\b(nightcore)\b/i, "sped up"],
  [/\b(slowed\s*reverb)\b/i, "slowed"],
  [/\b(rawstyle|psystyle|euphoric\s*hardstyle)\b/i, "hardstyle"],
  [/\b(terrorcore|industrial\s*hardcore|crossbreed)\b/i, "gabber"],
  [/\b(noisecore)\b/i, "noise"],
  [/\b(dark\s*folk|martial\s*industrial)\b/i, "neofolk"],
  [/\b(numetal)\b/i, "nu metal"],
  [/\b(poppunk)\b/i, "pop punk"],
  [/\b(deathmetal)\b/i, "death metal"],
  [/\b(blackmetal)\b/i, "black metal"],
  [/\b(powermetal)\b/i, "power metal"],
  [/\b(techdeath)\b/i, "tech death"],
  [/\b(melodic\s*death(\s*metal)?)\b/i, "melodeath"],
  [/\b(newwave)\b/i, "new wave"],
  [/\b(rominimal|microhouse)\b/i, "minimal techno"],
  [/\b(acapella)\b/i, "a capella"],
  [/\b(caja\s*musical)\b/i, "music box"],
  [/\b(canci[oó]n\s*de\s*cuna|nanas\s*para\s*dormir)\b/i, "lullaby"],
  [/\b(navidad|christmas\s*en\s*espa[nñ]ol)\b/i, "christmas"],
  [/\b(hang\s*drum)\b/i, "handpan"],
  [/\b(anatolian\s*rock)\b/i, "turkish psych"],
  [/\b(filmi)\b/i, "bollywood"],
  [/\b(mor\s*lam)\b/i, "luk thung"],
  [/\b(baile\s*funk)\b/i, "funk carioca"],
  [/\b(lambada)\b/i, "zouk"],
  [/\b(ndombolo|rumba\s*congole[sn]a)\b/i, "soukous"],
  [/\b(semba)\b/i, "kizomba"],
  [/\b(dabka)\b/i, "dabke"],
  [/\b(mahraganat)\b/i, "shaabi"],
  [/\b(streetpop)\b/i, "afrobeats"],
  [/\b(reggae\s*en\s*espa[nñ]ol|roots\s*reggae)\b/i, "reggae"],
  [/\b(tuareg\s*rock)\b/i, "desert blues"],
  [/\b(worship|cristian[oa]s?|alabanzas?|adoraci[oó]n|m[uú]sica\s+de\s+iglesia)\b/i, "gospel"],
  [/\b(zarzuela)\b/i, "opera"],
  [/\b(bellak(eo)?|bellaqueo|maleanteo)\b/i, "reggaeton"],
  [/\b(son\s*montuno)\b/i, "son cubano"],
  [/\b(ethio\s*jazz)\b/i, "ethio-jazz"],
  [/\b(club\s*deconstruido)\b/i, "deconstructed club"],
  [/\b(metal\s*pirata)\b/i, "pirate metal"],
];

const REPLACE_PATTERNS = /\b(ahora|ahora s[ií]|mejor|c[aá]mbialo?|c[aá]mbiale?|ya no|en cambio|qu[ií]tale?|saca[l]?lo|reemplaza|switch|ahora ponme|ahora quiero|ahora dame|dale paso a)\b/i;
const APPEND_PATTERNS = /\b(agr[eé]gale?|s[uú]male?|a[nñ]adele?|incluye|tambi[eé]n|adem[aá]s de)\b/i;
const STRICT_PATTERNS = /\b(solo|solamente|nada m[aá]s que de|puro|puros?|exclusivamente|solo canciones de|solamente canciones de|solo temas de|que sea nada m[aá]s de)\b/i;

/** Tope razonable de una petición por duración: 12 horas. */
export const MAX_DURATION_MINUTES = 12 * 60;

const DURATION_WORD_HOURS: Record<string, number> = {
  una: 1, un: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6,
  siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12,
};

/**
 * Extrae una DURACIÓN pedida en minutos de lenguaje natural (null si no hay).
 *   "pon 2 horas de canciones de…"      -> 120
 *   "dame una hora y media de rock"     -> 90
 *   "ponme media hora de salsa"         -> 30
 *   "un cuarto de hora de piano"        -> 15
 *   "90 minutos de reguetón"            -> 90
 *   "un par de horas"                   -> 120
 */
export function extractDurationMinutes(prompt: string): number | null {
  const t = prompt.toLowerCase();

  // Dígitos: «3 horas», «2h», «1 hr y media», «2 horas y cuarto»
  const digitHours = t.match(/(?<![\wáéíóúñü])(\d{1,2})\s*(?:horas?|hrs?|h)\b(?:\s+y\s+(media|cuarto))?/);
  if (digitHours) {
    const hours = Number(digitHours[1]);
    if (hours >= 1) {
      const extra = digitHours[2] === "media" ? 30 : digitHours[2] === "cuarto" ? 15 : 0;
      return Math.min(MAX_DURATION_MINUTES, hours * 60 + extra);
    }
  }

  // Palabras: «dos horas», «una hora y media»
  const wordHours = t.match(/\b(un[ao]?|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce)\s+(?:horas?|hrs?)\b(?:\s+y\s+(media|cuarto))?/);
  if (wordHours) {
    const hours = DURATION_WORD_HOURS[wordHours[1]];
    if (hours) {
      const extra = wordHours[2] === "media" ? 30 : wordHours[2] === "cuarto" ? 15 : 0;
      return Math.min(MAX_DURATION_MINUTES, hours * 60 + extra);
    }
  }

  if (/\bmedia\s+hora\b/.test(t)) return 30;
  if (/\bhora\s+y\s+media\b/.test(t)) return 90;
  if (/\bun\s+cuarto\s+de\s+hora\b/.test(t)) return 15;
  if (/\bpar\s+de\s+horas\b/.test(t)) return 120;

  // Minutos explícitos: «90 minutos», «45 min»
  const digitMinutes = t.match(/(?<![\wáéíóúñü])(\d{1,3})\s*(?:minutos?|mins?)\b/);
  if (digitMinutes) {
    const minutes = Number(digitMinutes[1]);
    if (minutes >= 5) return Math.min(MAX_DURATION_MINUTES, minutes);
  }
  const wordMinutes = t.match(/\b(veinte|treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa|cien|ciento\s+y\s+veinte)\s+minutos\b/);
  if (wordMinutes) {
    const WORD_MIN: Record<string, number> = { veinte: 20, treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90, cien: 100, "ciento y veinte": 120 };
    const minutes = WORD_MIN[wordMinutes[1].replace(/\s+/g, " ")];
    if (minutes) return minutes;
  }
  return null;
}

/** Canciones aproximadas que caben en una duración (promedio ~4 min por canción). */
export function tracksForDurationMinutes(minutes: number): number {
  return Math.max(1, Math.ceil(minutes / 4));
}

/** Quita la frase de duración del texto para seguir reconociendo artistas alrededor. */
function stripDurationPhrase(text: string): string {
  return text
    .replace(/(?<=^|\s)(\d{1,2})\s*(?:horas?|hrs?|h)\b(?:\s+y\s+(?:media|cuarto))?/gi, " ")
    .replace(/\b(?:un[ao]?|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce)\s+(?:horas?|hrs?)\b(?:\s+y\s+(?:media|cuarto))?/gi, " ")
    .replace(/\bmedia\s+hora\b/gi, " ")
    .replace(/\bhora\s+y\s+media\b/gi, " ")
    .replace(/\bun\s+cuarto\s+de\s+hora\b/gi, " ")
    .replace(/\bpar\s+de\s+horas\b/gi, " ")
    .replace(/(?<=^|\s)\d{1,3}\s*(?:minutos?|mins?)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Extrae la CANTIDAD de canciones pedida en lenguaje natural.
 *   "dame 100 canciones de rock"              -> 100
 *   "ponme 50 temas de bad bunny"             -> 50
 *   "dame 3 canciones de morat"               -> 3
 *   "ponme una de bad bunny"                  -> 1
 *   "dame muchas canciones de rock"           -> 60
 *   "pon 2 horas de canciones de x y z"       -> 30 (≈4 min por canción)
 *   "dame canciones de rock"                  -> null (cada intención usa su defecto)
 */
export function extractQuantity(prompt: string): number | null {
  const t = prompt.toLowerCase();

  // Duraciones («pon X horas de…»): la cifra es tiempo, no número de canciones.
  const durationMinutes = extractDurationMinutes(prompt);
  if (durationMinutes != null) {
    return Math.min(MAX_QUANTITY, tracksForDurationMinutes(durationMinutes));
  }

  // «un/una (canción|tema|rola) de X» -> 1 («ponme una de bad bunny»)
  if (/\bun[ao]?\s+(canci[oó]n|tema|rola|pista|track)?\s*de\b/.test(t)) {
    // ... salvo que sea otra figura («una mezcla de», «una sesión de»…)
    if (!/\b(mezcla|sesi[oó]n|selecci[oó]n|combinaci[oó]n|lista|playlist|ronda)\b/.test(t)) {
      return 1;
    }
  }

  // Números escritos en dígitos (1..200; los años de 4 cifras no cuentan).
  // Se ignoran los que forman parte del nombre de un artista («blink 182», «u2»…).
  const digitMatches = t.matchAll(/(?<![\wáéíóúñü])(\d{1,3})\b/g);
  for (const dm of digitMatches) {
    const before = t.slice(Math.max(0, (dm.index ?? 0) - 14), dm.index ?? 0);
    const withPrev = `${before.split(/\s+/).slice(-2).join(" ")} ${dm[1]}`.trim().toLowerCase();
    if (ARTIST_NICKNAMES[withPrev] !== undefined) continue;
    const n = Number(dm[1]);
    if (Number.isFinite(n) && n >= 1) return Math.min(MAX_QUANTITY, Math.max(1, n));
  }

  // Números escritos en palabras
  const WORD_NUMBERS: [RegExp, number][] = [
    [/\bdos\b/, 2],
    [/\btres\b/, 3],
    [/\bcuatro\b/, 4],
    [/\bcinco\b/, 5],
    [/\bseis\b/, 6],
    [/\bsiete\b/, 7],
    [/\bocho\b/, 8],
    [/\bnueve\b/, 9],
    [/\bdiez\b/, 10],
    [/\bonce\b/, 11],
    [/\bdoce\b/, 12],
    [/\btrece\b/, 13],
    [/\bcatorce\b/, 14],
    [/\bquince\b/, 15],
    [/\bdiecis[eé]is\b/, 16],
    [/\bdiecisiete\b/, 17],
    [/\bdieciocho\b/, 18],
    [/\bdiecinueve\b/, 19],
    [/\bveinte\b/, 20],
    [/\btreinta\b/, 30],
    [/\bcuarenta\b/, 40],
    [/\bcincuenta\b/, 50],
    [/\bsesenta\b/, 60],
    [/\bsetenta\b/, 70],
    [/\bochenta\b/, 80],
    [/\bnoventa\b/, 90],
    [/\bcien\b|\bciento\b/, 100],
    [/\bdocena\b/, 12],
    [/\bdoscient[oa]s\b/, 200],
  ];
  for (const [pattern, n] of WORD_NUMBERS) {
    if (pattern.test(t)) return Math.min(MAX_QUANTITY, n);
  }

  // «un par» son dos canciones
  if (/\bun\s+par\b/.test(t)) return 2;

  // «dame un vallenato / una balada» (singular + género/mood/canción) -> 1.
  // «para una fiesta», «en una reunión»: es la ocasión, no una sola canción.
  const singular = t.match(/(?<!\b(?:para|en|por|de)\s)\bun[ao]?\s+([a-záéíóúñü]+)/);
  if (singular) {
    const w = singular[1].toLowerCase();
    if (!/^(mezcla|sesi[oó]n|selecci[oó]n|combinaci[oó]n|lista|playlist|ronda|mix|poco|par|resto|rato|vez|idea)$/.test(w)) {
      if (
        /^(canci[oó]n|canciones|tema|temas|rola|rolas|pista|pistas|track|tracks)$/.test(w) ||
        detectGenres(w).length > 0 ||
        detectMoods(w).length > 0
      ) {
        return 1;
      }
    }
  }

  // Expresiones de "muchas / un buen rato / toda la tarde"
  if (/\b(muchas|much[ií]simas|un\s+buen\s+rato|toda\s+la\s+tarde|toda\s+la\s+noche|un\s+mont[oó]n|varias\s+horas)\b/.test(t)) {
    return 60;
  }
  if (/\b(unas\s+cuantas|algunas|unos\s+temas|unas\s+canciones)\b/.test(t)) {
    return 8;
  }

  return null;
}

/* ----------------- Sesiones por DURACIÓN («30 horas de X, Y, Z») ---------- */

/** Decenas escritas en palabras: «treinta horas». */
const HOURS_TENS: Record<string, number> = {
  treinta: 30,
  cuarenta: 40,
  cincuenta: 50,
  sesenta: 60,
  setenta: 70,
  ochenta: 80,
  noventa: 90,
};

/** Unidades/decenas simples escritas en palabras: «dos horas», «veinte horas». */
const HOURS_WORD_NUMBERS: Record<string, number> = {
  un: 1,
  uno: 1,
  una: 1,
  dos: 2,
  tres: 3,
  cuatro: 4,
  cinco: 5,
  seis: 6,
  siete: 7,
  ocho: 8,
  nueve: 9,
  diez: 10,
  once: 11,
  doce: 12,
  trece: 13,
  catorce: 14,
  quince: 15,
  dieciseis: 16,
  diecisiete: 17,
  dieciocho: 18,
  diecinueve: 19,
  veinte: 20,
  veintiuno: 21,
  veintidos: 22,
  veintitres: 23,
  veinticuatro: 24,
  veinticinco: 25,
  veintiseis: 26,
  veintisiete: 27,
  veintiocho: 28,
  veintinueve: 29,
};

function deaccent(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Convierte una cantidad escrita en palabras («cuarenta y ocho») a número. */
function hourWordValue(raw: string): number | null {
  const clean = deaccent(raw);
  if (clean === "media" || clean === "medio") return 0.5;
  if (clean === "cien" || clean === "ciento") return 100;
  if (clean === "doscientas" || clean === "doscientos") return 200;

  const compound = clean.match(/^([a-z]+)\s+y\s+([a-z]+)$/);
  if (compound) {
    const tens = HOURS_TENS[compound[1]];
    const unit = HOURS_WORD_NUMBERS[compound[2]];
    // «treinta y dos», «cuarenta y ocho» (la unidad nunca llega a diez).
    if (tens !== undefined && unit !== undefined && unit < 10) return tens + unit;
  }

  if (HOURS_TENS[clean] !== undefined) return HOURS_TENS[clean];
  if (HOURS_WORD_NUMBERS[clean] !== undefined) return HOURS_WORD_NUMBERS[clean];
  return null;
}

/** Convierte la cifra capturada («2», «2,5», «treinta», «cuarenta y ocho») a horas. */
function parseHourAmount(raw: string): number | null {
  const clean = raw.trim();
  const digits = clean.match(/^(\d{1,3})(?:[.,](\d{1,2}))?$/);
  if (digits) {
    const whole = Number(digits[1]);
    const fraction = digits[2] ? Number(`0.${digits[2]}`) : 0;
    return whole + fraction;
  }
  return hourWordValue(clean);
}

const HOURS_AMOUNT_SRC = [
  "\\d{1,3}(?:[.,]\\d{1,2})?",
  "veinti\\w+",
  "(?:treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa)(?:\\s+y\\s+(?:un[oa]?|dos|tres|cuatro|cinco|seis|siete|ocho|nueve))?",
  "cien|ciento|doscient[oa]s",
  "media|medio",
  "un[oa]?|dieci\\w+|once|doce|trece|catorce|quince|veinte|dos|tres|cuatro|cinco|seis|siete|ocho|nueve",
].join("|");

/** Cifra + unidad de duración: «30 horas», «48h», «2,5 hrs», «una horita». */
const HOURS_PATTERN = new RegExp(
  `(?<![\\wáéíóúñü])(?<amount>${HOURS_AMOUNT_SRC})(?<unitSep>\\s*)(?<unit>horas?|horitas?|hrs?|hs|h)(?![\\wáéíóúñü])`,
  "i",
);

export interface HoursRequest {
  /** Horas pedidas (2.5 = «dos horas y media»). */
  hours: number;
  /** Texto literal reconocido («30 horas y media»). */
  matched: string;
  /** Petición sin la duración: de aquí salen artistas, géneros y moods. */
  rest: string;
  /** Lo que venía justo después de la duración (para validar el «de …»). */
  tail: string;
}

/**
 * Reconoce una sesión por DURACIÓN en lenguaje natural.
 *   «pon 30 horas de bad bunny, feid y karol g» -> 30
 *   «arma 48 h de rock»                         -> 48
 *   «dame hora y media de morat»                -> 1.5
 *   «pon 2 horas y 20 minutos de feid»          -> 2.33
 *   «pon 36 horas de artistas como queen»       -> 36
 */
export function extractHoursRequest(prompt: string): HoursRequest | null {
  const match = HOURS_PATTERN.exec(prompt);
  if (!match || match.index === undefined) {
    // «hora y media de morat», «media hora de feid» sin cifra delante.
    const bare = prompt.match(/(?<![\wáéíóúñü])(medi[oa]\s+)?(hora|horita)\s*(?:y\s*(media|medio|cuarto))?(?![\wáéíóúñü])/i);
    if (!bare || bare.index === undefined) return null;
    const halfStart = Boolean(bare[1]);
    const fraction = bare[3] ? (/cuarto/i.test(bare[3]) ? 0.25 : 0.5) : 0;
    const end = bare.index + bare[0].length;
    return {
      hours: halfStart ? 0.5 : Math.round((1 + fraction) * 100) / 100,
      matched: bare[0],
      rest: `${prompt.slice(0, bare.index)} ${prompt.slice(end)}`.replace(/\s+/g, " ").trim(),
      tail: prompt.slice(end),
    };
  }
  const amount = parseHourAmount(match.groups?.amount ?? match[1] ?? "");
  if (amount === null || amount <= 0) return null;

  let hours = amount;
  let end = match.index + match[0].length;

  // Sufijos de fracción: «2 horas y media», «1 hora y cuarto», «3 h y 20 minutos».
  const extra = prompt.slice(end).match(/^\s*(?:y\s*(media|medio|cuarto)|y\s*(\d{1,3})\s*min(?:utos?)?)/i);
  if (extra) {
    if (extra[2]) hours += Number(extra[2]) / 60;
    else if (extra[1]) hours += /cuarto/i.test(extra[1]) ? 0.25 : 0.5;
    end += extra[0].length;
  }

  const rest = `${prompt.slice(0, match.index)} ${prompt.slice(end)}`.replace(/\s+/g, " ").trim();
  return {
    hours: Math.round(hours * 100) / 100,
    matched: prompt.slice(match.index, end),
    rest,
    tail: prompt.slice(end),
  };
}

/** Verbos con los que arranca una petición de música («pon 20 horas de…»). */
const HOURS_PLAY_LEAD =
  /^(?:hola|hey|oye|buenas|por\s+favor|livi|dj|dame|pon|ponme|ponte|quiero|toca|suena|su[eé]name|echa|[eé]chame|coloca|col[oó]came|reproduce|reprod[uú]ceme|arma|arm[aá]me|hazme|h[aá]zme|prepara|prep[aá]rame|crea|cr[eé]ame|necesito|busca|sirve|s[aá]came)\b/i;

/**
 * ¿La petición pide CREAR una lista/playlist? («crea una lista de 30 horas de X»)
 * En ese caso la sesión larga se guarda en la biblioteca de ONDA además de sonar.
 */
export function mentionsPlaylistCreation(text: string): boolean {
  return PLAYLIST_REFERENCE_PATTERNS.test(text) && PLAYLIST_CREATE_VERBS.test(text);
}

/**
 * Quita etiquetas que acompañan a los nombres («… de artistas como bad bunny»,
 * «… de la discografía de feid») para que extractArtists no las tome como nombres.
 */
export function stripArtistLabels(text: string): string {
  return text
    .replace(/\b(?:artistas?|bandas?|grupos?|cantantes?|int[eé]rpretes?|djs?)\s+(?:como|tipo|preferid[oa]s?|favorit[oa]s?)\b/gi, " ")
    .replace(/\b(?:la\s+|su\s+)?discograf[ií]a\s+(?:de|del)\b/gi, " ")
    .replace(/\b(?:toda\s+la\s+|su\s+)?discograf[ií]a\b/gi, " ")
    .replace(/\s+(?:artistas?|bandas?|grupos?|cantantes?|int[eé]rpretes?)\s*$/i, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Normaliza un nombre de artista a su forma canónica en Spotify. */
export function canonicalArtist(raw: string): string {
  const clean = raw
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return ARTIST_NICKNAMES[clean] ?? raw.trim();
}

/** Similitud Levenshtein normalizada (0..1) para tolerar errores tipográficos. */
function levenshteinRatio(a: string, b: string): number {
  if (a === b) return 1;
  if (Math.abs(a.length - b.length) > Math.max(a.length, b.length) * 0.45) return 0;
  const prev = new Array(b.length + 1).fill(0).map((_, i) => i);
  const curr = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return 1 - prev[b.length] / Math.max(a.length, b.length);
}

/** Detecta sentimientos/ambientes con diccionario de sinónimos + coincidencia difusa. */
export function detectMoods(text: string): MoodKey[] {
  const found: MoodKey[] = [];
  const seen = new Set<string>();

  // 1) Coincidencia exacta por patrón regex
  for (const mood of MOODS) {
    if (mood.patterns.test(text)) {
      seen.add(mood.key);
      found.push(mood.key);
    }
  }

  // 2) Sinónimos coloquiales
  for (const [pattern, key] of MOOD_SYNONYMS) {
    if (pattern.test(text) && !seen.has(key)) {
      seen.add(key);
      found.push(key);
    }
  }

  // 3) Coincidencia difusa por palabra (tolera errores tipográficos: "trsite" -> "triste")
  if (found.length === 0) {
    const words = text.toLowerCase().split(/[^a-záéíóúñü]+/).filter((w) => w.length > 4);
    for (const mood of MOODS) {
      const keywords = mood.patterns.source
        .split(/\\b|\||\(|\)/)
        .map((k) => k.replace(/\\/g, "").trim())
        .filter((k) => k.length > 4);
      for (const kw of keywords) {
        for (const word of words) {
          if (levenshteinRatio(word, kw) > 0.82 && !seen.has(mood.key)) {
            seen.add(mood.key);
            found.push(mood.key);
            break;
          }
        }
        if (seen.has(mood.key)) break;
      }
    }
  }

  return found.slice(0, 3);
}

function stripAccents(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

/** Detecta géneros musicales con diccionario de sinónimos + coincidencia difusa. */
export function detectGenres(text: string): string[] {
  // Comparación sin tildes: «sierreño»/«acústico» matchean sus claves.
  const t = ` ${stripAccents(text)} `;
  const found: string[] = [];
  const seen = new Set<string>();

  // 1) Géneros multi-palabra (los más específicos primero)
  const multiWordGenres = Object.keys(GENRE_MAP).filter((g) => g.includes(" ") || g.includes("-"));
  for (const genre of multiWordGenres) {
    if (t.includes(` ${genre} `) || t.includes(` ${genre},`) || t.includes(`${genre} `)) {
      if (!seen.has(genre)) {
        seen.add(genre);
        found.push(genre);
      }
    }
  }

  // 2) Sinónimos de géneros (subgéneros y expresiones coloquiales)
  for (const [pattern, genre] of GENRE_SYNONYMS) {
    if (pattern.test(t) && !seen.has(genre)) {
      seen.add(genre);
      found.push(genre);
    }
  }

  // 3) Géneros de una palabra con límite de palabra exacto
  const words = t.split(/[^a-z0-9\u00c0-\u024f-]+/).filter(Boolean);
  const singleWordGenres = Object.keys(GENRE_MAP).filter(
    (g) => !g.includes(" ") && !g.includes("-") && !seen.has(g),
  );
  for (const genre of singleWordGenres) {
    const genreWords = genre.split(/[^a-z0-9\u00c0-\u024f-]+/).filter(Boolean);
    const matches = genreWords.length > 0 && genreWords.every((w) => words.includes(w));
    if (matches && !seen.has(genre)) {
      seen.add(genre);
      found.push(genre);
    }
  }

  // 4) Coincidencia difusa si no hay nada (tolera "reguetton", "rok", "jaez"…)
  if (found.length === 0) {
    for (const genre of Object.keys(GENRE_MAP)) {
      const ratio = levenshteinRatio(text.trim(), genre);
      if (ratio > 0.8 && !seen.has(genre)) {
        seen.add(genre);
        found.push(genre);
        break;
      }
      const words = text.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 4);
      for (const w of words) {
        if (levenshteinRatio(w, genre) > 0.85 && !seen.has(genre)) {
          seen.add(genre);
          found.push(genre);
          break;
        }
      }
    }
  }

  // Si un género contiene a otro («salsa choke» ⊃ «salsa»), quedarse con el largo.
  const deduped = found.filter((g) => !found.some((h) => h !== g && h.includes(g)));

  return deduped.slice(0, 3);
}

/** Detecta operadores de reemplazo / agregación / exclusividad / recomendación. */
export function detectOperators(text: string): DjOperators {
  return {
    replace: REPLACE_PATTERNS.test(text) && !APPEND_PATTERNS.test(text),
    append: APPEND_PATTERNS.test(text),
    strictOnly:
      STRICT_PATTERNS.test(text) ||
      /\bsolo\s+(canciones|temas|m[uú]sica|pistas)\s+de\b/i.test(text) ||
      /^(solo|solamente|puro|puros)\s+\S+/i.test(text.trim()),
    discover: /\b(recomi[eé]ndame|recomienda|desc[uú]breme|descubre|sorpr[eé]ndeme)\b/i.test(text),
  };
}

function looksLikeArtist(text: string): boolean {
  const t = text.trim().toLowerCase();
  if (!t || t.length < 2 || t.length > 40) return false;
  if (t.split(/\s+/).length > 4) return false;
  // Alias exactos («de la ghetto») ganan antes que el filtro de ruido:
  // contienen palabras vetadas («de») pero son artista seguro.
  if (ARTIST_NICKNAMES[t.replace(/\s+/g, " ")] !== undefined) return true;

  const notArtist =
    /\b(pon|ponme|dame|quiero|busca|m[uú]sica|canciones|temas|genero|g[eé]nero|sentimiento|vibra|ambiente|triste|feliz|alegre|energ|gym|fiesta|amor|d[ií]a|noche|lluvia|para|con|de|sean?|ahora|mejor|cambialo|agrega|tambien|adem[aá]s|solo|puro)\b/;
  if (notArtist.test(t)) return false;

  const hasUppercase = /^[A-ZÁÉÍÓÚÑ]/.test(text.trim());
  const isKnownAlias = ARTIST_NICKNAMES[t.replace(/\s+/g, " ")] !== undefined;

  if (detectGenres(text).length > 0) return false;
  if (detectMoods(text).length > 0) return false;

  return hasUppercase || isKnownAlias;
}

/**
 * Extrae artistas de un texto libre en español.
 * Soporta separadores: "y", ",", "con", "+", "junto a", "mezcla A con B", "entre A, B y C".
 */
const PLAY_LEAD = /^(?:(?:hola|oye|livi|dj|pon|ponme|dame|quiero(?:\s+escuchar)?|toca|reproduce|busca|arma|hazme|prepara|necesito)\s+)+/i;
const NOT_A_TARGET = /^(?:nada|esto|esta|eso|esa|aqu[ií]|ahora|m[aá]s|la\s+canci[oó]n|esta\s+canci[oó]n|la\s+m[uú]sica)$/i;

/**
 * Lo que el usuario NO quiere: «quita las canciones de Bad Bunny», «no me pongas a Maluma»,
 * «ya no quiero reggaetón», «sin reggaetón», «algo que no sea reggaetón». Antes se entendía al
 * revés y sonaba justo lo que no querían.
 */
export function detectExclusion(text: string): Extract<DjIntent, { kind: "exclude" }> | null {
  const clean = text.replace(PLAY_LEAD, "").trim();
  const match =
    clean.match(/^(?:qu[ií]ta(?:me|le)?|saca(?:me)?|s[aá]came|elimina|borra|fuera)\s+(?:todas?\s+)?(?:las\s+canciones\s+de|los\s+temas\s+de|lo\s+de|las\s+de|los\s+de|a|al)?\s*(.+?)(?:\s+de\s+(?:la|mi)\s+(?:cola|lista|sesi[oó]n))?$/i) ??
    clean.match(/^(?:no\s+(?:me\s+)?(?:pongas|pongan|pon|metas|toques)|ya\s+no\s+(?:quiero|pongas)|no\s+quiero(?:\s+escuchar|\s+o[ií]r)?|nada\s+de|cero)\s+(?:m[aá]s\s+)?(?:canciones\s+de\s+|temas\s+de\s+|a\s+|al\s+|de\s+)?(.+)$/i) ??
    clean.match(/^(?:(?:algo|m[uú]sica|canciones|lo\s+que\s+sea)\s+)?(?:que\s+no\s+sean?|sin|excepto|menos|todo\s+menos)\s+(?:de\s+|a\s+)?(.+)$/i);
  if (!match) return null;
  const target = match[1].replace(/\s+(?:por\s+favor|porfa|gracias)$/i, "").trim();
  if (!target || NOT_A_TARGET.test(target) || VIBE_WORDS.test(target)) return null;
  // «sin letra»/«sin voz» no excluyen a nadie: piden música instrumental (lo decide el resto).
  if (/^(?:letra|voz|voces|palabras|cantar)\b/i.test(target)) return null;
  const genres = detectGenres(target);
  if (genres.length) return { kind: "exclude", artists: [], genres };
  const artists = extractArtists(target).filter((name) => name.length >= 2 && !NOT_A_TARGET.test(name));
  if (!artists.length) return null;
  return { kind: "exclude", artists: artists.map((name) => canonicalArtist(name)), genres: [] };
}

const DURATION_WORDS = "(?:\\d+(?:[.,]\\d+)?|una?|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|doce|veinticuatro|media)";
const TRAILING_DURATION = new RegExp(`^(.+?)\\s+(?:de|por|para|durante|que\\s+dure(?:n)?)\\s+(${DURATION_WORDS}\\s*(?:horas?|horitas?|hrs?|h)(?:\\s+y\\s+(?:media|medio|cuarto))?)$`, "i");

/**
 * Lleva las formas largas de pedir a la que el DJ entiende:
 * «ayúdame a crear una cola de canciones de Martin Garrix de 2 horas» -> «2 horas de canciones de Martin Garrix».
 * Antes se buscaba una canción llamada «Ayúdame a crear una cola…» y entraban artistas al azar.
 */
export function normalizeDjPhrasing(raw: string): string {
  let text = raw
    .replace(/^(?:(?:oye|hola|livi|dj)[,\s]+)*/i, "")
    .replace(/^(?:(?:me\s+)?ay[uú]d(?:a|as|ar[ií]as)(?:me)?\s+a|(?:me\s+)?(?:puedes|podr[ií]as)|quiero\s+que\s+(?:me\s+)?|necesito\s+que\s+(?:me\s+)?)\s*/i, "")
    .trim();
  // «crear una cola/sesión/selección de…»: es pedir música (las listas y playlists se guardan, siguen su camino).
  text = text.replace(/^(?:crear|crea|cr[eé]ame|armar|arma|arm[aá]me|hacer|haz|hazme|h[aá]zme|preparar|prepara|prep[aá]rame|montar|monta|m[oó]ntame|poner|pon|ponme|dame|quiero)\s+(?:una?\s+|mi\s+)?(?:nueva\s+)?(?:cola|sesi[oó]n|selecci[oó]n|tanda|ronda)(?:\s+de\s+(?:m[uú]sica|reproducci[oó]n))?(?:\s+(?:de|con))?\s+/i, "pon ");
  text = text.replace(/^(?:poner|ponerme|reproducir|tocar|sonar)\s+/i, "pon ");
  // Las listas y playlists tienen su propio intérprete: no se tocan.
  if (/\b(?:playlist|lista|listado)\b/i.test(text)) return text.replace(/\s+/g, " ").trim();
  text = text.replace(/\b(?:con|que\s+tenga)\s+(canciones|temas|m[uú]sica)\s+de\b/gi, "$1 de");
  // «… de 2 horas», «… por 2 horas», «… para 2 horas»: la duración va delante.
  const lead = text.match(/^(pon|ponme|dame|quiero|toca|reproduce|necesito)\s+/i);
  const body = lead ? text.slice(lead[0].length) : text;
  const trailing = /^(?:la|el|esta|esa)\s+(?:canci[oó]n|tema|pista|mezcla)\b/i.test(body) ? null : body.match(TRAILING_DURATION);
  if (trailing) text = `${lead ? lead[1] + " " : ""}${trailing[2]} de ${trailing[1]}`;
  // «una cola de 2 horas de X» -> «2 horas de X».
  text = text.replace(/\b(?:una?\s+)?(?:cola|sesi[oó]n|selecci[oó]n)\s+de\s+(?=\d|una?\s+hora|dos\s|tres\s|media\s)/i, "");
  return text.replace(/\s+/g, " ").trim();
}

/** Sin una sesión que ajustar, «algo más movido» es pedir ese ánimo directamente. */
export function refineWithoutSession(intent: Extract<DjIntent, { kind: "refine" }>): DjIntent {
  const operators: DjOperators = { replace: false, append: false, strictOnly: false, discover: false };
  switch (intent.refinement) {
    case "calmer": return { kind: "mood", mood: "focus", operators, quantity: DEFAULT_QUANTITY };
    case "upbeat": return { kind: "mood", mood: "energy", operators, quantity: DEFAULT_QUANTITY };
    case "older": return { kind: "mood", mood: "nostalgia", operators, quantity: DEFAULT_QUANTITY };
    case "recent": return { kind: "charts", quantity: 30 };
    case "new": return { kind: "discover", quantity: DEFAULT_QUANTITY };
  }
}

/** «algo más movido», «otra más tranquila», «más viejitas», «algo más nuevo». */
export function detectRefine(text: string): Extract<DjIntent, { kind: "refine" }> | null {
  const clean = text.replace(PLAY_LEAD, "").trim();
  const match = clean.match(/^(?:(?:algo|otra|otras|una|unas|canciones|m[uú]sica|temas|y)\s+)*(m[aá]s|menos)\s+([a-záéíóúñ]+)(?:\s+(?:por\s+favor|porfa))?$/i);
  if (!match) return null;
  const less = /^menos$/i.test(match[1]);
  const word = stripAccents(match[2].toLowerCase());
  const calm = /^(tranquil|suave|lent|relaj|calm|chill|despacio|baj)/.test(word);
  const lively = /^(movid|rapid|alegr|bailab|energ|fuert|prendid|arrib|fiester|animad|intens)/.test(word);
  if (calm || lively) return { kind: "refine", refinement: calm !== less ? "calmer" : "upbeat" };
  if (/^(viej|antigu|clasic|ochenter|noventer|retro)/.test(word)) return { kind: "refine", refinement: less ? "recent" : "older" };
  if (/^(nuev|reciente|actual|modern)/.test(word)) return { kind: "refine", refinement: less ? "older" : "recent" };
  if (/^(desconocid|rar|diferent|distint)/.test(word) && !less) return { kind: "refine", refinement: "new" };
  return null;
}

/** «lo que escuché ayer», «lo que escuchaba la semana pasada», «lo de esta mañana». */
export function detectHistory(text: string): Extract<DjIntent, { kind: "history" }> | null {
  if (!/\b(lo\s+que\s+(?:escuch[eé]|escuchaba|estaba\s+escuchando|o[ií]a|son[oó])|mis\s+[uú]ltimas\s+(?:canciones|escuchas)|lo\s+[uú]ltimo\s+que\s+escuch[eé]|mi\s+historial)(?![\wáéíóúñ])/i.test(text)) return null;
  if (/\bayer\b/i.test(text)) return { kind: "history", range: "yesterday" };
  if (/\b(hoy|esta\s+(?:ma[nñ]ana|tarde|noche))\b/i.test(text)) return { kind: "history", range: "today" };
  if (/\b(semana|estos\s+d[ií]as)\b/i.test(text)) return { kind: "history", range: "week" };
  return { kind: "history", range: "recent" };
}

/** «música de la película Encanto», «el soundtrack de Interstellar», «canciones del anime Naruto». */
export function detectSoundtrack(text: string): string | null {
  const match = text.match(/\b(?:de\s+la\s+(?:pel[ií]cula|peli|serie|telenovela)|del\s+(?:anime|videojuego|juego|musical|show)|(?:el\s+)?(?:soundtrack|banda\s+sonora|ost)\s+de)\s+(.+)$/i);
  const title = match?.[1]?.replace(/["«»“”]/g, "").trim();
  return title && title.length >= 2 ? title.slice(0, 60) : null;
}

/** Ánimo con el que suena mejor cada momento o actividad, para mezclarlo con un artista. */
const CONTEXT_MOOD: Record<ContextKey, MoodKey> = {
  morning: "happy", afternoon: "happy", evening: "sunset", dawn: "night", workout: "energy", study: "focus",
  work: "focus", sleep: "night", drive: "energy", cook: "happy", clean: "energy", weekend: "party", kids: "happy", meditate: "focus",
};

/** Palabras que describen cómo suena, no quién canta: no pueden ser el nombre del artista. */
const VIBE_WORDS = /\b(tranquil[oa]s?|suaves?|lent[oa]s?|movid[oa]s?|bailables?|r[aá]pid[oa]s?|relajad[oa]s?|relajante|calmad[oa]s?|chill|alegres?|tristes?|rom[aá]ntic[oa]s?|fuertes?|duras?|viej[oa]s?|nuev[oa]s?|cl[aá]sic[oa]s?|ac[uú]stic[oa]s?)\b/i;

/**
 * Artista con un momento o ánimo: «Bad Bunny para el gym», «Karol G para cocinar»,
 * «algo como Feid pero más tranquilo». Devuelve el artista y el ánimo, o null si lo que va antes
 * del «para» / «pero» no es un nombre (por ejemplo, «música para estudiar»).
 */
export function detectArtistWithVibe(text: string): { artists: string[]; moods: MoodKey[] } | null {
  const like = text.match(/\b(?:algo|m[uú]sica|canciones)\s+(?:como|parecid[oa]s?\s+a|tipo|estilo)\s+(.+?)\s+pero\s+(.+)$/i);
  const forContext = like ? null : text.match(/^(.+?)\s+para\s+(.+)$/i);
  const match = like ?? forContext;
  if (!match) return null;
  const who = match[1];
  const vibe = match[2];
  if (VIBE_WORDS.test(who) || detectMoods(who).length || detectGenres(who).length || detectContext(who)) return null;
  const artists = extractArtists(who).filter((name) => name.length >= 2 && !VIBE_WORDS.test(name));
  if (!artists.length || artists.length > 3) return null;
  let moods = detectMoods(vibe);
  if (!moods.length) {
    const context = detectContext(`para ${vibe}`);
    if (context) moods = [CONTEXT_MOOD[context]];
  }
  if (!moods.length && /\b(tranquil|suave|lent|relaj|calm|chill)/i.test(vibe)) moods = ["focus"];
  if (!moods.length && /\b(movid|bailable|r[aá]pid|fuert|energ)/i.test(vibe)) moods = ["energy"];
  if (!moods.length) return null;
  return { artists, moods: moods.slice(0, 2) };
}

export function extractArtists(text: string): string[] {
  let t = text;

  // Cortar coletillas que no son parte del nombre («Bad Bunny sin repetir», «Feid por favor»).
  t = t.replace(
    /\s+\b(sin\s+repetir|sin\s+parar|sin\s+cortes|en\s+orden|al\s+azar|aleatori[oa]s?|mezclad[oa]s?|seguid[oa]s?|por\s+favor|porfa|plis|please)\b.*$/i,
    "",
  );

  // Cortar cláusulas de ambiente/sentimiento al final
  t = t.replace(
    /\s+\b(para\s+un|para\s+una|para\s+el|para\s+la|para\s+estudiar|para\s+entrenar|para\s+llorar|para\s+bailar|para\s+dormir|en\s+un\s+d[ií]a|con\s+vibra|con\s+sentimiento)\b.*$/i,
    "",
  );

  // Remover verbos y muletillas de petición al inicio
  for (let pass = 0; pass < 3; pass++) {
    t = t
      .replace(
        /^(hola|hey|buenas|oye|livi|dj\s+livi|dj|por\s+favor|ahora\s+s[ií]|ahora|mejor|c[aá]mbialo\s+a|c[aá]mbiale\s+a|c[aá]mbialo|ponte|ponme|pon|dame|quiero\s+escuchar|quiero\s+o[ií]r|quiero|toca|busca|escuchar|recomi[eé]ndame|recomienda|desc[uú]breme|descubre|col[oó]came|coloca|[eé]chame|echa|su[eé]name|suena|prende|reproduce|reprod[uú]ceme|haz\s+sonar|dale\s+play\s+a|agrega|agr[eé]gale?|a[nñ]ade|a[nñ][aá]dele?|s[uú]male?|incluye|suma|algo\s+de|algo\s+como|m[uú]sica\s+de|m[uú]sica\s+del|canciones\s+de|canciones\s+del|temas\s+de|pistas\s+de|lo\s+mejor\s+de|discograf[ií]a\s+de|una\s+combinaci[oó]n\s+de|un\s+mix\s+de|una\s+mezcla\s+de|mezcla\s+de|combinaci[oó]n\s+de|mezcla|combina|solo\s+de|solamente\s+de|solo|solamente|puro\s+de|puros?\s+de|puros?|exclusivamente\s+de|nada\s+m[aá]s\s+de|de|del|a)\s+/i,
        "",
      )
      .trim();
  }

  // Remover cantidades al inicio
  t = t.replace(/^\d{1,3}\s*(?:canciones|temas|pistas|tracks|rolas)?\s*(?:de|del)?\s*/i, "").trim();

  t = t.replace(/[?!¡.,;:]+$/g, "").replace(/\s+/g, " ").trim();

  const rawParts = t
    .split(
      /\s*(?:,|\+|\/|&|;|\by\b|\be\b|\bcon\b|\bjunto\s+a\b|\bentre\b|\bmezclado\s+con\b|\bcombinado\s+con\b|\btambi[eé]n\b|\badem[aá]s\s+de\b|\bagr[eé]gale?\b|\bs[uú]male?\b|\ba[nñ][aá]dele?\b)\s*/i,
    )
    .map((p) =>
      p
        .replace(/^\d{1,3}\s*(?:canciones|temas|pistas|tracks|rolas)?\s*(?:de|del)?\s*/i, "")
        .replace(
          /^(?:de|del|a|con|y|un\s+poco\s+de|un[ao]?s?|algo\s+de|canciones\s+de|m[uú]sica\s+de|temas\s+de|solo|puro)\s+/i,
          "",
        )
        .trim(),
    )
    .filter(Boolean);

  const noise =
    /^(pon|ponme|dame|quiero|busca|m[uú]sica|musiquita|music|canci[oó]n|canciones|cancioncita|cancioncitas|tema|temas|temita|temitas|rola|rolas|rolita|rolitas|pista|pistas|genero|g[eé]nero|sentimiento|vibra|ambiente|triste|tristeza|feliz|alegre|alegr[ií]a|energ[ií]a|gym|fiesta|amor|d[ií]a|d[ií]as|noche|lluvia|lluvioso|ahora|mejor|cambialo|solo|puro|por\s+favor|livi|dj|favoritos|gustos|playlist|cola|algo|cosa|cosas|otra?\s+cosa|otr[oa]s?|diferente|distint[oa])$/i;

  const unique: string[] = [];
  const seen = new Set<string>();

  for (const part of rawParts) {
    if (part.length < 2 || part.split(/\s+/).length > 4) continue;
    if (noise.test(part)) continue;
    // Títulos entre comillas («faltas tú») son canciones, nunca artistas.
    if (part.includes('"') || /[«»“”]/.test(part)) continue;
    // «la bicicleta» es canción; «los prisioneros» sí es artista (alias conocido).
    if (/^(el|la|los|las)\s/i.test(part)) {
      const norm = part
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/\s+/g, " ")
        .trim();
      if (ARTIST_NICKNAMES[norm] === undefined) continue;
    }
    if (detectGenres(part).length > 0) continue;
    if (detectMoods(part).length > 0) continue;

    const canonical = canonicalArtist(part);
    const key = canonical.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(canonical);
    }
  }

  return unique.slice(0, 5);
}

/* ================= Nuevas intenciones: detección ================= */

const HELP_PATTERNS = /\b(ayuda|qu[eé]\s+puedes\s+hacer|qu[eé]\s+sabes\s+hacer|comandos|qu[eé]\s+te\s+puedo\s+pedir|\bhelp\b|qu[eé]\s+m[aá]s\s+puedes\s+hacer)\b/i;

const LIKE_PATTERNS = /\b(dale\s+like|ponle\s+like|me\s+gusta(\s+esta)?|gu[aá]rdala|guarda\s+esta(\s+canci[oó]n)?|a[nñ][aá]de(la)?\s+a\s+mis\s+me\s+gusta|coraz[oó]n\s+a\s+esta|like\s+a\s+esta)\b/i;

const INFO_CURRENT_PATTERNS = /\b(qu[eé]\s+(suena|est[aá]\s+sonando)|qu[eé]\s+es\s+esto|c[oó]mo\s+se\s+llama|qui[eé]n\s+(la\s+)?canta|de\s+qui[eé]n\s+es|qu[eé]\s+canci[oó]n\s+es)\b/i;
const INFO_QUEUE_PATTERNS = /\b(qu[eé]\s+sigue|qu[eé]\s+viene\s+(despu[eé]s|ahora)|cu[aá]l\s+sigue|pr[oó]xima\s+canci[oó]n)\b/i;

const PLAYLIST_SAVE_PATTERNS = /\b(guarda\s+esta\s+sesi[oó]n|hazme\s+una\s+playlist|crea\s+una\s+playlist|haz\s+una\s+playlist|gu[aá]rdame\s+esto|pon\s+esto\s+en\s+una\s+playlist|convierte\s+esto\s+en\s+playlist)\b/i;

const PLAYLIST_REFERENCE_PATTERNS = /\b(playlist|listas?\s+de\s+reproducci[oó]n|listas?)\b/i;
const PERSONAL_TOP_TRACK_PATTERNS =
  /\b(?:(?:(?:mis?|las?|los?)\s+)?(?:\d{1,3}\s+)?(?:canciones?|temas?|pistas?|tracks?)\s+(?:(?:que\s+)?m[aá]s\s+)?(?:he\s+)?(?:escuch(?:o|e|é|ad[oa]s?)|o[ií]d[oa]s?|o[ií]go|reproduc(?:o|imos|id[oa]s?))|lo\s+que\s+m[aá]s\s+(?:he\s+)?(?:escucho|escuch[eé]|oigo|reproduzco)|(?:(?:mis?|las?|los?)\s+)?(?:\d{1,3}\s+)?m[aá]s\s+(?:he\s+)?(?:escuchad[oa]s?|o[ií]d[oa]s?|reproducid[oa]s?)|mi\s+top\s*(?:\d{1,3})?(?:\s+(?:personal|de\s+(?:canciones?|temas?|pistas?)))?|top\s+personal)\b/i;
const PLAYLIST_CREATE_VERBS =
  /\b(cr[eé]a(?:me|r)?|h[aá]z(?:me|er)?|[aá]rma(?:me|r)?|prep[aá]ra(?:me|r)?|gen[eé]ra(?:me|r)?|construye(?:me)?|mont[aá](?:me|r)?|quiero\s+(?:una?\s+)?playlist|quiero\s+(?:que\s+me\s+)?(?:crees?|hagas?|armes?|prepares?|generes?)|quiero\s+(?:crear|hacer|armar|preparar|generar|montar)\s+(?:una?\s+)?(?:playlist|lista)|necesito\s+(?:una?\s+)?(?:playlist|lista)|me\s+(?:armas?|haces?|creas?|preparas?)\s+(?:una?\s+)?(?:playlist|lista))\b/i;
const PLAYLIST_UPDATE_VERBS =
  /\b(actual[ií][zc]\w*|renu[eé]v\w*|refres[cq]\w*|program\w*|renovaci[oó]n|actualizaci[oó]n|peri[oó]dic\w*|autom[aá]tic\w*|se\s+(?:actualice|renueve|refresque))\b/i;

function extractPlaylistRefreshDays(text: string): number | null {
  const normalized = text.toLowerCase();
  const wordNumbers: Record<string, number> = {
    un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5,
    seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11,
    doce: 12, quince: 15, veinte: 20, treinta: 30,
  };
  const interval = normalized.match(
    /\b(?:cada|todos?\s+los?)\s+(?:(\d{1,3}|un[oa]?|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|quince|veinte|treinta)\s*)?(d[ií]as?|semanas?|mes(?:es)?|a[nñ]os?)\b/i,
  );
  if (interval) {
    const amount = interval[1] ? (Number(interval[1]) || wordNumbers[interval[1]]) : 1;
    const unit = interval[2].toLowerCase();
    const multiplier = unit.startsWith("sem") ? 7 : unit.startsWith("mes") ? 30 : unit.startsWith("a") ? 365 : 1;
    return Math.max(1, Math.min(365, amount * multiplier));
  }
  if (/\b(diariamente|cada\s+d[ií]a|todos\s+los\s+d[ií]as)\b/i.test(normalized)) return 1;
  if (/\b(semanalmente|cada\s+semana)\b/i.test(normalized)) return 7;
  if (/\b(quincenalmente|cada\s+quincena)\b/i.test(normalized)) return 15;
  if (/\b(mensualmente|cada\s+mes)\b/i.test(normalized)) return 30;
  return null;
}

function extractPlaylistName(text: string): string | null {
  const quoted = text.match(/[“«"]([^”»"]{2,60})[”»"]/);
  return quoted?.[1]?.trim() || null;
}

const PLAYLIST_NAME_KEYWORD = /\b(?:llamad[oa]|de\s+nombre|con\s+el\s+nombre|que\s+se\s+llame)\b/i;

/**
 * Nombre sin comillas: «llamada Viaje con canciones de carretera» da el nombre
 * «Viaje» y el contenido «canciones de carretera». Sin «con canciones…», todo
 * lo que sigue es el nombre.
 */
function splitUnquotedPlaylistName(text: string): { name: string; content: string | null } | null {
  const after = text.match(/\b(?:llamad[oa]|de\s+nombre|con\s+el\s+nombre|que\s+se\s+llame)\s+([\s\S]+)$/i)?.[1];
  if (!after) return null;
  const split = after.match(/^([\s\S]+?)\s+(?:con|de)\s+((?:canciones?|temas?|m[uú]sica|rolas?|pistas?)\b[\s\S]*)$/i);
  const name = (split?.[1] ?? after).replace(/[?!.¡,;:]+$/g, "").trim();
  if (name.length < 2 || name.length > 60) return null;
  return { name, content: split?.[2] ?? null };
}

function cleanPlaylistContent(content: string): string | null {
  const clean = content
    .replace(/^\s*con\s+/i, "")
    .replace(/^\s*(?:de|del)\s+/i, "")
    .replace(/^\s*(?:canciones?|temas?|pistas?)\s+(?:de\s+)?/i, "")
    .replace(/\s+(?:y|e|tambi[eé]n|adem[aá]s)\s*$/i, "")
    .replace(/[?!.¡,;:]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return clean.length >= 2 ? clean : null;
}

function extractPlaylistContentPrompt(text: string, explicitName: string | null): string | null {
  const playlistMatch = text.match(/^[\s\S]*?\b(?:playlist|lista\s+de\s+reproducci[oó]n|lista)\b/i);
  if (!playlistMatch) return null;
  let content = text.slice(playlistMatch[0].length);
  if (explicitName) content = content.replace(/[“«"][^”»"]+[”»"]/g, " ");
  return cleanPlaylistContent(content.replace(/\b(?:llamad[oa]|de\s+nombre|con\s+el\s+nombre|que\s+se\s+llame)\b[\s\S]*$/i, " "));
}

function detectPlaylistCreation(
  text: string,
): {
  source: "top_tracks" | "dj_request";
  prompt?: string;
  name: string | null;
  quantity: number;
  refreshDays: number | null;
} | null {
  if (!PLAYLIST_REFERENCE_PATTERNS.test(text) || !PLAYLIST_CREATE_VERBS.test(text)) return null;
  const refreshDays = extractPlaylistRefreshDays(text);
  const countText = text.replace(
    /\b(?:cada|todos?\s+los?)\s+(?:(?:\d{1,3}|un[oa]?|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|quince|veinte|treinta)\s+)?(?:d[ií]as?|semanas?|mes(?:es)?|a[nñ]os?)\b/gi,
    " ",
  );
  const topTracks = PERSONAL_TOP_TRACK_PATTERNS.test(countText);
  const quotedName = PLAYLIST_NAME_KEYWORD.test(text) ? extractPlaylistName(text) : null;
  const unquoted = quotedName || !PLAYLIST_NAME_KEYWORD.test(text) ? null : splitUnquotedPlaylistName(text);
  const explicitName = quotedName ?? unquoted?.name ?? null;
  const requested = extractQuantity(countText);
  if (topTracks) {
    return {
      source: "top_tracks",
      name: explicitName,
      quantity: Math.min(100, Math.max(1, requested ?? 100)),
      refreshDays,
    };
  }

  const promptText = countText.replace(
    /\b(?:actual[ií][zc]\w*|renu[eé]v\w*|refres[cq]\w*|program\w*)\b[\s\S]*$/i,
    " ",
  );
  const prompt =
    extractPlaylistContentPrompt(promptText, quotedName) ??
    (unquoted?.content ? cleanPlaylistContent(unquoted.content) : null);
  if (!prompt) return null;
  return {
    source: "dj_request",
    prompt,
    name: explicitName,
    quantity: Math.min(100, Math.max(1, extractQuantity(prompt) ?? DEFAULT_QUANTITY)),
    refreshDays,
  };
}

function detectPlaylistSchedule(
  text: string,
): { intervalDays: number; playlistName: string | null } | null {
  const intervalDays = extractPlaylistRefreshDays(text);
  if (!intervalDays || !PLAYLIST_UPDATE_VERBS.test(text)) return null;
  const mentionsPlaylist = PLAYLIST_REFERENCE_PATTERNS.test(text);
  const playlistName = extractPlaylistName(text);
  const refersToPreviousList =
    /\b(?:esta|esa|la|mi)\s+(?:playlist|lista)\b/i.test(text) ||
    /\b(?:actual[ií]z\w*la|renu[eé]v\w*la|refres[cq]\w*la)\b/i.test(text) ||
    Boolean(playlistName);
  if (!mentionsPlaylist && !refersToPreviousList) return null;
  return { intervalDays, playlistName };
}

const TOP_PATTERNS = /\b(mi\s+top|mis\s+m[aá]s\s+escuchad[oa]s|lo\s+que\s+m[aá]s\s+escucho|lo\s+que\s+m[aá]s\s+oigo|como\s+siempre|lo\s+de\s+siempre|como\s+de\s+costumbre|top\s+([1-3]?\d)\b|mis\s+preferid[oa]s)\b/i;

const LIKED_PATTERNS = /\b(mis\s+(me\s+gusta|likes?|guardad[oa]s|favorit[oa]s)|canciones\s+que\s+me\s+gustan|mi\s+biblioteca|lo\s+que\s+tengo\s+guardado|mis\s+corazones)\b/i;

const NEWREL_TRIGGERS = /(?<![a-záéíóúñü0-9_])(lo\s+m[aá]s\s+nuevo|lo\s+nuevo|nueva?\s+m[uú]sica|estrenos?|novedades?|[uú]ltimo\s+(disco|[aá]lbum|tema|single|ep)|nuevo\s+(disco|[aá]lbum|single|tema)|qu[eé]\s+ha\s+sacado)\b/i;
const NEWREL_HEAD = /^[\s\S]*?(?<![a-záéíóúñü0-9_])(lo\s+m[aá]s\s+nuevo|lo\s+nuevo|nueva?\s+m[uú]sica|estrenos?|novedades?|[uú]ltimo\s+(disco|[aá]lbum|tema|single|ep)|nuevo\s+(disco|[aá]lbum|single|tema)|qu[eé]\s+ha\s+sacado)\b\s*(de|del)?\s*/i;

function extractArtistAllName(raw: string): string | null {
  const text = raw.trim()
    .replace(/^(?:please\s+|por\s+favor\s+)?(?:(?:play|queue|put\s+on|give\s+me|ponme|pon|dame|toca|suena|encola)\s+)/i, "")
    .replace(/[?!.¡,;:]+$/g, "")
    .trim();
  const patterns = [
    /^(?:all|everything)\s+(?:for|from|by|of)\s+(.+)$/i,
    /^all\s+(?:the\s+)?(?:songs?|tracks?|music|discography|catalog(?:ue)?)\s+(?:for|from|by|of)\s+(.+)$/i,
    /^(?:todo|toda|todos|todas)\s+(?:(?:lo|la|los|las)\s+)?(?:(?:canciones?|temas?|pistas?|m[uú]sica|discograf[ií]a)(?:\s+completa)?)?\s*(?:de|del|para)\s+(.+)$/i,
    /^(?:todas?\s+(?:las?\s+)?(?:canciones?|temas?|pistas?)|(?:toda\s+la\s+)?discograf[ií]a(?:\s+completa)?)\s+(?:de|del)\s+(.+)$/i,
  ];
  const artist = patterns.map((pattern) => text.match(pattern)?.[1]?.trim()).find(Boolean);
  if (!artist || artist.length > 60 || artist.split(/\s+/).length > 6) return null;
  return artist.replace(/^[«“"]|[»”"]$/g, "").trim() || null;
}

const ARTIST_TOP_TRIGGERS = /\b(top\s+\d*\s*(canciones|canci[oó]n|temas|tema|[eé]xitos|[eé]xito|rolas|pistas)?\s+de\b|lo\s+mejor\s+de\b|l[ao]s\s+mejores(\s+(canciones|temas|rolas))?\s+de\b|(los\s+)?grandes\s+[eé]xitos\s+de\b|los\s+hits\s+de\b|los?\s+[eé]xitos\s+de\b|las?\s+m[aá]s\s+(sonadas|pegadas|famosas|conocidas|escuchadas)\s+de\b|greatest\s+hits\s+de\b|lo\s+m[aá]s\s+pegado\s+de\b)\b/i;
const ARTIST_TOP_HEAD = /^[\s\S]*?\b(top\s+\d*\s*(canciones|canci[oó]n|temas|tema|[eé]xitos|[eé]xito|rolas|pistas)?\s+de|lo\s+mejor\s+de|l[ao]s\s+mejores(\s+(canciones|temas|rolas))?\s+de|(los\s+)?grandes\s+[eé]xitos\s+de|los\s+hits\s+de|los?\s+[eé]xitos\s+de|las?\s+m[aá]s\s+(sonadas|pegadas|famosas|conocidas|escuchadas)\s+de|greatest\s+hits\s+de|lo\s+m[aá]s\s+pegado\s+de)\b\s*/i;

const SIMILAR_PATTERNS = /\b(parecid[oa]s?|similares?|m[aá]s\s+como\s+est[ao]|como\s+est[ao]|radio\s+de\s+est[ao]|algo\s+parecido|canciones?\s+como|algo\s+como|m[aá]s\s+de\s+(esto|lo\s+mismo|este\s+estilo)|del\s+mismo\s+estilo|m[aá]s\s+as[ií]|m[aá]s\s+(?:canciones|temas|m[uú]sica|rolas)\s+as[ií]|(?:canciones|temas|rolas)\s+as[ií])(?![a-záéíóúñü0-9_])/i;

const DISCOVER_BARE_PATTERNS = /\b(desc[uú]breme|quiero\s+descubrir|descubrir\s+algo\s+nuevo|algo\s+que\s+no\s+haya\s+escuchado|que\s+no\s+conozca|artistas?\s+nuevos?(\s+para\s+m[ií])?)(?![a-záéíóúñü0-9_])/i;

const CHARTS_PATTERNS = /(?<![a-záéíóúñü0-9_])([eé]xitos\s+del\s+momento|[eé]xitos\s+actuales|lista\s+de\s+[eé]xitos|lo\s+m[aá]s\s+sonado|lo\s+que\s+est[aá]\s+pegando|lo\s+m[aá]s\s+pegado|top\s*global|charts?|hits\s+del\s+momento|virales?(\s+de\s+tiktok)?|tendencias?\s+musicales|lo\s+m[aá]s\s+escuchado|top\s*(global|40|[4-9]\d|100|200)\b|m[uú]sica\s+de\s+tiktok|tiktok\s+viral)\b/i;

const ARTIST_INFO_TRIGGERS = /\b(qui[eé]n\s+es|h[aá]blame\s+de|cu[eé]ntame\s+de|info\s+de|informaci[oó]n\s+de|bio\s+de|datos\s+de)\b/i;
const ARTIST_INFO_HEAD = /^[\s\S]*?\b(qui[eé]n\s+es|h[aá]blame\s+de|cu[eé]ntame\s+de|info\s+de|informaci[oó]n\s+de|bio\s+de|datos\s+de)\b\s*/i;

const QUEUE_ADD_PHRASES = /\b(?:a\s+)?la\s+cola\b|\ben\s+la\s+cola\b|\bpara\s+despu[eé]s\b|\ba\s+continuaci[oó]n\b|\bde\s+siguiente\b|\bencola\b/gi;
const QUEUE_ADD_TRIGGERS = /\b(a\s+la\s+cola|en\s+la\s+cola|despu[eé]s|a\s+continuaci[oó]n|que\s+siga|de\s+siguiente|encola|para\s+despu[eé]s)\b/i;

const LANGUAGE_PATTERNS: [RegExp, LanguageKey][] = [
  [/\ben\s+ingl[eé]s\b/i, "en"],
  [/\ben\s+espa[nñ]ol\b/i, "es"],
  [/\ben\s+portugu[eé]s\b/i, "pt"],
  [/\ben\s+franc[eé]s\b/i, "fr"],
  [/\ben\s+italiano\b/i, "it"],
];

const CONTROL_PATTERNS: [RegExp, ControlAction][] = [
  [/volumen\s+(al|a|en|de)?\s*(\d{1,3})\s*(%|por\s*ciento)?/i, "volume_set"],
  [/\b(aleatorio\s+inteligente|shuffle\s+inteligente|modo\s*smart)\b/i, "shuffle_smart"],
  [/\b(modo\s+tem[aá]tic[oa]|tem[aá]ticas?|modo\s*thematic)\b/i, "shuffle_thematic"],
  [/\bfull\s*random\b/i, "shuffle_fullrandom"],
  [/\b(quita\s+el\s+aleatorio|desactiva\s+el\s+(aleatorio|shuffle)|orden\s+original|sin\s+aleatorio|apaga\s+el\s+aleatorio)\b/i, "shuffle_off"],
  [/\b(activa\s+el\s+autoplay|autoplay\s+on|enciende\s+el\s+autoplay)\b/i, "autoplay_on"],
  [/\b(desactiva\s+el\s+autoplay|autoplay\s+off|apaga\s+el\s+autoplay|sin\s+autoplay)\b/i, "autoplay_off"],
  [/\b(pausa|pausala|pausalo|ponle\s+pausa|det[eé]n|detenla|det[eé]nla|para\s+la\s+m[uú]sica|para\s+esto|para\s+todo|para|stop|frena|alto)\b/i, "pause"],
  [/\b(sigue|sigan|reanuda|contin[uú]a|dale\s+play|ponle\s+play|play)\b/i, "resume"],
  [/\b(siguiente|la\s+que\s+sigue|salta|saltarla|c[aá]mbiala|br[ií]ncala|pasa\s+esta|otra\s+canci[oó]n|next|no\s+me\s+gusta|otra)\b/i, "next"],
  [/\b(anterior|la\s+(pasada|anterior|de\s+antes)|regr[eé]same|devu[eé]lvete|previous|la\s+reci[eé]n)\b/i, "previous"],
  [/\b(sube(le)?\s+(el\s+)?volumen|s[uú]bel[oe]|m[aá]s\s+volumen|sube\s+el\s+vol|m[aá]s\s+alto|m[aá]s\s+duro|m[aá]s\s+fuerte|que\s+suene\s+m[aá]s)\b/i, "volume_up"],
  [/\b(b[aá]jal[oe]|baja\s+(el\s+)?volumen|menos\s+volumen|m[aá]s\s+bajito|ponla\s+m[aá]s\s+bajita|que\s+suene\s+menos)\b/i, "volume_down"],
  [/\b(repite|repetir|rep[ií]tela|ponla\s+en\s+(repeat|bucle)|en\s+bucle|modo\s*repeat)\b/i, "repeat"],
  [/\b(empieza\s+de\s+nuevo|desde\s+el\s+principio|reinicia\s+la\s+canci[oó]n|vuelve\s+a\s+empezar|otra\s+vez|de\s+nuevo\s+esta)\b/i, "restart"],
  [/\b(pon\s+el\s+aleatorio|activa\s+el\s+(aleatorio|shuffle)|aleatorio|shuffle|baraja|bar[aá]jame|modo\s*aleatorio)\b/i, "shuffle_on"],
];

/**
 * ¿El texto, quitada la frase disparadora, no trae más contenido?
 * Así «sube el volumen» es control pero «sube el volumen de rock»… no:
 * las acciones puras ceden ante peticiones con contenido musical.
 */
function triggerStandsAlone(text: string, matched: string): boolean {
  const rest = text
    .replace(matched, " ")
    .replace(/^(por\s*favor|livi|oye|hey|dj|ponme|pon|dame)\s+/i, "")
    .replace(/\b(la|el|las|los|una|un|esto|esta|este|eso|m[uú]sica|canci[oó]n|tema|rola|lista|listado|completa|completo|ya|ahora|por\s*favor|porfa|pues|ponlo|ponla|dejalo|dejala)\b/gi, "")
    .replace(/[?!.¡,;:«»"“”'-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return rest.length === 0;
}

function matchStandsAlone(text: string, pattern: RegExp): string | null {
  const m = text.match(pattern);
  if (!m || !m[0]) return null;
  return triggerStandsAlone(text, m[0]) ? m[0] : null;
}

/** Detecta acciones de reproducción puras (el cliente las ejecuta al instante). */
export function detectControl(text: string): DjIntent | null {
  for (const [pattern, action] of CONTROL_PATTERNS) {
    const m = text.match(pattern);
    if (!m || !m[0]) continue;
    if (!triggerStandsAlone(text, m[0])) continue;
    if (action === "volume_set") {
      const digits = m[0].match(/(\d{1,3})/);
      const raw = digits ? Number(digits[1]) : 50;
      const value = raw <= 10 ? raw / 10 : Math.min(100, raw) / 100;
      return { kind: "control", action, value };
    }
    return { kind: "control", action };
  }
  return null;
}

function detectPlaylistSave(text: string): { name: string | null } | null {
  const m = text.match(PLAYLIST_SAVE_PATTERNS);
  if (!m || !m[0]) return null;
  const nameM = text.match(/\b(como|llamad[oa])\s+["«“']?([^"»”']+?)["»”']?\s*$/i);
  const name = nameM?.[2]?.trim() || null;
  const guardText = nameM ? text.replace(nameM[0], " ") : text;
  if (!triggerStandsAlone(guardText, m[0])) return null;
  return { name: name && name.length <= 60 ? name : null };
}

/** Extrae décadas («de los 90», «ochentas», «de 2024»…) de un texto. */
export function extractDecades(text: string): DecadeKey[] {
  const t = text.toLowerCase();
  const found: DecadeKey[] = [];
  const push = (d: DecadeKey) => {
    if (!found.includes(d)) found.push(d);
  };
  // Años explícitos: «de 1994», «del 2008», «lo mejor de 2024»
  for (const y of t.matchAll(/\b(19[789]\d|20[012]\d)\b/g)) {
    const yr = Number(y[1]);
    push(yr < 1980 ? "70s" : yr < 1990 ? "80s" : yr < 2000 ? "90s" : yr < 2010 ? "2000s" : yr < 2020 ? "2010s" : "2020s");
  }
  if (/\bviejitas\b|\boldies\b|\bde\s+anta[nñ]o\b/.test(t)) {
    push("80s");
    push("90s");
  }
  if (/\b(70s|setentas?|(de\s+)?los\s+70)\b/.test(t)) push("70s");
  if (/\b(80s|ochentas?|(de\s+)?los\s+80)\b/.test(t)) push("80s");
  if (/\b(90s|noventas?|(de\s+)?los\s+90)\b/.test(t)) push("90s");
  if (/\b(2000s|dosmiles|(de\s+)?los\s+2000)\b/.test(t)) push("2000s");
  if (/\b(2010s|(de\s+)?los\s+2010)\b/.test(t)) push("2010s");
  if (/\b(2020s|(de\s+)?los\s+2020)\b/.test(t)) push("2020s");
  return found.slice(0, 2);
}

/** Detecta el momento/actividad («para esta tarde», «para entrenar»…). */
export function detectContext(text: string): ContextKey | null {
  // «manejar de noche / de madrugada» es noche de carretera (mood), no velada.
  const driving = /\bmanej|\bconduc|\bcarretera|\bcarro\b|\bauto\b/i.test(text);
  if (driving && /\b(noche|nocturn|madrugada)\b/i.test(text)) return null;
  for (const ctx of CONTEXTS) {
    if (ctx.patterns.test(text)) return ctx.key;
  }
  return null;
}

/** Valida los artistas del «resto» tras una frase disparadora («lo nuevo de X»). */
function validRemainderArtists(remainder: string): string[] {
  const r = remainder.replace(/[?!.¡,;:«»"“”]/g, " ").replace(/\s+/g, " ").trim();
  if (!r || r.length > 60) return [];
  if (/^\d[\d\s]*$/.test(r)) return [];
  if (/\b(semana|mes(es)?|a[ñn]o|temporada|momento|tiktok|hoy|ahora|ayer|ma[ñn]ana|siempre|nunca|verdad|moda)\b/i.test(r)) return [];
  if (TOP_PATTERNS.test(r) || LIKED_PATTERNS.test(r)) return [];
  if (detectGenres(r).length > 0 || detectMoods(r).length > 0 || extractDecades(r).length > 0) return [];
  const artists = extractArtists(r);
  return artists.filter((a) => !/^(esta|este|estos|estas|la|el|lo|una?)\s/i.test(a)).slice(0, 3);
}

/** Los «90» de «los 90» no son cantidad: se quitan antes de contar. */
function withoutDecades(text: string): string {
  return text
    .replace(/\b(19[789]\d|20[012]\d)\b/g, " ")
    .replace(/\b(de\s+)?los\s+\d{2,4}s?\b/gi, " ")
    .replace(/\b\d{2}s\b/g, " ");
}

/** «parecido pero de los 90 / más tranquilo / en inglés»: lo que sigue a «pero» manda. */
function hasExtraConstraint(text: string): boolean {
  const after = text.split(/\bpero\b/i).slice(1).join(" ");
  if (!after.trim()) return false;
  return (
    extractDecades(after).length > 0 ||
    detectMoods(after).length > 0 ||
    detectGenres(after).length > 0 ||
    detectContext(after) !== null ||
    LANGUAGE_PATTERNS.some(([pattern]) => pattern.test(after))
  );
}

function detectSimilar(text: string): { songQuery: string | null; skip: boolean } | null {
  if (!SIMILAR_PATTERNS.test(text)) return null;
  const m =
    text.match(/\bparecid[oa]s?\s+a\s+(.+)$/i) ??
    text.match(/\bcanciones?\s+como\s+(.+)$/i) ??
    text.match(/\bcomo\s+(.+)$/i);
  if (!m) return { songQuery: null, skip: false };
  const subject = m[1].replace(/[?!.¡,;:«»"“”]/g, " ").replace(/\s+/g, " ").trim();
  if (/^(est[ao]s?|esta\s+canci[oó]n|lo\s+que\s+(suena|est[aá]\s+sonando)|lo\s+mismo)\b/i.test(subject)) {
    return { songQuery: null, skip: false };
  }
  if (/^(siempre|nunca|antes|ayer|hoy)\b/i.test(subject)) return { songQuery: null, skip: true };
  if (!subject || detectGenres(subject).length > 0 || detectMoods(subject).length > 0 || extractDecades(subject).length > 0) {
    return { songQuery: null, skip: true };
  }
  return { songQuery: subject, skip: false };
}

function extractQueueAddQuery(text: string): string | null {
  if (!QUEUE_ADD_TRIGGERS.test(text)) return null;
  // Varias canciones de alguien («agrega 10 canciones de feid a la cola») es una sesión, no un título.
  if (/\b(?:canciones|temas|rolas|pistas)\s+(?:de|del)\b/i.test(text)) return null;
  const q = text
    .replace(/^(hola|hey|oye|livi|dj|por\s*favor)\s+/i, "")
    .replace(/(?<![a-záéíóúñü0-9_])(pon|ponme|agrega|agr[eé]gale?|a[nñ]ade|a[nñ][aá]dele?|s[uú]male?|mete|m[eé]tele?|echa|[eé]chale|coloca|quiero|dame)\b/gi, " ")
    .replace(/\b(a\s+)?la\s+cola\b|\bdespu[eé]s\b|\ba\s+continuaci[oó]n\b|\bque\s+siga\b|\bde\s+siguiente\b|\bencola\b|\bpara\s+despu[eé]s\b/gi, " ")
    .replace(/\b(de|del|la|el|una|un|por\s*favor|porfa)\b/gi, " ")
    .replace(/[?!.¡,;:«»"“”]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!q || q.length < 2) return null;
  if (detectGenres(q).length > 0 || detectMoods(q).length > 0 || extractDecades(q).length > 0) return null;
  return q;
}

/**
 * Verbos y muletillas de petición al inicio («ponme», «colócame», «lo mejor de»…).
 * Comparte el diccionario con extractArtists para no divergir.
 */
const LEADING_REQUEST_WORDS =
  /^(hola|hey|buenas|oye|livi|dj\s+livi|dj|por\s+favor|ahora\s+s[ií]|ahora|mejor|c[aá]mbialo\s+a|c[aá]mbiale\s+a|c[aá]mbialo|ponte|ponme|pon|dame|quiero\s+escuchar|quiero\s+o[ií]r|quiero|toca|busca|escuchar|recomi[eé]ndame|recomienda|desc[uú]breme|descubre|col[oó]came|coloca|[eé]chame|echa|su[eé]name|suena|prende|reproduce|reprod[uú]ceme|haz\s+sonar|dale\s+play\s+a|agrega|agr[eé]gale?|a[nñ]ade|a[nñ][aá]dele?|s[uú]male?|incluye|suma|algo\s+de|algo\s+como|m[uú]sica\s+de|m[uú]sica\s+del|canciones\s+de|canciones\s+del|temas\s+de|pistas\s+de|lo\s+mejor\s+de|discograf[ií]a\s+de|una\s+combinaci[oó]n\s+de|un\s+mix\s+de|una\s+mezcla\s+de|mezcla\s+de|combinaci[oó]n\s+de|mezcla|combina|solo\s+de|solamente\s+de|solo|solamente|puro\s+de|puros?\s+de|puros?|exclusivamente\s+de|nada\s+m[aá]s\s+de|de|del|a)\s+/i;

/**
 * Quita verbos/muletillas/cantidades del inicio para obtener el «objeto»
 * de la petición («colócame faltas tú de morat» → «faltas tú de morat»).
 */
function stripLeadingRequestWords(text: string): string {
  let t = text;
  for (let pass = 0; pass < 3; pass++) {
    t = t.replace(LEADING_REQUEST_WORDS, "").trim();
  }
  // Cantidad estricta: exige palabra de conteo o «de» («7 rings de ariana»
  // conserva su 7; «dame 10 de bad bunny» suelta el 10).
  t = t
    .replace(/^\d{1,3}\s+(?:(?:canciones|temas|pistas|tracks|rolas)\s+(?:de|del)?\s*|(?:de|del)\s+)/i, "")
    .trim();
  // Nombres genéricos sueltos («música electrónica» → «electrónica»).
  t = t.replace(/^(m[uú]sica|musiquita|canciones|temas|pistas|algo)\s+/i, "").trim();
  return t.replace(/[?!¡.,;:]+$/g, "").replace(/\s+/g, " ").trim();
}

/**
 * Palabras que no aportan identidad a un título (minúsculas, sin tildes):
 * artículos, preposiciones, adjetivos genéricos, idiomas y gentilicios.
 * («rock en español» → género; «salsa vieja» → género; «save your tears» → canción).
 */
const SONG_STOPWORDS = new Set(
  "de del en el la los las lo un una unos unas a al y e o u con sin por para su sus mi mis tu tus que algo asi mas muy tan poco poca gran grande puro pura solo sola solamente mismo misma nuevo nueva nuevos nuevas viejo vieja viejos viejas buen bueno buena buenos buenas mejor mejores lindo linda bonito bonita otro otra otros otras este esta estos estas ese esa eso siempre nunca hoy ayer ahora ya vez veces primera primero ultima ultimo propia propio espanol espanola ingles inglesa portugues portuguesa frances francesa italiano italiana aleman alemana mexicano mexicana argentino argentina colombiano colombiana chileno chilena peruano peruana venezolano venezolana cubano cubana boricua dominicano dominicana brasileno brasilero latino latina latinos latinas americano americana".split(
    " ",
  ),
);

function normKey(s: string): string {
  return stripAccents(s).replace(/\s+/g, " ").trim();
}

/** Palabras con identidad propia de un posible título (sin stopwords). */
function songContentWords(t: string): string[] {
  return normKey(t).split(" ").filter((w) => w && !SONG_STOPWORDS.has(w));
}

/** Objetos genéricos que nunca son un título («música», «lo mejor», «la»…). */
const SONG_TITLE_NOISE =
  /^(algo|m[uú]sica|music|musiquita|canci[óo]n|canciones|tema|temas|rola|rolas|pista|pistas|lo|la|el|los|las|un|una|esto|esta|este|eso|lo\s+mejor|lo\s+nuevo|discograf[íi]a|energ[íi]a|fiesta|amor|m[áa]s|otra?|otro|t[úu]|elige|dale|cosa|diferente|distinto)$/i;

/**
 * ¿Puede ser el título de una canción específica? Rechaza moods, décadas y
 * géneros de frase completa («salsa choke»); una coincidencia parcial de
 * género («kuduro» en «danza kuduro») cede ante la canción, salvo que el
 * resto sean puros adjetivos («rock en español», «salsa vieja»).
 */
function isSongTitle(t: string): boolean {
  const words = t.split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > 8) return false;
  if (SONG_TITLE_NOISE.test(t)) return false;
  if (detectMoods(t).length > 0) return false;
  if (extractDecades(t).length > 0) return false;
  const content = songContentWords(t);
  if (content.length === 0) return false;
  const genres = detectGenres(t);
  if (genres.length > 0) {
    const nt = normKey(t);
    if (genres.some((g) => normKey(g) === nt)) return false;
    const genreWords = new Set(genres.flatMap((g) => normKey(g).split(" ")));
    if (content.every((w) => genreWords.has(w))) return false;
  }
  return true;
}

/**
 * Detecta peticiones de CANCIÓN ESPECÍFICA antes que género/artista, porque
 * extractArtists reclamaría cualquier título como banda («save your tears»).
 *   «colócame faltas tú de morat» → { song: «faltas tú», artist: «morat» }
 *   «pon save your tears» → { song: «save your tears» }
 * Devuelve null para alias conocidos, mezclas y frases sin identidad.
 */
function extractSongRequest(text: string): { song: string; artist?: string } | null {
  const t = stripLeadingRequestWords(text);
  if (!t || t.length < 2) return null;
  // «pon 2 horas de canciones de X, Y, Z»: la frase es una duración, no título «2 horas de…».
  if (extractDurationMinutes(text) != null) return null;
  // Alias conocidos: siempre artista («bad bunny», «mago de oz»).
  if (ARTIST_NICKNAMES[normKey(t)] !== undefined) return null;
  const quoted = /"[^"]+"|«[^»]+»|“[^”]+”/.test(t);
  // «X de Y» → canción X del artista Y.
  const deIdx = t.toLowerCase().lastIndexOf(" de ");
  if (deIdx > 0) {
    const left = t.slice(0, deIdx).trim();
    const right = t.slice(deIdx + 4).trim();
    if (left && right && isSongTitle(left) && validRemainderArtists(right).length > 0) {
      return extractSongAndArtist(t);
    }
    return null;
  }
  // Título multi-palabra sin artista (o citado, aunque sea una palabra).
  const words = t.split(/\s+/).filter(Boolean);
  if ((words.length >= 2 || (words.length === 1 && quoted)) && isSongTitle(t)) {
    if (songContentWords(t).length < 2) return null;
    // Mezclas («feid con karol g»): ceden al flujo de artistas.
    if (extractArtists(t).length >= 2) return null;
    return { song: extractSongAndArtist(t).song };
  }
  return null;
}

/** Separa «canción de artista» en peticiones con comillas o con «X de Y». */
function extractSongAndArtist(subject: string): { song: string; artist?: string } {
  const quoted = subject.match(/"([^"]+)"|«([^»]+)»|“([^”]+)”/);
  if (quoted) {
    const title = (quoted[1] ?? quoted[2] ?? quoted[3] ?? "").trim();
    if (title) {
      const rest = subject
        .replace(quoted[0], " ")
        .replace(/\b(de|del)\b/i, " ")
        .replace(/[?!.¡,;:]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      const artists = rest ? validRemainderArtists(rest) : [];
      return artists.length > 0 ? { song: title, artist: artists[0] } : { song: title };
    }
  }
  const deIdx = subject.toLowerCase().lastIndexOf(" de ");
  if (deIdx > 0) {
    const left = subject.slice(0, deIdx).trim();
    const right = subject.slice(deIdx + 4).trim();
    // «la de tusa», «el de despacito»: lo que sigue al «de» ES la canción.
    if (/^(la|el|lo|los|las|un|una|esto|eso|esta|este|esa|ese)\s*$/i.test(left)) {
      return { song: right || subject };
    }
    const artists = right ? validRemainderArtists(right) : [];
    if (left && artists.length > 0) return { song: left, artist: artists[0] };
  }
  return { song: subject };
}

/** Texto de ayuda con todo lo que DJ Livi sabe hacer (cliente y servidor lo comparten). */
export const DJ_HELP_REPLY = [
  "¡Claro! Esto es todo lo que sé hacer como tu DJ:",
  "",
  "**Música por artista** — «dame 10 canciones de bad bunny», «mezcla feid con karol g», «lo mejor de queen», «all for morat» (todo su catálogo), «lo nuevo de feid», «quién es bizarrap»",
  "**Géneros y moods** — «ponme salsa choke», «quiero phonk», «algo de tusa», «música triste de adele»",
  "**Momentos y décadas** — «música para esta tarde», «algo para entrenar», «rock de los 80», «música en inglés»",
  "**Tu música** — «dame mi top 10», «ponme mis me gusta», «canciones como esta», «descúbreme algo nuevo», «los éxitos del momento»",
  "**Control** — «pausa», «siguiente», «sube el volumen», «volumen 8», «pon el aleatorio», «repite», «desde el principio»",
  "**Playlists** — «crea una playlist con mis 100 canciones más escuchadas», «arma mi top personal y actualízalo cada 10 días», «guarda esta sesión como Noche»",
  "**Sesiones largas** — «pon 30 horas de bad bunny, feid y karol g», «arma 48 horas de rock», «dame hora y media de morat»",
  "**Más** — «qué suena», «qué sigue», «dale like», «agrega esta canción a la cola»",
  "",
  "Pídeme con tus palabras: entiendo cantidades («dame 25 de metal»), duraciones («pon 30 horas de feid») y mezclas («ahora de rihanna»).",
].join("\n");

/**
 * Interpreta la petición completa del usuario y devuelve la intención de DJ Livi.
 * Soporta: artistas, mezclas de artistas, sentimientos, géneros, híbridos y CANTIDADES.
 */
export function parseDjRequest(rawPrompt: string): DjIntent {
  // La cortesía no es parte de lo que se pide: «ponme Feid por favor» buscaba «Feid por favor».
  // También los signos de pregunta y exclamación: «¿qué está sonando?» buscaba esa canción.
  const text = normalizeDjPhrasing(rawPrompt
    .trim()
    .replace(/^[¿¡\s]+/, "")
    .replace(/[?!.\s]+$/, "")
    .replace(/^(?:por\s+favor|porfa|plis)[,\s]+/i, "")
    .replace(/[,\s]+(?:por\s+favor|porfa(?:vor)?|plis|please|gracias)[\s!.?¡¿]*$/i, "")
    .trim());
  if (!text) return { kind: "greeting", quantity: DEFAULT_QUANTITY };

  const operators = detectOperators(text);
  const lower = text.toLowerCase();

  const quantity = extractQuantity(text) ?? DEFAULT_QUANTITY;

  // --- PASO 0: Saludos puros y acciones locales instantáneas ---
  if (/^(hola|hey|buenas|saludos|qu[eé]\s*(hay|mas|tal)|buenos\s*d[ií]as|buenas\s*(tardes|noches))[,!\s]*(c[oó]mo\s*(est[aá]s|estas|vas|andas))?[,!\s?.]*$/i.test(text)) {
    return { kind: "greeting", quantity };
  }
  if (matchStandsAlone(text, HELP_PATTERNS)) return { kind: "help" };
  const control = detectControl(text);
  if (control) return control;
  if (matchStandsAlone(text, LIKE_PATTERNS)) return { kind: "like_current" };
  if (matchStandsAlone(text, INFO_QUEUE_PATTERNS)) return { kind: "info", about: "queue" };
  if (matchStandsAlone(text, INFO_CURRENT_PATTERNS)) return { kind: "info", about: "current" };

  // «no quiero escuchar nada»: pausa, no una búsqueda.
  if (/^no\s+quiero\s+(?:escuchar|o[ií]r)\s+nada$/i.test(text)) return { kind: "control", action: "pause" };
  // «sin letra», «algo instrumental»: música instrumental (no excluye a ningún artista).
  if (/^(?:(?:pon(?:me)?|dame|algo|m[uú]sica|canciones)\s+)*(?:sin\s+(?:letra|voz|voces)|instrumental(?:es)?)$/i.test(text)) {
    return { kind: "genre", genres: ["instrumental"], operators, quantity };
  }
  // «algo más», «otra», «más así»: más de lo mismo que suena.
  if (/^(?:(?:pon(?:me)?|dame)\s+)?(?:algo\s+m[aá]s|otras?|m[aá]s(?:\s+as[ií])?|otra\s+as[ií]|una\s+m[aá]s)$/i.test(text)) {
    return { kind: "similar", songQuery: null, quantity: 20 };
  }
  // Primero los ajustes («menos movido»), para que «menos …» no se lea como exclusión.
  const refine = detectRefine(text);
  if (refine) return refine;
  const exclusion = detectExclusion(text);
  if (exclusion) return exclusion;
  const history = detectHistory(text);
  if (history) return history;
  // «temazos», «pon unos hits»: solos piden lo más sonado (con «de X» o «de los 90» siguen su camino).
  if (/^(?:(?:pon|ponme|dame|quiero)\s+)?(?:unos?\s+|puros?\s+)?(?:temazos|temardos|hits|bangers|[eé]xitos)$/i.test(text)) return { kind: "charts", quantity: extractQuantity(text) ?? 30 };
  const soundtrack = detectSoundtrack(text);
  if (soundtrack) return { kind: "soundtrack", title: soundtrack, quantity };

  const allArtist = extractArtistAllName(text);
  if (allArtist) return { kind: "artist_all", artist: canonicalArtist(allArtist) };

  // --- PASO 0a: SESIÓN POR DURACIÓN («pon 30 horas de bad bunny, feid y karol») ---
  // Va antes de playlists y cantidades: aquí «30» son HORAS, no canciones.
  // «guarda esta sesión como Mis 30 horas» queda fuera: ese «30» es el nombre.
  if (!PLAYLIST_SAVE_PATTERNS.test(text)) {
    const hoursRequest = extractHoursRequest(text);
    if (hoursRequest && hoursRequest.hours > 0) {
      const hours = Math.min(MAX_HOURS, Math.max(MIN_HOURS, hoursRequest.hours));
      // Sujeto de la petición sin la duración ni el verbo inicial
      // («pon 30 horas de bad bunny y feid» -> «bad bunny y feid»).
      const subjectQuery = stripArtistLabels(
        hoursRequest.rest
          .replace(
            /^(?:hola|hey|oye|por\s+favor|dame|ponme|pon|ponte|quiero\s+escuchar|quiero\s+o[ií]r|quiero|toca|suena|su[eé]name|echa|[eé]chame|coloca|col[oó]came|reproduce|reprod[uú]ceme|haz\s+sonar|arma|arm[aá]me|hazme|h[aá]zme|prepara|prep[aá]rame|crea|cr[eé]ame|necesito|busca|sirve|s[aá]came)\s+/i,
            "",
          )
          // «crea una lista de reproducción de 2 horas de feid» -> «feid»
          .replace(
            /\b(?:una?\s+|la\s+|mi\s+|nueva\s+)?(?:playlist|listas?\s+de\s+reproducci[oó]n|listados?|listas?)\b/gi,
            " ",
          )
          .replace(/^\s*(?:(?:de|del|con|para|a)\s+)+/i, "")
          // «solo Feid durante 2 horas» / «Peso Pluma por 2 horas»: al quitar la duración quedan
          // conectores sueltos que se colaban en el nombre del artista («Feid durante»).
          .replace(/^\s*(?:(?:solo|s[oó]lo|solamente|[uú]nicamente|puro|pura|nada\s+m[aá]s\s+que)\s+)+/i, "")
          .replace(/(?:\s+(?:durante|por|unas?|aprox(?:imadamente)?|como|m[aá]s\s+o\s+menos|al\s+menos|alrededor\s+de|seguidas?|seguidos?|de|del|y))+\s*$/i, "")
          .replace(/\s+/g, " ")
          .trim(),
      );
      const hoursArtists = extractArtists(subjectQuery);
      const hoursMoods = detectMoods(subjectQuery);
      const hoursGenres = detectGenres(subjectQuery);
      const hoursContext = detectContext(subjectQuery);
      const hasSubject =
        hoursArtists.length > 0 ||
        hoursMoods.length > 0 ||
        hoursGenres.length > 0 ||
        hoursContext !== null;
      // Sin artistas/géneros también vale si piden «pon 3 horas de música»:
      // basta un verbo de reproducción y el «de …» que continúa la frase.
      const tailOpensSubject = /^\s*(?:de|del|con|para|y)\b/i.test(hoursRequest.tail) || hoursRequest.tail.trim() === "";
      if (hasSubject || (tailOpensSubject && HOURS_PLAY_LEAD.test(text))) {
        return {
          kind: "hours",
          hours,
          artists: hoursArtists,
          moods: hoursMoods,
          genres: hoursGenres,
          contexts: hoursContext ? [hoursContext] : [],
          subject: subjectQuery.length >= 2 ? subjectQuery.slice(0, 80) : "",
          playlist: mentionsPlaylistCreation(text),
          operators,
          quantity: estimateTracksForHours(hours),
        };
      }
    }
  }
  const playlistCreate = detectPlaylistCreation(text);
  if (playlistCreate) {
    return {
      kind: "playlist_create",
      source: playlistCreate.source,
      ...(playlistCreate.prompt ? { prompt: playlistCreate.prompt } : {}),
      name: playlistCreate.name,
      quantity: playlistCreate.quantity,
      refreshDays: playlistCreate.refreshDays,
    };
  }
  const playlistSchedule = detectPlaylistSchedule(text);
  if (playlistSchedule) {
    return { kind: "playlist_schedule", ...playlistSchedule };
  }
  const save = detectPlaylistSave(text);
  if (save) return { kind: "playlist_save", name: save.name };

  // --- PASO 0b: Peticiones personales, de descubrimiento y efemérides ---
  if (NEWREL_TRIGGERS.test(text)) {
    const remainder = text.replace(NEWREL_HEAD, "").trim();
    return { kind: "new_releases", artists: validRemainderArtists(remainder), quantity };
  }
  if (ARTIST_TOP_TRIGGERS.test(text)) {
    const remainder = text.replace(ARTIST_TOP_HEAD, "").trim();
    const artistsTop = validRemainderArtists(remainder);
    if (artistsTop.length > 0) {
      return { kind: "artist_top", artists: artistsTop, quantity: extractQuantity(text) ?? 10 };
    }
    // Sin artista válido puede ser género/década («lo mejor de los 90»): seguir.
  }
  if (TOP_PATTERNS.test(text)) {
    const scope = /\bartistas?\b/i.test(text) ? "artists" : "tracks";
    return { kind: "top", scope, quantity: extractQuantity(text) ?? 10 };
  }
  if (LIKED_PATTERNS.test(text)) return { kind: "liked", quantity };
  // «Bad Bunny para el gym», «algo como Feid pero más tranquilo»: artista + momento o ánimo.
  // Antes el artista se perdía y sonaba música genérica del momento o del ánimo.
  const artistWithVibe = detectArtistWithVibe(text);
  if (artistWithVibe) return { kind: "hybrid", ...artistWithVibe, genres: [], operators, quantity };
  const similar = detectSimilar(text);
  if (similar && !similar.skip && !hasExtraConstraint(text)) {
    return { kind: "similar", songQuery: similar.songQuery, quantity: extractQuantity(withoutDecades(text)) ?? 20 };
  }
  if (DISCOVER_BARE_PATTERNS.test(text)) return { kind: "discover", quantity };
  const recomBare = text.match(/\brecomi[eé]ndame\b/i);
  if (recomBare) {
    const restAfter = text
      .replace(recomBare[0], " ")
      .replace(/\b(algo|canciones?|temas?|m[uú]sica|una\s+cosa)\b/gi, " ")
      .replace(/[?!.¡,]/g, " ")
      .trim();
    if (!restAfter) return { kind: "discover", quantity };
  }
  if (/\bsorpr[eé]ndeme\b/i.test(text) && /\b(diferente|nuev[oa]|distint[oa]|otra\s+cosa|que\s+no\s+conoz|desconocid[oa])\b/i.test(text)) {
    return { kind: "discover", quantity };
  }
  if (CHARTS_PATTERNS.test(text)) return { kind: "charts", quantity: extractQuantity(text) ?? 30 };
  const decades = extractDecades(text);
  if (decades.length > 0) {
    return { kind: "decade", decades, quantity: extractQuantity(withoutDecades(text)) ?? DEFAULT_QUANTITY };
  }
  // Género con actividad o idioma: «cumbia para cocinar», «rock en español». Antes se quedaba
  // solo la actividad o solo el idioma y se perdía el género.
  const composedGenres = detectGenres(text);
  const context = detectContext(text);
  if (composedGenres.length > 0) {
    if (context) return { kind: "hybrid", artists: [], genres: composedGenres, moods: [CONTEXT_MOOD[context]], operators, quantity };
    for (const [langPattern, lang] of LANGUAGE_PATTERNS) {
      if (langPattern.test(text)) return { kind: "genre", genres: composedGenres, lang, operators, quantity };
    }
  }
  if (context) return { kind: "context", context, quantity };
  for (const [langPattern, lang] of LANGUAGE_PATTERNS) {
    if (langPattern.test(text)) return { kind: "language", lang, quantity };
  }
  if (ARTIST_INFO_TRIGGERS.test(text)) {
    const remainder = text.replace(ARTIST_INFO_HEAD, "").trim();
    const artistsInfo = validRemainderArtists(remainder);
    if (artistsInfo.length > 0) return { kind: "artist_info", artists: artistsInfo };
  }
  // «agrega 10 canciones de feid a la cola»: es una sesión; la vista previa ya ofrece añadirla al final.
  if (QUEUE_ADD_TRIGGERS.test(text) && /\b(?:canciones|temas|rolas|pistas)\s+(?:de|del)\b/i.test(text)) {
    const withoutQueue = text.replace(QUEUE_ADD_PHRASES, " ").replace(/\s+/g, " ").trim();
    if (withoutQueue && withoutQueue !== text) return parseDjRequest(withoutQueue);
  }
  const queueAddQuery = extractQueueAddQuery(text);
  if (queueAddQuery) {
    return { kind: "queue_add", songQuery: queueAddQuery, quantity: Math.min(3, extractQuantity(text) ?? 1) };
  }

  // «dame la canción creep», «pon el tema tiburones»: marcador explícito de
  // canción, incluso de una sola palabra. Los adjetivos genéricos se encaminan.
  const explicitSongA = text.match(
    /\b(?:la\s+|el\s+|una\s+|un\s+|esa\s+|ese\s+|esta\s+|este\s+|mi\s+)?canci[óo]n\s+(?:de\s+|llamada\s+|titulada\s+)?(.+)$/i,
  );
  const explicitSongB = text.match(
    /\b(?:el\s+|la\s+|ese\s+|esa\s+|este\s+|esta\s+|un\s+|una\s+)?(?:tema|rola|pista)\s+(?:de\s+)?(.+)$/i,
  );
  const explicitRemainder = (explicitSongA?.[1] ?? explicitSongB?.[1] ?? "")
    .replace(/[?!.¡,;:«»"“”]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (explicitRemainder) {
    if (/^(nuev[oa]s?)$/i.test(explicitRemainder)) return { kind: "new_releases", artists: [], quantity };
    if (/^(viej[oa]s?|cl[áa]sic[oa]s?|retro|de\s+antes)$/i.test(explicitRemainder)) {
      return { kind: "mood", mood: "nostalgia", operators, quantity };
    }
    if (/^(favorit[oa]s?|preferid[oa]s?)$/i.test(explicitRemainder)) return { kind: "liked", quantity };
    if (
      explicitRemainder.length <= 60 &&
      detectGenres(explicitRemainder).length === 0 &&
      detectMoods(explicitRemainder).length === 0 &&
      extractDecades(explicitRemainder).length === 0
    ) {
      const split = extractSongAndArtist(explicitRemainder);
      return { kind: "song", songQuery: split.song, songArtist: split.artist, operators, quantity };
    }
  }

  // «sorpréndeme» / «elige tú» puros son saludo (con contenido, ceden: «sorpréndeme con rock»).
  const surprise = text.match(/\b(sorpr[eé]ndeme|lo que quieras|dale t[uú]|t[uú] eliges|elige t[uú])(?![a-záéíóúñü0-9_])/i);
  if (surprise?.[0] && triggerStandsAlone(text, surprise[0])) {
    return { kind: "greeting", quantity };
  }

  // Las duraciones («2 horas», «media hora») no son parte de nombre de artista:
  // se quitan SOLO para el reconocimiento, igual que las décadas con su conteo.
  const artists = extractArtists(extractDurationMinutes(text) != null ? stripDurationPhrase(text) : text);
  const moods = detectMoods(lower);
  const genres = detectGenres(text);

  const hasArtists = artists.length > 0;
  const hasMoods = moods.length > 0;
  const hasGenres = genres.length > 0;

  // Saludos puros
  if (
    /^(hola|hey|buenas|saludos|qu[eé]\s*hay|buenos\s*d[ií]as|buenas\s*tardes|buenas\s*noches|empieza|arranca)\b/i.test(
      text,
    ) &&
    !hasArtists &&
    !hasMoods &&
    !hasGenres
  ) {
    return { kind: "greeting", quantity };
  }

  // Géneros tienen prioridad sobre artistas (evita "rock"/"reggaeton" como banda)
  const anyArtistIsKnownAlias = artists.some((a) => {
    const key = a.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    return ARTIST_NICKNAMES[key] !== undefined;
  });

  // Artista tras el «de» que el filtro de género/mood descartó («triste de adele»).
  const deRemainder = text.match(/\b(de|del)\s+(.+)$/i)?.[2] ?? "";
  const remainderArtists = deRemainder ? validRemainderArtists(deRemainder) : [];

  // CANCIÓN ESPECÍFICA («pon save your tears», «colócame faltas tú de morat»).
  // Antes que género/artista: extractArtists reclamaría el título como banda.
  // «canciones de Martin Garrix», «música de David Guetta»: nadie pide así una canción concreta,
  // es un artista aunque no esté en el diccionario. Antes se buscaba una canción con ese nombre
  // y se armaba una radio con artistas que no tenían nada que ver.
  const explicitArtistName = text.match(/^(?:(?:ponme|pon|dame|quiero\s+escuchar|quiero\s+o[ií]r|quiero|toca|reproduce|busca|necesito)\s+)?(?:m[uú]sica|canciones|temas|pistas|rolas)\s+(?:de|del)\s+(.+)$/i)?.[1]?.trim();
  if (
    explicitArtistName &&
    !hasGenres &&
    !hasMoods &&
    explicitArtistName.split(/\s+/).length <= 5 &&
    extractDecades(explicitArtistName).length === 0 &&
    !/^(?:la|el|los|las|un|una|mi|tu|su|fondo|cumplea[nñ]os|boda|bodas|graduaci[oó]n|iglesia|cuna|ni[nñ]os|beb[eé]s|juegos?|videojuegos?|anime|pel[ií]culas?|series?|ahora|hoy|antes|siempre)\b/i.test(explicitArtistName)
  ) {
    if (artists.length > 1) return { kind: "artists_mix", artists, operators, quantity };
    return { kind: "artist", artists: artists.length === 1 ? artists : [canonicalArtist(explicitArtistName)], operators, quantity };
  }

  const songRequest = extractSongRequest(text);
  if (songRequest) {
    return { kind: "song", songQuery: songRequest.song, songArtist: songRequest.artist, operators, quantity };
  }

  if (hasGenres && !anyArtistIsKnownAlias) {
    if (hasMoods) {
      return { kind: "hybrid", artists: [], moods, genres, operators, quantity };
    }
    const hbArtists = hasArtists ? artists : remainderArtists;
    if (hbArtists.length > 0) {
      return { kind: "hybrid", artists: hbArtists, moods, genres, operators, quantity };
    }
    return { kind: "genre", genres, operators, quantity };
  }

  // Sentimientos
  if (hasMoods && moods.length > 1) {
    return { kind: "moods_mix", moods, operators, quantity };
  }
  if (hasMoods && !hasArtists) {
    if (remainderArtists.length > 0) {
      return { kind: "hybrid", artists: remainderArtists, moods, genres, operators, quantity };
    }
    return { kind: "mood", mood: moods[0], operators, quantity };
  }

  // Híbridos: artista + sentimiento / género
  if (hasArtists && (hasMoods || hasGenres)) {
    return { kind: "hybrid", artists, moods, genres, operators, quantity };
  }

  // Solo artistas
  if (hasArtists && artists.length === 1) {
    return { kind: "artist", artists, operators, quantity };
  }
  if (hasArtists && artists.length > 1) {
    return { kind: "artists_mix", artists, operators, quantity };
  }

  if (/\b(sorpr[eé]ndeme|sorprende|lo que quieras|dale t[uú]|t[uú] eliges|elige t[uú])(?![a-záéíóúñü0-9_])/i.test(lower)) {
    return { kind: "greeting", quantity };
  }

  const subject = text
    .replace(/^(ponme|pon|dame|quiero escuchar|quiero o[ií]r|quiero|toca|busca|recomi[eé]ndame|recomienda|desc[uú]breme|descubre|col[oó]came|coloca|[eé]chame|echa|su[eé]name|suena|prende|reproduce|reprod[uú]ceme|haz sonar|dale play a|agrega|agr[eé]gale?|a[nñ]ade|a[nñ][aá]dele?|s[uú]male?|incluye|suma)\s+/i, "")
    .replace(/^(m[uú]sica|canciones|temas|pistas)\s+(de|del)\s+/i, "")
    .replace(/\b(ahora|mejor|c[aá]mbialo|solo|puro|solamente)\b/gi, "")
    .replace(/^\d{1,3}\s*(?:canciones|temas|pistas|tracks|rolas)?\s*(?:de|del)?\s*/i, "")
    .trim();

  const subjectIsGenre = detectGenres(subject).length > 0;
  const subjectIsMood = detectMoods(subject).length > 0;


  // Peticiones genéricas sin objeto («ponme algo», «una canción», «otra cosa»): descubrir.
  if (/^(un[ao]?s?\s+)?(canci[oó]n|canciones|cancioncita|cancioncitas|tema|temas|temita|temitas|rola|rolas|rolita|rolitas|pista|pistas|algo|m[uú]sica|musiquita|music|otra\s+cosa|algo\s+diferente|algo\s+distinto)\s*$/i.test(subject)) {
    return { kind: "discover", quantity };
  }

  // CANCIÓN ESPECÍFICA: "ponme save your tears", "pon la bicicleta".
  // Evalúa antes del fallback de artista para capturar títulos multi-palabra.
  if (!subjectIsGenre && !subjectIsMood && subject) {
    const words = subject.split(/\s+/).filter(Boolean);
    const isNoise =
      /^(algo|m[uú]sica|music|canciones|temas|pistas|energ[ií]a|fiesta|amor|chill|foco|concentraci[oó]n|lluvia|desamor|nostalgia|rabia|tristeza|ahora|mejor|solo|puro|m[aá]s|otra?|otro|t[uú]|elige|dale|cosa|diferente|distinto|100|\d+)$/i.test(subject);

    if (
      !isNoise &&
      words.length >= 2 &&
      words.length <= 8 &&
      subject.length >= 4 &&
      !looksLikeArtist(subject)
    ) {
      // «colócame "faltas tú" de morat» → canción + artista por separado.
      const { song, artist } = extractSongAndArtist(subject);
      return { kind: "song", songQuery: song, songArtist: artist, operators, quantity };
    }
  }

  if (subject && !subjectIsGenre && !subjectIsMood && looksLikeArtist(subject)) {
    const single = [canonicalArtist(subject)];
    return { kind: "artist", artists: single, operators, quantity };
  }

  if (subjectIsGenre) {
    return { kind: "genre", genres: detectGenres(subject), operators, quantity };
  }

  if (subjectIsMood) {
    const key = detectMoods(subject)[0];
    return { kind: "mood", mood: key, operators, quantity };
  }

  return { kind: "unknown", operators, quantity };
}
