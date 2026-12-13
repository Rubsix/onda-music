/**
 * Buzón de canciones: dedicatorias por enlace corto (/buzon/CODIGO).
 * Los datos privados viven en el servidor; para YouTube se comparte el ID
 * requerido por el iframe visible y YouTube puede mostrar su propia información.
 * El código aleatorio del enlace no contiene datos de la canción.
 */

export type MailAudioMode = "youtube" | "upload" | "url";
export const MAIL_THEME_IDS = ["classic", "birthday", "love", "friendship", "celebration", "nostalgia"] as const;
export type MailTheme = (typeof MAIL_THEME_IDS)[number];

/** One Spotify/YouTube-backed song in a small anonymous mixtape. */
export interface MailTrack {
  spTrackId: string | null;
  videoId: string | null;
  title: string;
  artist: string;
  /** Nota personal opcional que acompaña esta pista dentro de una mixtape. */
  message: string | null;
  durationMs: number | null;
  coverUrl: string | null;
  excerptStartMs: number | null;
  excerptEndMs: number | null;
}

export interface MailEntry {
  /** Código aleatorio del enlace (sin ambigüedades: sin I/L/O/0/1). */
  code: string;
  /** ID de Spotify de origen (referencia). */
  spTrackId: string | null;
  /** Video de YouTube ya conocido por el remitente (evita la búsqueda). */
  videoId: string | null;
  /** Fuente seleccionada por quien dedica. */
  audioMode?: MailAudioMode;
  /** Enlace HTTPS a un archivo de audio público, si audioMode es url. */
  audioUrl?: string | null;
  /** Bytes del audio subido; se conserva en Postgres (hasta 4 MiB). */
  audioData?: Uint8Array | null;
  /** MIME original del archivo de audio subido. */
  audioContentType?: string | null;
  /** Nombre original, solo informativo y nunca enviado al receptor. */
  audioFileName?: string | null;
  /** URL de portada del álbum (solo se permite Spotify CDN). */
  coverUrl?: string | null;
  /** Nota de voz opcional adjunta a la canción. */
  voiceNoteData?: Uint8Array | null;
  voiceNoteContentType?: string | null;
  voiceNoteFileName?: string | null;
  voiceNoteDurationMs?: number | null;
  /** Hash de la clave privada de gestión entregada solo al remitente. */
  managementTokenHash?: string | null;
  /** Fecha de revocación del enlace, si el remitente lo revocó. */
  revokedAt?: number | null;
  /** Referencia privada para resolver el video en modo YouTube. */
  title: string;
  artist: string;
  durationMs: number | null;
  /** Dedicatoria anónima opcional del remitente. */
  message: string | null;
  /** Fragmento opcional de la canción, en milisegundos. */
  excerptStartMs: number | null;
  excerptEndMs: number | null;
  /** Mini-mixtape de 2–5 pistas. null mantiene compatibilidad con regalos antiguos. */
  tracks?: MailTrack[] | null;
  collectionTitle?: string | null;
  /** Tema visual del sobre y la experiencia del destinatario. */
  theme?: MailTheme;
  /** Momento en epoch ms a partir del cual el destinatario puede abrir el regalo. */
  scheduledAt?: number | null;
  /** Pista textual que debe adivinar antes de revelar el regalo. */
  guessClue?: string | null;
  createdAt: number;
  lastOpenedAt: number | null;
  openCount: number;
}

export interface MailAudioAsset {
  audioMode: MailAudioMode;
  audioUrl: string | null;
  audioData: Uint8Array | null;
  audioContentType: string | null;
}

export interface MailVoiceNoteAsset {
  audioData: Uint8Array | null;
  contentType: string | null;
  durationMs: number | null;
}

export interface MailRepo {
  /** Inserta una entrada nueva; false si el código ya estaba ocupado. */
  insert(entry: MailEntry): Promise<boolean>;
  /** Lee la entrada vigente sin alterar sus estadísticas de apertura. */
  read(code: string): Promise<MailEntry | null>;
  /** Lee la entrada vigente y actualiza sus stats de apertura. */
  open(code: string): Promise<MailEntry | null>;
  /** Recupera audio propio separado de los metadatos para no cargar bytes al abrir. */
  getAudio(code: string): Promise<MailAudioAsset | null>;
  /** Recupera una nota de voz adjunta, si existe. */
  getVoiceNote(code: string): Promise<MailVoiceNoteAsset | null>;
  /** Busca estadísticas solo con el hash de la clave privada de gestión. */
  getForManagement(code: string, managementTokenHash: string): Promise<MailEntry | null>;
  /** Revoca un enlace con la clave privada del remitente. */
  revoke(code: string, managementTokenHash: string, at: number): Promise<MailEntry | null>;
  /** Guarda el videoId resuelto en la primera apertura (o pista de la mixtape). */
  setVideoId(code: string, videoId: string, trackIndex?: number): Promise<void>;
}

/** Las dedicaciones duran 6 meses (son regalos, no efímeras como Jam). */
export const MAIL_TTL_MS = 180 * 24 * 3600 * 1000;
/** Tope de dedicaciones vivas por instancia/base de datos. */
export const MAIL_CAP = 500;
export const MAIL_AUDIO_MAX_BYTES = 4 * 1024 * 1024;
export const MAIL_VOICE_NOTE_MAX_BYTES = 512 * 1024;
export const MAIL_VOICE_NOTE_MAX_DURATION_MS = 45_000;
export const MAIL_MANAGEMENT_BATCH_LIMIT = 30;
export const MAIL_MESSAGE_MAX = 160;
export const MAIL_CLUE_MAX = 120;
export const MAIL_COLLECTION_TITLE_MAX = 80;
export const MAIL_MAX_TRACKS = 5;
export const MAIL_SCHEDULE_MIN_LEAD_MS = 60_000;
export const MAIL_SCHEDULE_MAX_AHEAD_MS = 90 * 24 * 3600 * 1000;
export const MAIL_EXCERPT_MIN_MS = 5_000;
export const MAIL_EXCERPT_MAX_MS = 120_000;

const MAIL_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export function normalizeMailTheme(value: unknown): MailTheme {
  return typeof value === "string" && MAIL_THEME_IDS.includes(value as MailTheme)
    ? value as MailTheme
    : "classic";
}

export function randomMailCode(): string {
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += MAIL_ALPHABET[Math.floor(Math.random() * MAIL_ALPHABET.length)];
  }
  return code;
}

export function normalizeMailCode(raw: string): string {
  return (raw ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
}
