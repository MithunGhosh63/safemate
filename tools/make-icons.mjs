// Renders the PWA icons from the SafeMate logo with the bundled Chromium.  Usage: node tools/make-icons.mjs
// Source: tools/brand/shield.png (the shield from tools/brand/safemate-logo.png, see-through background).
import { createRequire } from "node:module";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

// Playwright may be installed globally (not in this repo), so resolve it the CommonJS way.
const { chromium } = createRequire(import.meta.url)("playwright");

const out = path.resolve("apps/web/public/icons");
mkdirSync(out, { recursive: true });
const dataUri = (f) => `data:image/png;base64,${readFileSync(path.resolve(f)).toString("base64")}`;
const SHIELD = dataUri("tools/brand/shield.png");
const SHIELD_WHITE = dataUri("tools/brand/shield-white.png");
const PRIMARY = "#6C3CE9";

// The shield needs a white tile: its see-through gaps draw the woman's face.
const tile = (size, scale, radius) => `
<div style="width:${size}px;height:${size}px;background:#fff;border-radius:${radius}px;display:grid;place-items:center">
  <img src="${SHIELD}" style="width:${size * scale}px;height:${size * scale}px">
</div>`;
const plain = (size, scale, src) =>
  `<div style="width:${size}px;height:${size}px;display:grid;place-items:center"><img src="${src}" style="width:${size * scale}px;height:${size * scale}px"></div>`;

// Long-press shortcuts (Android): one white sign on the brand colour. 24-unit icon paths, scaled.
const shortcut = (inner) => `
<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96">
  <circle cx="48" cy="48" r="48" fill="${PRIMARY}"/>
  ${inner}
</svg>`;
const glyph = (paths) =>
  `<g transform="translate(24 24) scale(2)" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</g>`;
const SOS = shortcut(
  '<circle cx="48" cy="48" r="48" fill="#DC3545"/><text x="48" y="57" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="27" fill="#fff">SOS</text>',
);
const SIREN = shortcut(
  glyph('<path d="M6 18v-5a6 6 0 0 1 12 0v5"/><path d="M4 18h16v3H4z"/><path d="M12 3v2M4.2 6.2l1.4 1.4M19.8 6.2l-1.4 1.4"/>'),
);
const CALL = shortcut(glyph('<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>'));

const jobs = [
  // Rounded icons need see-through corners; the full-bleed ones are shaped by the phone.
  ["icon-192.png", tile(192, 0.78, 44), 192, true],
  ["icon-512.png", tile(512, 0.78, 116), 512, true],
  ["apple-touch-icon.png", tile(180, 0.72, 0), 180, false],
  // Maskable: the phone may cut it to a circle, so the shield stays inside the middle 80%.
  ["maskable-512.png", tile(512, 0.6, 0), 512, false],
  ["favicon-48.png", plain(48, 1, SHIELD), 48, true],
  // Notification badge: Android shows it as a white silhouette, so only the shape matters.
  ["badge-96.png", plain(96, 0.9, SHIELD_WHITE), 96, true],
  ["shortcut-sos.png", SOS, 96, true],
  ["shortcut-siren.png", SIREN, 96, true],
  ["shortcut-call.png", CALL, 96, true],
];

const browser = await chromium.launch();
const page = await browser.newPage();
for (const [name, html, size, transparent] of jobs) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent">${html}</body></html>`);
  await page.waitForFunction(() => [...document.images].every((i) => i.complete));
  await page.screenshot({ path: path.join(out, name), omitBackground: transparent, clip: { x: 0, y: 0, width: size, height: size } });
}
await browser.close();
console.log("icons written to", out);
