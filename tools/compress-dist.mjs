// After `vite build`: write .br and .gz copies of the text files, so the server can send them
// compressed even without a proxy in front (slow mobile data downloads 3-4x less).
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";

const dir = path.resolve(process.argv[2] ?? "dist");
const TEXT = /\.(js|css|html|json|svg|webmanifest|txt|map)$/;
let before = 0;
let after = 0;
function walk(d) {
  for (const name of readdirSync(d)) {
    const p = path.join(d, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (TEXT.test(name)) {
      const data = readFileSync(p);
      if (data.length < 1024) continue;
      const br = brotliCompressSync(data, {
        params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: data.length },
      });
      writeFileSync(`${p}.br`, br);
      writeFileSync(`${p}.gz`, gzipSync(data, { level: 9 }));
      before += data.length;
      after += br.length;
    }
  }
}
walk(dir);
console.log(`compressed: ${Math.round(before / 1024)} KB -> ${Math.round(after / 1024)} KB (brotli)`);
