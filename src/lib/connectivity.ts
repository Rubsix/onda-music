"use client";
import { useSyncExternalStore } from "react";
import { Network } from "@capacitor/network";
import { isAndroid } from "@/lib/native";

let nativeOnline = true;
const listeners = new Set<() => void>();
export async function initializeConnectivity(): Promise<void> {
  if (!isAndroid()) return;
  nativeOnline = (await Network.getStatus()).connected;
  await Network.addListener("networkStatusChange", (status) => {
    nativeOnline = status.connected;
    listeners.forEach((notify) => notify());
  });
}
export function isOnline(): boolean {
  // navigator.onLine también está en Android: si cualquiera de los dos dice que no
  // hay red, hay que creerle (ninguno miente en esa dirección).
  return typeof navigator === "undefined"
    || (isAndroid() ? nativeOnline && navigator.onLine : navigator.onLine);
}
export function useOnline(): boolean {
  return useSyncExternalStore((notify) => {
    listeners.add(notify);
    window.addEventListener("online", notify);
    window.addEventListener("offline", notify);
    return () => {
      listeners.delete(notify);
      window.removeEventListener("online", notify);
      window.removeEventListener("offline", notify);
    };
  }, isOnline, () => true);
}
