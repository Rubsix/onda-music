"use client";

import { useEffect, useState, type ReactNode } from "react";
import { isAndroid } from "@/lib/native";

/**
 * Canales de ONDA. El mismo código se publica en tres sitios:
 *
 * - `android-test`: ONDA Test (paquete `app.onda.music.test`), donde se prueba primero.
 * - `android`: la app oficial de Android (`app.onda.music`).
 * - `web`: la web de spotv3.vercel.app que se usa desde el PC.
 *
 * onda-music `main` se incorpora entero en spotv3, así que un cambio que solo
 * deba verse en un canal tiene que decirlo en el código con <OnlyOn> o
 * useChannel(). Para pasarlo después a otro canal basta con añadirlo a la lista.
 */
export type Channel = "web" | "android" | "android-test";

export const ALL_CHANNELS: readonly Channel[] = ["android-test", "android", "web"];

export function isTestAppId(appId: string | null | undefined): boolean {
  return Boolean(appId?.endsWith(".test"));
}

let resolved: Channel | null = null;
let pending: Promise<Channel> | null = null;
const listeners = new Set<(channel: Channel) => void>();

/** Canal ya conocido, o null si todavía no se ha preguntado a Android. */
export function knownChannel(): Channel | null {
  if (resolved) return resolved;
  if (!isAndroid()) resolved = "web";
  return resolved;
}

export function detectChannel(): Promise<Channel> {
  const known = knownChannel();
  if (known) return Promise.resolve(known);
  pending ??= (async () => {
    let channel: Channel = "android";
    try {
      const { App } = await import("@capacitor/app");
      if (isTestAppId((await App.getInfo()).id)) channel = "android-test";
    } catch {
      channel = "android";
    }
    resolved = channel;
    listeners.forEach((listener) => listener(channel));
    return channel;
  })();
  return pending;
}

/**
 * Canal actual. Devuelve null mientras se averigua en Android (un instante al
 * arrancar): así nada exclusivo de un canal aparece por error en otro.
 */
export function useChannel(): Channel | null {
  const [channel, setChannel] = useState<Channel | null>(() => knownChannel());
  useEffect(() => {
    if (channel) return;
    listeners.add(setChannel);
    void detectChannel().then(setChannel);
    return () => {
      listeners.delete(setChannel);
    };
  }, [channel]);
  return channel;
}

export function isOn(channel: Channel | null, channels: readonly Channel[]): boolean {
  return channel !== null && channels.includes(channel);
}

/** Muestra `children` solo en los canales indicados; en el resto, `fallback`. */
export function OnlyOn({
  channels,
  children,
  fallback = null,
}: {
  channels: readonly Channel[];
  children: ReactNode;
  fallback?: ReactNode;
}) {
  const channel = useChannel();
  if (channel === null) return null;
  return <>{isOn(channel, channels) ? children : fallback}</>;
}

/** Solo para pruebas. */
export function __resetChannelForTests(channel: Channel | null = null) {
  resolved = channel;
  pending = null;
}
