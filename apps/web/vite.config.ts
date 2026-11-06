import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";

/**
 * The API port, from PORT in the project's .env (8080 may be taken, e.g. by Oracle).
 * Only that one line is read: loading the whole .env here would also pull in NODE_ENV and
 * turn the production build into a development build.
 */
function apiPort(): string {
  if (process.env.PORT) return process.env.PORT;
  try {
    return readFileSync(new URL("../../.env", import.meta.url), "utf8").match(/^PORT=(\d+)/m)?.[1] ?? "8080";
  } catch {
    return "8080";
  }
}

/**
 * Writes dist/precache.json: the hashed files the service worker stores on install so the
 * app (and SOS by SMS) opens without internet. Map code and the contact-only pages are left
 * out (a map needs the internet anyway); fonts: Bangla and basic Latin only.
 */
function precacheList(): Plugin {
  return {
    name: "safemate-precache",
    apply: "build",
    generateBundle(_options, bundle) {
      const files = Object.keys(bundle)
        .filter((f) => f.startsWith("assets/"))
        .filter((f) => {
          const name = f.slice("assets/".length);
          if (/\.(js|css)$/.test(name)) return !/^(MapViewImpl|Watch|Invite|TripFollow|Legal|Admin)-/.test(name);
          // Latin fonts only: the Bangla ones (~290 KB) are cached when first used, so English
          // users never download them, and a first visit on slow data stays light.
          return /\.woff2$/.test(name) && /-latin-\d00-normal/.test(name);
        })
        .map((f) => `/${f}`)
        .sort();
      this.emitFile({ type: "asset", fileName: "precache.json", source: JSON.stringify(files) });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), precacheList()],
  server: {
    port: 5173,
    host: true,
    proxy: {
      "/api": { target: `http://127.0.0.1:${apiPort()}`, changeOrigin: false },
    },
  },
  build: {
    target: "es2020",
    sourcemap: false,
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      output: {
        manualChunks: { react: ["react", "react-dom", "react-router"] },
      },
    },
  },
});
