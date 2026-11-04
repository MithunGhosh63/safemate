// Bundles the API into dist/server.js (+ dist/migrate.js) and copies SQL migrations next to it.
// Native / dynamic packages stay external and are installed from package.json at deploy time.
import { build } from "esbuild";
import { cp, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, "dist");

await rm(out, { recursive: true, force: true });

await build({
  entryPoints: {
    server: path.join(here, "src/server.ts"),
    migrate: path.join(here, "src/db/migrate.ts"),
  },
  outdir: out,
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  sourcemap: true,
  legalComments: "none",
  // Keep everything from node_modules external except our own workspace package.
  packages: "external",
  external: [],
  alias: { "@safemate/shared": path.join(here, "../../packages/shared/src/index.ts") },
  banner: {
    // Some CJS deps call require(); give ESM output a real require.
    js: "import { createRequire as __smCreateRequire } from 'node:module'; const require = __smCreateRequire(import.meta.url);",
  },
  logLevel: "info",
});

await cp(path.join(here, "src/db/migrations"), path.join(out, "migrations"), { recursive: true });
console.log("[build] dist/server.js, dist/migrate.js, dist/migrations/");
