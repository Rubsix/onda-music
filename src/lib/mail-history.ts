export interface MailHistoryItem {
  code: string;
  /** Bearer key for private management endpoints; never included in the gift URL. */
  managementToken: string;
  title: string;
  artist: string;
  collectionTitle?: string | null;
  trackCount?: number;
  scheduledAt?: number | null;
  theme?: string;
  createdAt: number;
}

const STORAGE_KEY = "onda:mail-history:v1";
export const MAIL_HISTORY_LIMIT = 30;

function isMailHistoryItem(value: unknown): value is MailHistoryItem {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<MailHistoryItem>;
  return typeof item.code === "string" &&
    /^[A-Z0-9]{4,8}$/.test(item.code) &&
    typeof item.managementToken === "string" &&
    /^[A-Za-z0-9_-]{43}$/.test(item.managementToken) &&
    typeof item.title === "string" &&
    typeof item.artist === "string" &&
    (item.collectionTitle == null || typeof item.collectionTitle === "string") &&
    (item.trackCount == null || (Number.isInteger(item.trackCount) && item.trackCount >= 1 && item.trackCount <= 5)) &&
    (item.scheduledAt == null || (typeof item.scheduledAt === "number" && Number.isFinite(item.scheduledAt))) &&
    (item.theme == null || typeof item.theme === "string") &&
    typeof item.createdAt === "number" &&
    Number.isFinite(item.createdAt);
}

/** The sender's history stays on this browser; the server never lists gifts by code alone. */
export function readMailHistory(): MailHistoryItem[] {
  if (typeof window === "undefined") return [];
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(value)
      ? value.filter(isMailHistoryItem).slice(0, MAIL_HISTORY_LIMIT)
      : [];
  } catch {
    return [];
  }
}

export function rememberMailHistoryItem(item: MailHistoryItem): void {
  if (typeof window === "undefined" || !isMailHistoryItem(item)) return;
  try {
    const previous = readMailHistory().filter((saved) => saved.code !== item.code);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify([item, ...previous].slice(0, MAIL_HISTORY_LIMIT)));
  } catch {
    // Quota/privacy-mode errors should not prevent the dedication from being created.
  }
}

export function forgetMailHistoryItem(code: string): void {
  if (typeof window === "undefined") return;
  try {
    const remaining = readMailHistory().filter((item) => item.code !== code);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(remaining));
  } catch {
    // The user can still revoke the link on the server if local storage is full.
  }
}
