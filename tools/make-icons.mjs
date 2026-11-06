// Renders the PWA icons from SVG with the bundled Chromium.  Usage: node tools/make-icons.mjs
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

// Playwright may be installed globally (not in this repo), so resolve it the CommonJS way.
const { chromium } = createRequire(import.meta.url)("playwright");

const out = path.resolve("apps/web/public/icons");
mkdirSync(out, { recursive: true });

// The mark: a kantha running-stitch ring around a dot, white on a violet-to-rose gradient.
// 15 stitches divide the ring exactly (2π·146 / 15 = 61.16), so there is no seam.
const STITCH = "34 27.16";
const icon = (pad) => `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="sm" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#5B2BB5"/>
      <stop offset="1" stop-color="#E2457A"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="${pad ? 0 : 116}" fill="url(#sm)"/>
  <g transform="translate(256 256) scale(${pad ? 0.78 : 1}) translate(-256 -256)">
    <circle cx="256" cy="256" r="146" fill="none" stroke="#FFFFFF" stroke-width="22" stroke-linecap="round" stroke-dasharray="${STITCH}"/>
    <circle cx="256" cy="256" r="74" fill="#FFFFFF"/>
  </g>
</svg>`;
// Notification badge: Android shows it as a white silhouette, so only the shape matters.
const badge = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96">
  <circle cx="48" cy="48" r="30" fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round" stroke-dasharray="8.85 10"/>
  <circle cx="48" cy="48" r="14" fill="#fff"/>
</svg>`;

// Long-press shortcuts (Android): the same gradient, one white sign each. 24-unit icon paths, scaled.
const shortcut = (inner) => `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5B2BB5"/><stop offset="1" stop-color="#E2457A"/></linearGradient></defs>
  <circle cx="48" cy="48" r="48" fill="url(#g)"/>
  ${inner}
</svg>`;
const glyph = (paths) =>
  `<g transform="translate(24 24) scale(2)" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</g>`;
const SOS = shortcut('<text x="48" y="57" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="27" fill="#fff">SOS</text>');
const SIREN = shortcut(glyph('<path d="M6 18v-5a6 6 0 0 1 12 0v5"/><path d="M4 18h16v3H4z"/><path d="M12 3v2M4.2 6.2l1.4 1.4M19.8 6.2l-1.4 1.4"/>'));
const CALL = shortcut(
  glyph('<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>'),
);

// The same mark as the browser-tab icon.
writeFileSync(path.join(out, "icon.svg"), icon(false).trim() + "\n");

const jobs = [
  // Rounded icons need see-through corners; the full-bleed ones are shaped by the phone.
  ["icon-192.png", icon(false), 192, true],
  ["icon-512.png", icon(false), 512, true],
  ["apple-touch-icon.png", icon(true), 180, false],
  ["maskable-512.png", icon(true), 512, false],
  ["badge-96.png", badge, 96, true],
  ["shortcut-sos.png", SOS, 96, true],
  ["shortcut-siren.png", SIREN, 96, true],
  ["shortcut-call.png", CALL, 96, true],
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
