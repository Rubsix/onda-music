import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_BACKEND_URL } from "../src/lib/backend-url";

export default defineConfig(({ mode }) => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const env = loadEnv(mode, root, "");
  return {
    root: fileURLToPath(new URL(".", import.meta.url)),
    envDir: root,
    plugins: [react(), {
      name: "onda-license-notices",
      generateBundle() {
        this.emitFile({ type: "asset", fileName: "licenses/THIRD_PARTY_NOTICES.md", source: readFileSync(resolve(root, "THIRD_PARTY_NOTICES.md"), "utf8") });
        for (const name of readdirSync(resolve(root, "licenses"))) {
          if (/^[A-Za-z0-9._-]+\.txt$/.test(name)) this.emitFile({ type: "asset", fileName: `licenses/${name}`, source: readFileSync(resolve(root, "licenses", name), "utf8") });
        }
      },
      configureServer(server) {
        server.middlewares.use((request, response, next) => {
          const name = request.url?.split("?")[0].replace(/^\/licenses\//, "");
          if (!request.url?.startsWith("/licenses/") || !name || !/^[A-Za-z0-9._-]+$/.test(name)) return next();
          try {
            const file = name === "THIRD_PARTY_NOTICES.md" ? resolve(root, name) : resolve(root, "licenses", name);
            response.setHeader("Content-Type", "text/plain; charset=utf-8"); response.end(readFileSync(file));
          } catch { response.statusCode = 404; response.end("Licencia no encontrada."); }
        });
      },
    }],
    resolve: { alias: {
      "@": fileURLToPath(new URL("../src", import.meta.url)),
      // Red de seguridad: el shell no tiene runtime de Next.js. Si algún archivo
      // compartido importa next/dynamic o next/script, se redirige a los shims
      // (el test tests/mobile-shell-imports.test.ts los prohibe igualmente).
      "next/dynamic": fileURLToPath(new URL("../src/lib/lazy-view.tsx", import.meta.url)),
      "next/script": fileURLToPath(new URL("../src/components/ExternalScript.tsx", import.meta.url)),
    } },
    define: {
      __ONDA_BACKEND_URL__: JSON.stringify(env.ONDA_BACKEND_URL || DEFAULT_BACKEND_URL),
      "process.env.NEXT_PUBLIC_BUILD_SHA": JSON.stringify(env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) || "android"),
    },
    // No copiar el service worker web al APK: sus recursos ya son locales.
    publicDir: false,
    build: { outDir: "../dist-mobile", emptyOutDir: true, target: "es2022" },
    server: {
      host: "0.0.0.0",
      allowedHosts: [".e2b.app"],
      proxy: { "/api": "http://127.0.0.1:3000" },
      fs: { allow: [root] },
    },
  };
});
