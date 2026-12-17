import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "app.onda.music",
  appName: "ONDA",
  webDir: "dist-mobile",
  // El shell se incluye en el APK: nunca server.url a la web de Vercel.
  server: { hostname: "onda.local", androidScheme: "https", cleartext: false },
  plugins: {
    CapacitorHttp: { enabled: true },
    SystemBars: { insetsHandling: "css", initialViewportFitValueHint: "cover", style: "DARK" },
  },
  android: { backgroundColor: "#000000", allowMixedContent: false },
  // ONDA Test es depurable: con el registro activo, cada toque copiaba la cola entera
  // (660 KB con 1648 canciones) al logcat, ida y vuelta, y retrasaba ~0,3 s el play.
  loggingBehavior: "none",
};
export default config;
