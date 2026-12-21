import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { SwRegister } from "@/components/SwRegister";

// Inter autohospedada (variable): el build no depende de Google Fonts.
const inter = localFont({
  src: [
    { path: "./fonts/inter-latin.woff2", weight: "100 900", style: "normal" },
    { path: "./fonts/inter-latin-ext.woff2", weight: "100 900", style: "normal" },
  ],
  variable: "--font-inter",
  display: "swap",
});

export const metadata: Metadata = {
  title: "ONDA — Tu Spotify, listo para sonar",
  description:
    "Inicia sesión con tu cuenta de Spotify y escucha tu biblioteca completa: playlists, me gusta, álbumes y artistas, con reproducción vía Spotify o YouTube.",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [{ url: "/favicon.svg", type: "image/svg+xml" }],
    apple: [{ url: "/icons/apple-180.png" }],
  },
  appleWebApp: { capable: true, title: "ONDA", statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = {
  themeColor: "#000000",
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="es" className={inter.variable}>
      <head>
        <link rel="preconnect" href="https://i.scdn.co" />
        <link rel="preconnect" href="https://mosaic.scdn.co" />
        <link rel="preconnect" href="https://www.youtube.com" />
        <link rel="preconnect" href="https://i.ytimg.com" />
      </head>
      <body className="bg-canvas font-sans text-text antialiased">
        <SwRegister />
        {children}
      </body>
    </html>
  );
}
