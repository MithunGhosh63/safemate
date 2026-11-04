// Renders the PWA icons from SVG with the bundled Chromium.  Usage: node tools/make-icons.mjs
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import path from "node:path";

// Playwright may be installed globally (not in this repo), so resolve it the CommonJS way.
const { chromium } = createRequire(import.meta.url)("playwright");

const out = path.resolve("apps/web/public/icons");
mkdirSync(out, { recursive: true });

const icon = (pad) => `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="${pad ? 0 : 112}" fill="#1D2350"/>
  <g transform="translate(256 256) scale(${pad ? 0.78 : 1}) translate(-256 -256)">
    <circle cx="256" cy="256" r="150" fill="none" stroke="#F5F6FA" stroke-width="22" stroke-linecap="round" stroke-dasharray="30 26"/>
    <circle cx="256" cy="256" r="78" fill="#C62A35"/>
  </g>
</svg>`;
const badge = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96">
  <circle cx="48" cy="48" r="30" fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round" stroke-dasharray="11 9"/>
  <circle cx="48" cy="48" r="14" fill="#fff"/>
</svg>`;

const jobs = [
  ["icon-192.png", icon(false), 192, false],
  ["icon-512.png", icon(false), 512, false],
  ["apple-touch-icon.png", icon(true), 180, false],
  ["maskable-512.png", icon(true), 512, false],
  ["badge-96.png", badge, 96, true],
];

const browser = await chromium.launch();
const page = await browser.newPage();
for (const [name, svg, size, transparent] of jobs) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<html><body style="margin:0;background:transparent"><div style="width:${size}px;height:${size}px">${svg.replace("<svg ", `<svg width="${size}" height="${size}" `)}</div></body></html>`,
  );
  await page.screenshot({ path: path.join(out, name), omitBackground: transparent, clip: { x: 0, y: 0, width: size, height: size } });
}
await browser.close();
console.log("icons written to", out);
