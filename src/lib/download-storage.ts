"use client";

import { isAndroid, Onda } from "@/lib/native";

export const LOW_DOWNLOAD_SPACE_BYTES = 512 * 1024 * 1024;
export interface DownloadStorageStatus {
  availableBytes: number | null;
  totalBytes: number | null;
  low: boolean;
  supported: boolean;
}

function isLowSpace(availableBytes: number, totalBytes: number): boolean {
  return availableBytes < LOW_DOWNLOAD_SPACE_BYTES || (totalBytes > 0 && availableBytes / totalBytes < 0.1);
}

/** Returns space in the storage area used by offline audio, when the platform exposes it. */
export async function getDownloadStorageStatus(): Promise<DownloadStorageStatus> {
  if (isAndroid()) {
    const result = await Onda.getDownloadStorage();
    const availableBytes = Number.isFinite(result.availableBytes) ? Math.max(0, result.availableBytes) : 0;
    const totalBytes = Number.isFinite(result.totalBytes) ? Math.max(0, result.totalBytes) : 0;
    return {
      availableBytes,
      totalBytes,
      low: result.low === true || isLowSpace(availableBytes, totalBytes),
      supported: true,
    };
  }

  if (typeof navigator === "undefined" || !navigator.storage?.estimate) {
    return { availableBytes: null, totalBytes: null, low: false, supported: false };
  }
  const estimate = await navigator.storage.estimate();
  if (!Number.isFinite(estimate.quota) || !Number.isFinite(estimate.usage)) {
    return { availableBytes: null, totalBytes: null, low: false, supported: false };
  }
  const totalBytes = Math.max(0, estimate.quota ?? 0);
  const availableBytes = Math.max(0, totalBytes - (estimate.usage ?? 0));
  return { availableBytes, totalBytes, low: isLowSpace(availableBytes, totalBytes), supported: true };
}
