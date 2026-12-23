/** Tipos y reglas del chat entre amigos que comparten el servidor y la interfaz. */

export const FRIEND_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const FRIEND_CODE_LENGTH = 8;
export const MESSAGE_MAX_CHARS = 500;
export const NAME_MAX_CHARS = 32;
export const MAX_FRIENDS = 200;

export interface SocialProfile { id: string; name: string; code: string }

export interface ChatTrack { key: string; spotifyId: string | null; videoId: string | null; title: string; artist: string; image: string | null; durationMs: number }
export interface ChatJam { code: string; hostName: string; title: string | null }

export type ChatMessageKind = "text" | "track" | "jam";
export interface ChatMessage {
  id: string;
  from: string;
  at: number;
  kind: ChatMessageKind;
  text: string;
  track?: ChatTrack;
  jam?: ChatJam;
}

export interface ChatFriend extends SocialProfile {
  last: ChatMessage | null;
  unread: number;
  /** Hasta cuándo leyó el amigo esta conversación (para «Visto»). */
  readAt: number;
}

export interface SocialInbox {
  me: SocialProfile;
  friends: ChatFriend[];
  requests: SocialProfile[];
  /** Solicitudes que envié y aún no responden. */
  sent: SocialProfile[];
}

/** «k7q2m9xa», «K7Q2-M9XA» o un enlace con ?amigo= → «K7Q2M9XA». */
export function normalizeFriendCode(raw: string | null | undefined): string {
  let value = (raw ?? "").trim();
  const fromLink = value.match(/[?&]amigo=([A-Za-z0-9-]+)/);
  if (fromLink) value = fromLink[1];
  const code = value.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (code.length !== FRIEND_CODE_LENGTH) return "";
  return [...code].every((char) => FRIEND_CODE_ALPHABET.includes(char)) ? code : "";
}

/** Código de amigo de un enlace de invitación que abrió la app (solo el dominio de ONDA). */
export function friendCodeFromAndroidUrl(raw: string): string {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.hostname !== "spotv3.vercel.app" || url.pathname !== "/") return "";
    return normalizeFriendCode(url.searchParams.get("amigo"));
  } catch { return ""; }
}

/** onda://chat/<id> (el aviso de un mensaje nuevo) → id del amigo; vacío si no lo es. */
export function chatFriendFromAndroidUrl(raw: string): string {
  const match = /^onda:\/\/chat\/([A-Za-z0-9_-]{1,100})\/?$/.exec(raw.trim());
  return match ? match[1] : "";
}

/** «K7Q2M9XA» → «K7Q2-M9XA», más fácil de dictar. */
export function formatFriendCode(code: string): string {
  return code.length === FRIEND_CODE_LENGTH ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
}

/** Enlace para invitar: abre la app en Android y la web en el PC. */
export function friendInviteUrl(code: string, origin = "https://spotv3.vercel.app"): string {
  const url = new URL("/", origin);
  url.searchParams.set("amigo", code);
  return url.toString();
}

/** Texto limpio: sin caracteres de control ni de dirección, saltos de línea como máximo dobles. */
export function cleanChatText(raw: unknown, max = MESSAGE_MAX_CHARS): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max);
}

export function cleanName(raw: unknown): string {
  return cleanChatText(raw, NAME_MAX_CHARS).replace(/\n/g, " ");
}

/** Vista previa de un mensaje para la lista de conversaciones. */
export function messagePreview(message: ChatMessage | null, myId: string): string {
  if (!message) return "Di hola 👋";
  const mine = message.from === myId ? "Tú: " : "";
  if (message.kind === "jam") return `${mine}🎧 Invitación a un Jam`;
  if (message.kind === "track") return `${mine}🎵 ${message.track?.title ?? "Canción"}`;
  return `${mine}${message.text.replace(/\n/g, " ")}`;
}
