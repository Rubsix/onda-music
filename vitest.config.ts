import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/**
 * Tests unitarios de la lógica pura de la app (sin server, sin Spotify).
 * Ambiente jsdom: la mayoría de los módulos soportan `typeof window ===
 * "undefined"`, así que aquí sí leemos/escriben localStorage.
 */
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    environment: "jsdom",
    include: ["tests/**/*.test.ts", "src/**/*.test.ts", "src/**/*.test.tsx"],
    clearMocks: true,
  },
});
