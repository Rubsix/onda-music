export type DownloadQuality = "low" | "standard" | "high" | "flac";
export type SelectableDownloadQuality = Exclude<DownloadQuality, "flac">;

export const DOWNLOAD_QUALITY_OPTIONS: ReadonlyArray<{
  value: SelectableDownloadQuality;
  label: string;
  description: string;
}> = [
  { value: "low", label: "Bajo", description: "El stream disponible de menor bitrate." },
  { value: "standard", label: "Estándar", description: "El stream más cercano a 128 kb/s." },
  { value: "high", label: "Alto", description: "El stream disponible de mayor bitrate." },
];

const STORAGE_KEY = "onda.downloadQuality";
const STANDARD_BITRATE = 128_000;
let currentQuality: SelectableDownloadQuality | undefined;

export interface QualityStreamLike {
  bitrate?: number | null;
  averageBitrate?: number | null;
  mime?: string | null;
  mimeType?: string | null;
  codec?: string | null;
  format?: string | null;
}

export function normalizeDownloadQuality(value: unknown): DownloadQuality {
  return value === "low" || value === "standard" || value === "high" || value === "flac"
    ? value
    : "high";
}

export function isSelectableDownloadQuality(value: unknown): value is SelectableDownloadQuality {
  return value === "low" || value === "standard" || value === "high";
}

export function getDownloadQuality(): SelectableDownloadQuality {
  if (currentQuality) return currentQuality;
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    currentQuality = isSelectableDownloadQuality(saved) ? saved : "high";
  } catch {
    currentQuality = "high";
  }
  return currentQuality;
}

/** FLAC remains deliberately unselectable until ONDA has a real lossless provider. */
export function setDownloadQuality(value: unknown): boolean {
  if (!isSelectableDownloadQuality(value)) return false;
  currentQuality = value;
  try {
    localStorage.setItem(STORAGE_KEY, value);
  } catch {
    // Keep the selected quality for new jobs in this app session if storage is full.
  }
  return true;
}

export function isLosslessStream(stream: QualityStreamLike): boolean {
  const signature = `${stream.mime ?? ""} ${stream.mimeType ?? ""} ${stream.codec ?? ""} ${stream.format ?? ""}`.toLowerCase();
  return /\bflac\b|audio\/flac|\bpcm\b|audio\/(?:wav|wave)|\bwav\b/.test(signature);
}

function isFlacStream(stream: QualityStreamLike): boolean {
  const signature = `${stream.mime ?? ""} ${stream.mimeType ?? ""} ${stream.codec ?? ""} ${stream.format ?? ""}`.toLowerCase();
  return /\bflac\b|audio\/flac/.test(signature);
}

function bitrateOf(stream: QualityStreamLike): number {
  const value = Number(stream.bitrate ?? stream.averageBitrate ?? 0);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function formatPriority(stream: QualityStreamLike): number {
  const signature = `${stream.mime ?? ""} ${stream.mimeType ?? ""} ${stream.codec ?? ""} ${stream.format ?? ""}`.toLowerCase();
  if (/mp4a|m4a|aac|audio\/mp4/.test(signature)) return 2;
  if (/opus|webm|ogg/.test(signature)) return 1;
  return 0;
}

/** Selects an actually offered stream; it never transcodes or manufactures a bitrate. */
export function selectQualityStream<T extends QualityStreamLike>(
  streams: readonly T[],
  requestedQuality: unknown = "high",
): T | null {
  const quality = normalizeDownloadQuality(requestedQuality);
  const candidates = streams.filter((stream) => quality === "flac" ? isFlacStream(stream) : !isLosslessStream(stream));
  if (candidates.length === 0) return null;

  return [...candidates].sort((a, b) => {
    const aBitrate = bitrateOf(a);
    const bBitrate = bitrateOf(b);
    let qualityOrder = 0;
    if (quality === "low") qualityOrder = aBitrate - bBitrate;
    else if (quality === "standard") qualityOrder = Math.abs(aBitrate - STANDARD_BITRATE) - Math.abs(bBitrate - STANDARD_BITRATE);
    else qualityOrder = bBitrate - aBitrate;
    if (qualityOrder !== 0) return qualityOrder;
    return formatPriority(b) - formatPriority(a);
  })[0];
}
